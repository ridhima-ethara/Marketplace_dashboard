import "server-only";
import { z } from "zod";
import { query, queryOne } from "./db";
import { env } from "./env";
import type { CurrentUser } from "./session";
import { istDayStartUtc } from "../shared/format";

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const actionFilterSchema = z.object({
  from: ymd.optional(),
  to: ymd.optional(),
  email: z.string().max(200).optional(),
  action: z.string().max(60).optional(),
  leadId: z.string().max(40).optional(),
  result: z.enum(["success", "failure", "denied"]).optional(),
  resourceType: z.string().max(40).optional(),
  sort: z.enum(["occurred_at", "user_email", "action", "lead_id", "result"]).default("occurred_at"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().refine((n) => [10, 25, 50, 100].includes(n)).default(25),
});
export type ActionFilters = z.infer<typeof actionFilterSchema>;

export const loginFilterSchema = z.object({
  from: ymd.optional(),
  to: ymd.optional(),
  email: z.string().max(200).optional(),
  event: z.enum(["login", "logout", "session_expired", "session_revoked"]).optional(),
  result: z.enum(["success", "failure"]).optional(),
  sort: z.enum(["occurred_at", "email", "result"]).default("occurred_at"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().refine((n) => [10, 25, 50, 100].includes(n)).default(25),
});
export type LoginFilters = z.infer<typeof loginFilterSchema>;

export function parseFilters<T extends z.ZodTypeAny>(schema: T, sp: URLSearchParams): z.infer<T> {
  const obj: Record<string, string> = {};
  for (const [k, v] of sp.entries()) if (v !== "") obj[k] = v;
  return schema.parse(obj);
}

class Sql {
  params: unknown[] = [];
  add(v: unknown) {
    this.params.push(v);
    return `$${this.params.length}`;
  }
}

function dateRange(sql: Sql, col: string, from?: string, to?: string): string[] {
  const parts: string[] = [];
  if (from) parts.push(`${col} >= ${sql.add(istDayStartUtc(from))}`);
  if (to) {
    const end = istDayStartUtc(to);
    end.setUTCDate(end.getUTCDate() + 1);
    parts.push(`${col} < ${sql.add(end)}`);
  }
  return parts;
}

export type ActionRow = {
  id: string;
  occurred_at: string;
  user_id: string | null;
  user_email: string | null;
  action: string;
  lead_id: string | null;
  company: string | null;
  resource_type: string | null;
  resource_id: string | null;
  resource_name: string | null;
  result: string;
  metadata: Record<string, unknown>;
};

function actionWhere(user: CurrentUser, f: Partial<ActionFilters>, sql: Sql): string {
  const parts: string[] = [];
  // Role-based visibility, enforced here on the backend.
  if (!user.permissions.has("audit.view_all")) parts.push(`a.user_id = ${sql.add(user.id)}`);
  parts.push(...dateRange(sql, "a.occurred_at", f.from, f.to));
  if (f.email) parts.push(`a.user_email ILIKE ${sql.add(`%${f.email.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)}`);
  if (f.action) parts.push(`a.action = ${sql.add(f.action)}`);
  if (f.leadId) parts.push(`a.lead_id = ${sql.add(f.leadId)}`);
  if (f.result) parts.push(`a.result = ${sql.add(f.result)}`);
  if (f.resourceType) parts.push(`a.resource_type = ${sql.add(f.resourceType)}`);
  return parts.length ? parts.join(" AND ") : "TRUE";
}

export async function listActions(user: CurrentUser, f: ActionFilters, opts: { all?: boolean } = {}) {
  const sql = new Sql();
  const where = actionWhere(user, f, sql);
  const total = Number((await queryOne<{ n: string }>(`SELECT count(*) n FROM audit_events a WHERE ${where}`, sql.params))?.n ?? 0);
  const order = `a.${f.sort} ${f.dir === "asc" ? "ASC" : "DESC"}, a.id ${f.dir === "asc" ? "ASC" : "DESC"}`;
  const limit = opts.all ? "" : `LIMIT ${sql.add(f.pageSize)} OFFSET ${sql.add((f.page - 1) * f.pageSize)}`;
  // Company name comes from `leads` (not the active view) so history stays
  // readable even if a lead is later dropped.
  const rows = await query<ActionRow>(
    `SELECT a.id, a.occurred_at, a.user_id, a.user_email, a.action, a.lead_id, l.company, a.resource_type, a.resource_id,
            a.resource_name, a.result, a.metadata
       FROM audit_events a LEFT JOIN leads l ON l.id = a.lead_id
      WHERE ${where} ORDER BY ${order} ${limit}`,
    sql.params,
  );
  return { rows, total, page: f.page, pageSize: f.pageSize, pageCount: Math.max(1, Math.ceil(total / f.pageSize)) };
}

export type LoginRow = {
  id: string;
  occurred_at: string;
  event: string;
  result: string;
  reason: string | null;
  email: string | null;
  idp: string | null;
  idp_subject: string | null;
  ip: string | null;
  user_agent: string | null;
  session_id: string | null;
  last_active_at: string | null;
  session_status: "active" | "logged_out" | "expired" | "idle_timeout" | "revoked" | null;
};

export async function listLogins(f: LoginFilters, opts: { all?: boolean } = {}) {
  const sql = new Sql();
  const parts = dateRange(sql, "e.occurred_at", f.from, f.to);
  if (f.email) parts.push(`e.email ILIKE ${sql.add(`%${f.email.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)}`);
  if (f.event) parts.push(`e.event = ${sql.add(f.event)}`);
  if (f.result) parts.push(`e.result = ${sql.add(f.result)}`);
  const where = parts.length ? parts.join(" AND ") : "TRUE";
  const total = Number((await queryOne<{ n: string }>(`SELECT count(*) n FROM login_events e WHERE ${where}`, sql.params))?.n ?? 0);
  const idle = sql.add(env.sessionIdleMinutes);
  const order = `e.${f.sort} ${f.dir === "asc" ? "ASC" : "DESC"}, e.id ${f.dir === "asc" ? "ASC" : "DESC"}`;
  const limit = opts.all ? "" : `LIMIT ${sql.add(f.pageSize)} OFFSET ${sql.add((f.page - 1) * f.pageSize)}`;
  const rows = await query<LoginRow>(
    `SELECT e.id, e.occurred_at, e.event, e.result, e.reason, e.email, e.idp, e.idp_subject, e.ip, e.user_agent, e.session_id,
            s.last_active_at,
            CASE
              WHEN s.id IS NULL THEN NULL
              WHEN s.ended_at IS NOT NULL THEN CASE s.end_reason WHEN 'logout' THEN 'logged_out' ELSE s.end_reason END
              WHEN s.expires_at <= now() THEN 'expired'
              WHEN s.last_active_at <= now() - make_interval(mins => ${idle}) THEN 'idle_timeout'
              ELSE 'active'
            END AS session_status
       FROM login_events e LEFT JOIN sessions s ON s.id = e.session_id
      WHERE ${where} ORDER BY ${order} ${limit}`,
    sql.params,
  );
  return { rows, total, page: f.page, pageSize: f.pageSize, pageCount: Math.max(1, Math.ceil(total / f.pageSize)) };
}

export async function loginKpis() {
  const todayIst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const row = await queryOne<Record<string, string>>(
    `SELECT
       (SELECT count(*) FROM users) AS registered,
       (SELECT count(DISTINCT user_id) FROM login_events WHERE event = 'login' AND result = 'success') AS unique_logged_in,
       (SELECT count(*) FROM sessions WHERE ended_at IS NULL AND expires_at > now()
          AND last_active_at > now() - make_interval(mins => $1)) AS active_sessions,
       (SELECT count(*) FROM login_events WHERE event = 'login' AND result = 'failure') AS failed,
       (SELECT count(*) FROM login_events WHERE event = 'login' AND result = 'success' AND occurred_at >= $2) AS today`,
    [env.sessionIdleMinutes, istDayStartUtc(todayIst)],
  );
  return {
    registered: Number(row?.registered ?? 0),
    uniqueLoggedIn: Number(row?.unique_logged_in ?? 0),
    activeSessions: Number(row?.active_sessions ?? 0),
    failed: Number(row?.failed ?? 0),
    today: Number(row?.today ?? 0),
  };
}

export async function listAdminChanges(page: number, pageSize: number) {
  const total = Number((await queryOne<{ n: string }>(`SELECT count(*) n FROM admin_audit_events`))?.n ?? 0);
  const rows = await query(
    `SELECT id, occurred_at, actor_email, action, target_type, target_id, before_state, after_state, metadata
       FROM admin_audit_events ORDER BY occurred_at DESC, id DESC LIMIT $1 OFFSET $2`,
    [pageSize, (page - 1) * pageSize],
  );
  return { rows, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function auditFilterOptions(user: CurrentUser) {
  const own = !user.permissions.has("audit.view_all");
  const [emails, actions, resourceTypes, companies] = await Promise.all([
    own ? Promise.resolve([{ v: user.email }]) : query<{ v: string }>(`SELECT DISTINCT user_email v FROM audit_events WHERE user_email IS NOT NULL ORDER BY 1`),
    query<{ v: string }>(`SELECT DISTINCT action v FROM audit_events ${own ? "WHERE user_id = $1" : ""} ORDER BY 1`, own ? [user.id] : []),
    query<{ v: string }>(`SELECT DISTINCT resource_type v FROM audit_events WHERE resource_type IS NOT NULL ${own ? "AND user_id = $1" : ""} ORDER BY 1`, own ? [user.id] : []),
    query<{ id: string; company: string }>(
      `SELECT DISTINCT a.lead_id id, l.company FROM audit_events a JOIN leads l ON l.id = a.lead_id ${own ? "WHERE a.user_id = $1" : ""} ORDER BY 1`,
      own ? [user.id] : [],
    ),
  ]);
  return {
    emails: emails.map((r) => r.v),
    actions: actions.map((r) => r.v),
    resourceTypes: resourceTypes.map((r) => r.v),
    companies,
  };
}
