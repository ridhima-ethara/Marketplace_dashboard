// Integration tests against Postgres. Each run uses a fresh, uniquely named
// schema in the ethara_sourcing_test database and drops it afterwards.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCHEMA = `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const BASE = process.env.TEST_DATABASE_URL ?? `postgres://${userInfo().username}@localhost:5432/ethara_sourcing_test`;
process.env.DATABASE_URL = `${BASE}?options=${encodeURIComponent(`-c search_path=${SCHEMA},public`)}`;

import { pool, query } from "@/lib/server/db";
import { parseCsv } from "@/lib/server/source";
import { importSource, sha256 } from "@/lib/server/importer";
import { listLeads, getLead, allMatchingLeads, summarize } from "@/lib/server/leads";
import { parseLeadQuery, SORT_KEYS, type LeadQuery } from "@/lib/shared/lead-types";
import type { CurrentUser } from "@/lib/server/session";
import { PUBLIC_PERMISSIONS, effectivePermissions, type Permission } from "@/lib/shared/permissions";
import { ensureProtectedAdmins, setUserPermissions, updateUser, listUsers } from "@/lib/server/admin";
import { hasSampleAccess, requireLead } from "@/lib/server/samples";

const CSV = readFileSync("data/source/Ethara Data Sourcing Pipeline Tracker - Pipeline.csv", "utf8");
const parsed = parseCsv(CSV);
const ACTIVE_IDS = ["L-001", "L-002", "L-003", "L-004", "L-008", "L-009", "L-010", "L-011", "L-014"];
// The dashboard showcases only Stage = "Sample QC done" (L-002 and L-009 are "Manifest received").
const SHOWN_IDS = ACTIVE_IDS.filter((id) => !["L-002", "L-009"].includes(id));
const DROPPED_IDS = ["L-005", "L-006", "L-007", "L-012", "L-013"];

async function userWith(role: "admin" | "leadership" | "team_member", email: string): Promise<CurrentUser> {
  const [u] = await query<{ id: string }>(`INSERT INTO users (email, role, provisioned_by) VALUES ($1,$2,'test') RETURNING id`, [email, role]);
  const perms = await query<{ permission: Permission }>(`SELECT permission FROM role_permissions WHERE role = $1`, [role]);
  return {
    id: u.id,
    email,
    name: null,
    pictureUrl: null,
    role,
    permissions: effectivePermissions(role, perms.map((p) => p.permission), {}, email),
    sessionId: "00000000-0000-0000-0000-000000000000",
    sessionExpiresAt: new Date().toISOString(),
    ip: null,
  };
}

const q = (s: string): LeadQuery => parseLeadQuery(new URLSearchParams(s));

let admin: CurrentUser;
let leader: CurrentUser;
let member: CurrentUser;

beforeAll(async () => {
  const admin0 = new Client({ connectionString: BASE });
  await admin0.connect();
  await admin0.query(`CREATE SCHEMA ${SCHEMA}`);
  await admin0.end();
  const dir = "db/migrations";
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pool().query(readFileSync(join(dir, f), "utf8"));
  }
  await importSource(parsed, { kind: "csv", ref: "test.csv", contentHash: sha256(CSV), importedBy: "test" });
  admin = await userWith("admin", "admin@ethara.ai");
  leader = await userWith("leadership", "lead@ethara.ai");
  member = await userWith("team_member", "member@ethara.ai");
});

afterAll(async () => {
  await pool().end();
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await c.end();
});

describe("Dropped exclusion (enforced in the database view)", () => {
  it("keeps all 14 source rows but exposes exactly the 9 active ones", async () => {
    const all = await query<{ id: string }>(`SELECT id FROM leads ORDER BY id`);
    const active = await query<{ id: string }>(`SELECT id FROM active_leads ORDER BY id`);
    expect(all).toHaveLength(14);
    expect(active.map((r) => r.id)).toEqual(ACTIVE_IDS);
  });

  it("initial listing shows only the 7 Sample QC done records, never a Dropped one", async () => {
    const r = await listLeads(admin, q(""));
    expect(r.total).toBe(7);
    expect(r.rows.every((l) => l.stage === "Sample QC done")).toBe(true);
    expect(await getLead(admin, "L-002")).toBeNull(); // Manifest received: not showcased
  });

  it("search, filters, detail and export cannot surface Dropped records", async () => {
    for (const term of ["Osira", "Kuberha", "Sambhav", "MI-001", "ED-001", "Dropped"]) {
      expect((await listLeads(admin, q(`q=${encodeURIComponent(term)}`))).total).toBe(0);
    }
    expect((await listLeads(admin, q("stage=Dropped"))).total).toBe(0);
    for (const id of DROPPED_IDS) expect(await getLead(admin, id)).toBeNull();
    const exported = await allMatchingLeads(admin, q(""));
    expect(exported.map((l) => l.id).sort()).toEqual(SHOWN_IDS);
    // Edtech exists only on a dropped lead, so it must not appear as a facet.
    expect((await listLeads(admin, q(""))).facets.domain).not.toContain("Edtech");
  });
});

describe("KPIs are computed from the active data", () => {
  it("matches hand-counted values from the CSV", async () => {
    const s = await summarize(admin, q(""));
    expect(s.total).toBe(7);
    expect(s.uniqueDomains).toBe(6); // Code, Enterprise data, Healthcare imaging, Egocentric / robotics, Audio / speech, CAD / 3D
    expect(s.samplesReceived).toBe(7);
    expect(s.samplesPending).toBe(0);
    expect(s.qcCompleted).toBe(7);
    expect(s.qcPending).toBe(0);
    expect(s.volumes).toHaveLength(7);
  });

  it("charts and KPIs follow the active filters together", async () => {
    const s = await summarize(admin, q("domain=CAD+%2F+3D&samples=Yes"));
    expect(s.total).toBe(2);
    expect(s.byDomain).toEqual([{ key: "CAD / 3D", count: 2 }]);
  });
});

describe("pagination", () => {
  it.each(SORT_KEYS.flatMap((s) => [`${s}:asc`, `${s}:desc`]))("sort %s: pages cover every record exactly once", async (sd) => {
    const [sort, dir] = sd.split(":");
    const seen: string[] = [];
    // pageSize is constrained to 10/25/50/100, so force tiny pages via the internal query object.
    for (let page = 1; page <= 4; page++) {
      const r = await listLeads(admin, { ...q(`sort=${sort}&dir=${dir}`), page, pageSize: 2 });
      seen.push(...r.rows.map((l) => l.id));
      expect(r.pageCount).toBe(4);
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect([...seen].sort()).toEqual(SHOWN_IDS);
  });

  it("keeps filters while paging and clamps out-of-range pages", async () => {
    const r = await listLeads(admin, { ...q("samples=Yes"), page: 99, pageSize: 10 });
    expect(r.page).toBe(1);
    expect(r.total).toBe(7);
    expect(r.rows.every((l) => l.samples === "Yes")).toBe(true);
  });

  it("only accepts the allowed page sizes", () => {
    expect(q("pageSize=7").pageSize).toBe(10);
    expect(q("pageSize=100").pageSize).toBe(100);
  });
});

describe("data accuracy", () => {
  it("serves every field exactly as in the CSV", async () => {
    for (const rec of parsed.records.filter((r) => SHOWN_IDS.includes(r.id!))) {
      const lead = (await getLead(admin, rec.id!))!;
      expect(lead.company).toBe(rec.company);
      expect(lead.total_volume).toBe(rec.total_volume);
      expect(lead.qc_status).toBe(rec.qc_status);
      expect(lead.remarks).toBe(rec.remarks);
      expect(lead.risks_notes).toBe(rec.risks_notes);
      expect(lead.delivered_sample_volume).toBeNull();
      expect(lead.verified_volume).toBeNull();
    }
  });

  it("re-importing the same source does not duplicate records", async () => {
    await importSource(parsed, { kind: "csv", ref: "test.csv", contentHash: sha256(CSV), importedBy: "test" });
    expect(await query(`SELECT id FROM leads`)).toHaveLength(14);
    expect(await query(`SELECT 1 FROM drive_mappings GROUP BY lead_id, kind, label HAVING count(*) > 1`)).toHaveLength(0);
  });

  it("flags references that aren't Drive links instead of inventing resources", async () => {
    const resolved = await query(`SELECT 1 FROM drive_mappings WHERE status = 'resolved'`);
    expect(resolved).toHaveLength(0); // the CSV has descriptions only, no hyperlinks
    const l007 = await query<{ status: string }>(`SELECT status FROM drive_mappings WHERE lead_id = 'L-007' AND kind = 'sample'`);
    expect(l007[0].status).toBe("not_a_link");
  });
});

describe("role-based access (backend)", () => {
  it("team members see only assigned companies", async () => {
    expect((await listLeads(member, q(""))).total).toBe(0);
    await query(`INSERT INTO user_company_access (user_id, lead_id, granted_by) VALUES ($1, 'L-004', 'test')`, [member.id]);
    const r = await listLeads(member, q(""));
    expect(r.rows.map((l) => l.id)).toEqual(["L-004"]);
    expect(await getLead(member, "L-001")).toBeNull();
    expect(await getLead(member, "L-004")).not.toBeNull();
  });

  it("assigning a Dropped lead still never exposes it", async () => {
    await query(`INSERT INTO user_company_access (user_id, lead_id, granted_by) VALUES ($1, 'L-005', 'test')`, [member.id]);
    expect(await getLead(member, "L-005")).toBeNull();
  });

  it("public visitors see the active pipeline, never Dropped records", async () => {
    const r = await listLeads(null, q(""));
    expect(r.total).toBe(7);
    for (const id of DROPPED_IDS) expect(await getLead(null, id)).toBeNull();
    expect((await summarize(null, q(""))).total).toBe(7);
  });

  it("public visitors get dashboard permissions only, never sample or admin ones", () => {
    expect(PUBLIC_PERMISSIONS).toEqual(expect.arrayContaining(["dashboard.view", "analytics.view"]));
    for (const p of ["samples.preview", "samples.download", "leads.view_all", "audit.view_all", "audit.view_own", "users.manage", "integrations.manage", "login_activity.view"] as const) {
      expect(PUBLIC_PERMISSIONS).not.toContain(p);
    }
  });

  it("sample access needs a signed-in user assigned to the company", async () => {
    expect(await hasSampleAccess(admin, "L-001")).toBe(true);
    expect(await hasSampleAccess(member, "L-001")).toBe(false);
    expect(await hasSampleAccess(member, "L-004")).toBe(true);
    await expect(requireLead(member, "L-001")).rejects.toMatchObject({ status: 404 });
    expect(await hasSampleAccess(admin, "L-005")).toBe(false); // Dropped
  });

  it("default roles carry the documented permissions", () => {
    expect(admin.permissions.has("users.manage")).toBe(true);
    expect(admin.permissions.has("integrations.manage")).toBe(true);
    // User Console: no user activity, user management, activity logs or integrations.
    for (const u of [member, leader])
      for (const p of ["audit.view_all", "audit.view_own", "login_activity.view", "users.manage", "integrations.manage", "export.user_activity"] as const)
        expect(u.permissions.has(p)).toBe(false);
    expect(member.permissions.has("samples.preview")).toBe(true);
    expect(member.permissions.has("leads.view_all")).toBe(false);
  });
});

describe("Admin Console: roles, module overrides and protected admins", () => {
  const actor = () => ({ userId: admin.id, email: admin.email, sessionId: null, ip: null });

  it("creates both protected admins as active Admins", async () => {
    await ensureProtectedAdmins();
    const rows = await query<{ email: string; role: string; status: string }>(
      `SELECT email, role, status FROM users WHERE email IN ('sathvik.boorgu@ethara.ai','ridhima@ethara.ai') ORDER BY email`,
    );
    expect(rows).toEqual([
      { email: "ridhima@ethara.ai", role: "admin", status: "active" },
      { email: "sathvik.boorgu@ethara.ai", role: "admin", status: "active" },
    ]);
  });

  it("refuses to demote, disable or strip a protected admin", async () => {
    const [p] = await query<{ id: string }>(`SELECT id FROM users WHERE email = 'sathvik.boorgu@ethara.ai'`);
    await expect(updateUser(actor(), p.id, { role: "team_member" })).rejects.toMatchObject({ status: 403 });
    await expect(updateUser(actor(), p.id, { status: "disabled" })).rejects.toMatchObject({ status: 403 });
    await expect(setUserPermissions(actor(), p.id, { "users.manage": false })).rejects.toMatchObject({ status: 403 });
    const [row] = await query<{ role: string; status: string }>(`SELECT role, status FROM users WHERE id = $1`, [p.id]);
    expect(row).toEqual({ role: "admin", status: "active" });
  });

  it("grants and revokes modules per user, and resets to the role default", async () => {
    await setUserPermissions(actor(), member.id, { "audit.view_own": true, "samples.preview": false });
    let u = (await listUsers()).find((x) => x.id === member.id)!;
    expect(u.effective).toContain("audit.view_own");
    expect(u.effective).not.toContain("samples.preview");
    await setUserPermissions(actor(), member.id, { "audit.view_own": null, "samples.preview": null });
    u = (await listUsers()).find((x) => x.id === member.id)!;
    expect(u.effective).not.toContain("audit.view_own");
    expect(u.effective).toContain("samples.preview");
    expect(u.overrides).toEqual({});
  });

  it("only offers the Admin and User roles", async () => {
    await expect(updateUser(actor(), member.id, { role: "leadership" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("audit trail is append-only", () => {
  it("allows inserts but blocks UPDATE, DELETE and TRUNCATE", async () => {
    await query(`INSERT INTO audit_events (user_id, user_email, action, result) VALUES ($1,$2,'dashboard.viewed','success')`, [admin.id, admin.email]);
    await expect(query(`UPDATE audit_events SET result = 'failure'`)).rejects.toThrow(/append-only/);
    await expect(query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
    await expect(query(`TRUNCATE audit_events`)).rejects.toThrow(/append-only/);
    await expect(query(`UPDATE login_events SET result = 'success'`)).resolves.toBeDefined(); // no rows yet → no trigger fires
    await query(`INSERT INTO login_events (event, result, email) VALUES ('login','failure','x@y.z')`);
    await expect(query(`DELETE FROM login_events`)).rejects.toThrow(/append-only/);
    await query(`INSERT INTO admin_audit_events (actor_id, actor_email, action, target_type) VALUES ($1,$2,'test.event','test')`, [admin.id, admin.email]);
    await expect(query(`UPDATE admin_audit_events SET action = 'x'`)).rejects.toThrow(/append-only/);
  });

  it("retention purge can only remove records older than the window", async () => {
    const c = await pool().connect();
    try {
      await c.query("BEGIN");
      await c.query(`SELECT set_config('ethara.retention_purge','on',true), set_config('ethara.retention_days','365',true)`);
      await expect(c.query(`DELETE FROM audit_events`)).rejects.toThrow(/retention window/);
      await c.query("ROLLBACK");
    } finally {
      c.release();
    }
    expect((await query(`SELECT 1 FROM audit_events`)).length).toBeGreaterThan(0);
  });
});
