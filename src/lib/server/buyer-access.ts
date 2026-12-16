import "server-only";
import { query, queryOne } from "./db";
import { getSetting } from "./settings";
import { recordAdminAudit, type AuditActor } from "./audit";
import { HttpError } from "./http-error";
import { env } from "./env";

export type BuyerAccessEntry = {
  id: number;
  kind: "email" | "domain";
  value: string;
  organisation: string | null;
  note: string | null;
  added_by: string;
  added_at: string;
};

export type AccessRequest = {
  id: number;
  email: string;
  name: string | null;
  organisation: string | null;
  message: string | null;
  status: "pending" | "approved" | "declined";
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normaliseEmail(v: string): string | null {
  const e = v.trim().toLowerCase();
  // Length first, so the pattern never runs on a huge input.
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

export function domainOf(email: string): string {
  return email.split("@")[1] ?? "";
}

/** Staff Workspace domains (ALLOWED_EMAIL_DOMAINS) are never provisioned as buyers. */
export function isStaffDomain(email: string): boolean {
  return env.allowedEmailDomains.includes(domainOf(email));
}

/**
 * Whether a verified email may sign in as a buyer: on the access list by exact
 * email or by domain, or anyone when open sign-up is switched on.
 */
export async function buyerAccessFor(email: string): Promise<{ allowed: boolean; via: string | null; organisation: string | null }> {
  const e = email.toLowerCase();
  const row = await queryOne<{ kind: string; organisation: string | null }>(
    `SELECT kind, organisation FROM buyer_access
      WHERE (kind = 'email' AND value = $1) OR (kind = 'domain' AND value = $2)
      ORDER BY (kind = 'email') DESC LIMIT 1`,
    [e, domainOf(e)],
  );
  if (row) return { allowed: true, via: `buyer_access:${row.kind}`, organisation: row.organisation };
  if ((await getSetting<boolean>("buyer_open_signup")) === true) return { allowed: true, via: "open_signup", organisation: null };
  return { allowed: false, via: null, organisation: null };
}

/** Organisation label for an email, for the insights page (access list first, then the domain). */
export async function organisationLabels(): Promise<{ emails: Map<string, string>; domains: Map<string, string> }> {
  const rows = await query<{ kind: string; value: string; organisation: string | null }>(
    `SELECT kind, value, organisation FROM buyer_access WHERE organisation IS NOT NULL AND organisation <> ''`,
  );
  const emails = new Map<string, string>();
  const domains = new Map<string, string>();
  for (const r of rows) (r.kind === "email" ? emails : domains).set(r.value, r.organisation!);
  return { emails, domains };
}

export function orgFor(email: string, labels: { emails: Map<string, string>; domains: Map<string, string> }): string {
  const e = email.toLowerCase();
  return labels.emails.get(e) ?? labels.domains.get(domainOf(e)) ?? domainOf(e);
}

// ---- Admin ---------------------------------------------------------------------

export async function listBuyerAccess(): Promise<BuyerAccessEntry[]> {
  return query<BuyerAccessEntry>(`SELECT * FROM buyer_access ORDER BY kind DESC, value`);
}

export async function listAccessRequests(): Promise<AccessRequest[]> {
  return query<AccessRequest>(
    `SELECT id, email, name, organisation, message, status, requested_at, decided_by, decided_at
       FROM buyer_access_requests ORDER BY (status = 'pending') DESC, requested_at DESC LIMIT 200`,
  );
}

export function parseAccessValue(raw: string): { kind: "email" | "domain"; value: string } {
  const v = raw.trim().toLowerCase().replace(/^@/, "");
  if (v.includes("@")) {
    const e = normaliseEmail(v);
    if (!e) throw new HttpError(400, "That isn't a valid email address");
    return { kind: "email", value: e };
  }
  if (!DOMAIN.test(v)) throw new HttpError(400, "Enter an email (name@company.com) or a domain (company.com)");
  return { kind: "domain", value: v };
}

export async function addBuyerAccess(actor: AuditActor, raw: string, organisation: string | null, note: string | null) {
  const { kind, value } = parseAccessValue(raw);
  if (kind === "domain" && env.allowedEmailDomains.includes(value))
    throw new HttpError(400, `${value} is Ethara's staff domain. Staff sign in with Google and see the internal console.`);
  const row = await queryOne<BuyerAccessEntry>(
    `INSERT INTO buyer_access (kind, value, organisation, note, added_by) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (kind, value) DO UPDATE SET organisation = coalesce(EXCLUDED.organisation, buyer_access.organisation),
       note = coalesce(EXCLUDED.note, buyer_access.note)
     RETURNING *`,
    [kind, value, organisation?.trim() || null, note?.trim() || null, actor.email],
  );
  await recordAdminAudit(actor, { action: "buyer_access.added", targetType: "buyer_access", targetId: String(row!.id), after: row });
  // Anyone on a pending request now covered by this entry is approved.
  await query(
    `UPDATE buyer_access_requests SET status = 'approved', decided_by = $3, decided_at = now()
      WHERE status = 'pending' AND (($1 = 'email' AND email = $2) OR ($1 = 'domain' AND split_part(email, '@', 2) = $2))`,
    [kind, value, actor.email],
  );
  return row!;
}

export async function removeBuyerAccess(actor: AuditActor, id: number) {
  const before = await queryOne<BuyerAccessEntry>(`DELETE FROM buyer_access WHERE id = $1 RETURNING *`, [id]);
  if (!before) throw new HttpError(404, "Entry not found");
  await recordAdminAudit(actor, { action: "buyer_access.removed", targetType: "buyer_access", targetId: String(id), before });
}

export async function decideAccessRequest(actor: AuditActor, id: number, decision: "approved" | "declined") {
  const req = await queryOne<AccessRequest>(`SELECT * FROM buyer_access_requests WHERE id = $1`, [id]);
  if (!req) throw new HttpError(404, "Request not found");
  if (decision === "approved") await addBuyerAccess(actor, req.email, req.organisation, `Approved access request #${id}`);
  await query(`UPDATE buyer_access_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [id, decision, actor.email]);
  // A declined password sign-up is dropped, so the email can sign up again later.
  if (decision === "declined") await query(`DELETE FROM password_signups WHERE email = $1`, [req.email]);
  await recordAdminAudit(actor, { action: `buyer_access_request.${decision}`, targetType: "buyer_access_request", targetId: String(id), before: req });
  return req;
}

/** Records (or refreshes) a pending access request. Returns false if one was already pending. */
export async function createAccessRequest(r: { email: string; name: string | null; organisation: string | null; message: string | null; ip: string | null }) {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO buyer_access_requests (email, name, organisation, message, ip) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (email) WHERE status = 'pending' DO NOTHING RETURNING id`,
    [r.email, r.name, r.organisation, r.message, r.ip],
  );
  return Boolean(row);
}
