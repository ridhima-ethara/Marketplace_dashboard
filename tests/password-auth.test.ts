// Email and password sign-up and sign-in, against Postgres in a throwaway schema.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const SCHEMA = `t_pw_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const BASE = process.env.TEST_DATABASE_URL ?? `postgres://${userInfo().username}@localhost:5432/ethara_sourcing_test`;
process.env.DATABASE_URL = `${BASE}?options=${encodeURIComponent(`-c search_path=${SCHEMA},public`)}`;
process.env.ALLOWED_EMAIL_DOMAINS = "ethara.ai";
process.env.BOOTSTRAP_ADMIN_EMAILS = "first.admin@ethara.ai";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
  headers: async () => new Headers({ "user-agent": "vitest" }),
}));
vi.mock("@/lib/server/mailer", () => ({ notifyTeam: async () => {}, mailAvailable: () => false }));

import { pool, query, queryOne } from "@/lib/server/db";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/server/passwords";
import { signInWithPassword, signUpWithPassword } from "@/lib/server/password-auth";
import { setPassword } from "@/lib/server/password-admin";
import { addBuyerAccess, decideAccessRequest } from "@/lib/server/buyer-access";

const ctx = { ip: "127.0.0.1", userAgent: "vitest", returnTo: "/catalogue" };
const actor = { userId: null, email: "admin@ethara.ai", sessionId: null, ip: null } as never;
const PW = "correct horse battery";
const up = (email: string, password = PW) => signUpWithPassword({ email, password, name: "Test Buyer", organisation: "Acme" }, ctx);

beforeAll(async () => {
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`CREATE SCHEMA ${SCHEMA}`);
  await c.end();
  const dir = "db/migrations";
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pool().query(readFileSync(join(dir, f), "utf8"));
});

afterAll(async () => {
  await pool().end();
  const c = new Client({ connectionString: BASE });
  await c.connect();
  await c.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
  await c.end();
});

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW + "x", a)).toBe(false);
    expect(await verifyPassword(PW, "garbage")).toBe(false);
  });

  it("rejects weak passwords", () => {
    expect(passwordProblem("short", "a@b.co")).toMatch(/at least/);
    expect(passwordProblem("aaaaaaaaaaaa", "a@b.co")).toMatch(/predictable/);
    expect(passwordProblem("someone@acme.com", "someone@acme.com")).toMatch(/email/);
    expect(passwordProblem(PW, "a@b.co")).toBeNull();
  });
});

describe("sign-up and sign-in", () => {
  it("doesn't let staff emails sign themselves up", async () => {
    expect(await up("person@ethara.ai")).toMatchObject({ ok: false, reason: "staff" });
    expect(await up("first.admin@ethara.ai")).toMatchObject({ ok: false, reason: "staff" });
    expect(await signInWithPassword({ email: "person@ethara.ai", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("queues an unknown email for approval, then lets it in once approved", async () => {
    expect(await up("new@buyer.com")).toEqual({ ok: true, pending: true });
    expect(jar.size).toBe(0);
    const req = await queryOne<{ id: number; message: string }>(`SELECT id, message FROM buyer_access_requests WHERE email = 'new@buyer.com'`);
    expect(req?.message).toMatch(/email and password/);

    // Not approved yet, and a second sign-up can't swap the password.
    expect(await signInWithPassword({ email: "new@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "pending" });
    expect(await up("new@buyer.com", "another password!")).toMatchObject({ ok: false, reason: "pending" });

    await decideAccessRequest(actor, req!.id, "approved");
    expect(await signInWithPassword({ email: "new@buyer.com", password: "wrong password!" }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
    const ok = await signInWithPassword({ email: "NEW@buyer.com", password: PW }, ctx);
    expect(ok).toMatchObject({ ok: true, role: "buyer" });
    expect(jar.size).toBe(1);
    expect(await queryOne(`SELECT 1 FROM password_signups WHERE email = 'new@buyer.com'`)).toBeNull();
    expect(await up("new@buyer.com")).toMatchObject({ ok: false, reason: "exists" });
  });

  it("signs in at once when the exact email is on the buyer list", async () => {
    await addBuyerAccess(actor, "listed@buyer.com", "Buyer Co", null);
    jar.clear();
    expect(await up("listed@buyer.com")).toMatchObject({ ok: true, role: "buyer" });
    expect(jar.size).toBe(1);
  });

  it("does not trust a domain entry for a password account", async () => {
    await addBuyerAccess(actor, "domainco.com", "Domain Co", null);
    expect(await up("anyone@domainco.com")).toEqual({ ok: true, pending: true });
  });

  it("lets any email in at once while open sign-up is on, marked as not verified", async () => {
    await query(`INSERT INTO settings (key, value, updated_by) VALUES ('buyer_open_signup', 'true', 'test')
                 ON CONFLICT (key) DO UPDATE SET value = 'true'`);
    jar.clear();
    expect(await up("someone@outlook.example")).toMatchObject({ ok: true, role: "buyer" });
    expect(jar.size).toBe(1);
    const u = await queryOne<{ provisioned_by: string }>(`SELECT provisioned_by FROM users WHERE email = 'someone@outlook.example'`);
    expect(u?.provisioned_by).toBe("open_signup:password");
    expect(await signInWithPassword({ email: "someone@outlook.example", password: PW }, ctx)).toMatchObject({ ok: true, role: "buyer" });
    // Staff emails still can't sign themselves up.
    expect(await up("another.person@ethara.ai")).toMatchObject({ ok: false, reason: "staff" });
    await query(`UPDATE settings SET value = 'false' WHERE key = 'buyer_open_signup'`);
    expect(await signInWithPassword({ email: "someone@outlook.example", password: PW }, ctx)).toMatchObject({ ok: false, reason: "not_authorized" });
  });

  it("drops the pending sign-up when declined, so the email can try again", async () => {
    await up("declined@buyer.com");
    const req = await queryOne<{ id: number }>(`SELECT id FROM buyer_access_requests WHERE email = 'declined@buyer.com'`);
    await decideAccessRequest(actor, req!.id, "declined");
    expect(await signInWithPassword({ email: "declined@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
    expect(await up("declined@buyer.com")).toEqual({ ok: true, pending: true });
  });

  it("blocks disabled buyers and unknown emails", async () => {
    await query(`UPDATE users SET status = 'disabled' WHERE email = 'listed@buyer.com'`);
    expect(await signInWithPassword({ email: "listed@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "disabled" });
    expect(await signInWithPassword({ email: "nobody@buyer.com", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("logs failures without the password", async () => {
    const rows = await query<{ reason: string }>(`SELECT reason FROM login_events WHERE idp = 'password' AND result = 'failure'`);
    expect(rows.map((r) => r.reason)).toEqual(expect.arrayContaining(["wrong_password", "not_approved_yet", "unknown_email", "account_disabled"]));
    const all = JSON.stringify(await query(`SELECT * FROM login_events`));
    expect(all).not.toContain(PW);
  });
});

describe("staff and admin passwords (set by an operator)", () => {
  const STAFF_PW = "staff password 2026";

  it("lets staff added in User Management sign in once a password is set", async () => {
    await query(`INSERT INTO users (email, role, provisioned_by) VALUES ('staff@ethara.ai', 'team_member', 'admin@ethara.ai')`);
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: STAFF_PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });

    const r = await setPassword("Staff@Ethara.ai", STAFF_PW, "test operator");
    expect(r).toMatchObject({ role: "team_member", created: false });
    jar.clear();
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: STAFF_PW }, ctx)).toMatchObject({ ok: true, role: "team_member" });
    expect(jar.size).toBe(1);
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });

    const audit = await queryOne<{ actor_id: string | null; actor_email: string }>(
      `SELECT actor_id, actor_email FROM admin_audit_events WHERE action = 'user.password_set' AND target_id = $1`,
      [r.userId],
    );
    expect(audit).toEqual({ actor_id: null, actor_email: "test operator" });
    expect(JSON.stringify(await query(`SELECT * FROM admin_audit_events`))).not.toContain(STAFF_PW);
  });

  it("ends open sessions when a password is reset", async () => {
    const r = await setPassword("staff@ethara.ai", "a newer staff password", "test operator");
    expect(r.sessionsEnded).toBe(1);
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: STAFF_PW }, ctx)).toMatchObject({ ok: false, reason: "invalid" });
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: "a newer staff password" }, ctx)).toMatchObject({ ok: true });
  });

  it("creates a bootstrap admin, but no other missing account", async () => {
    await expect(setPassword("stranger@ethara.ai", STAFF_PW, "test operator")).rejects.toThrow(/No account/);
    const r = await setPassword("first.admin@ethara.ai", STAFF_PW, "test operator");
    expect(r).toMatchObject({ role: "admin", created: true });
    expect(await signInWithPassword({ email: "first.admin@ethara.ai", password: STAFF_PW }, ctx)).toMatchObject({ ok: true, role: "admin" });
  });

  it("refuses weak passwords and disabled accounts", async () => {
    await expect(setPassword("staff@ethara.ai", "short", "test operator")).rejects.toThrow(/at least/);
    await query(`UPDATE users SET status = 'disabled' WHERE email = 'staff@ethara.ai'`);
    await expect(setPassword("staff@ethara.ai", STAFF_PW, "test operator")).rejects.toThrow(/disabled/);
    expect(await signInWithPassword({ email: "staff@ethara.ai", password: "a newer staff password" }, ctx)).toMatchObject({ ok: false, reason: "disabled" });
  });

  it("still checks the buyer list for buyers", async () => {
    await query(`UPDATE users SET status = 'active' WHERE email = 'listed@buyer.com'`);
    await setPassword("listed@buyer.com", STAFF_PW, "test operator");
    expect(await signInWithPassword({ email: "listed@buyer.com", password: STAFF_PW }, ctx)).toMatchObject({ ok: true, role: "buyer" });
    await query(`DELETE FROM buyer_access WHERE value = 'listed@buyer.com'`);
    expect(await signInWithPassword({ email: "listed@buyer.com", password: STAFF_PW }, ctx)).toMatchObject({ ok: false, reason: "not_authorized" });
  });
});
