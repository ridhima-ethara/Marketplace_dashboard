import "server-only";
import { query, tx } from "./db";
import { logger } from "./logger";
import type { AuditAction } from "../shared/audit-actions";

const SECRET_KEYS = /token|secret|password|authorization|cookie|code_verifier|refresh|id_token/i;

/** Remove anything that looks like a credential before it reaches the log. */
function scrub(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SECRET_KEYS.test(k)) continue;
    out[k] = v && typeof v === "object" && !Array.isArray(v) ? scrub(v as Record<string, unknown>) : v;
  }
  return out;
}

export type AuditActor = { userId: string; email: string; sessionId?: string | null; ip?: string | null };

export type AuditInput = {
  action: AuditAction;
  result: "success" | "failure" | "denied";
  leadId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  resourceName?: string | null;
  metadata?: Record<string, unknown>;
  /** Skip if the same actor logged the same action on the same resource within N seconds. */
  dedupeSeconds?: number;
};

const INSERT_EVENT = `INSERT INTO audit_events (user_id, user_email, action, lead_id, resource_type, resource_id, resource_name, result, metadata, session_id, ip)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`;

export async function recordAudit(actor: AuditActor | null, e: AuditInput): Promise<void> {
  const values = [
    actor?.userId ?? null,
    actor?.email ?? null,
    e.action,
    e.leadId ?? null,
    e.resourceType ?? null,
    e.resourceId ?? null,
    e.resourceName ?? null,
    e.result,
    scrub(e.metadata ?? {}),
    actor?.sessionId ?? null,
    actor?.ip ?? null,
  ];
  try {
    if (!e.dedupeSeconds || !actor) {
      await query(INSERT_EVENT, values);
      return;
    }
    // Check and insert under one lock per (user, action, resource), so two
    // requests arriving together (video range loads, a double-fired effect)
    // still count once.
    const dedupeSeconds = e.dedupeSeconds;
    await tx(async (c) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`audit:${actor.userId}:${e.action}:${e.resourceId ?? ""}:${e.leadId ?? ""}`]);
      const recent = await c.query(
        `SELECT 1 FROM audit_events WHERE user_id = $1 AND action = $2
           AND coalesce(resource_id,'') = coalesce($3,'') AND coalesce(lead_id,'') = coalesce($4,'')
           AND result = $5 AND occurred_at > now() - make_interval(secs => $6) LIMIT 1`,
        [actor.userId, e.action, e.resourceId ?? null, e.leadId ?? null, e.result, dedupeSeconds],
      );
      if (!recent.rowCount) await c.query(INSERT_EVENT, values);
    });
  } catch (err) {
    // Audit failures must be visible to operators but must not leak to users.
    logger.error("audit.write_failed", { action: e.action, error: String(err) });
    throw err;
  }
}

export async function recordAdminAudit(
  // userId is null for an operator working from the command line.
  actor: Omit<AuditActor, "userId"> & { userId: string | null },
  e: {
    action: string;
    targetType: string;
    targetId?: string | null;
    before?: unknown;
    after?: unknown;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await query(
    `INSERT INTO admin_audit_events (actor_id, actor_email, action, target_type, target_id, before_state, after_state, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      actor.userId,
      actor.email,
      e.action,
      e.targetType,
      e.targetId ?? null,
      e.before === undefined ? null : JSON.stringify(e.before),
      e.after === undefined ? null : JSON.stringify(e.after),
      scrub(e.metadata ?? {}),
    ],
  );
}

export async function recordLoginEvent(e: {
  event: "login" | "logout" | "session_expired" | "session_revoked";
  result: "success" | "failure";
  reason?: string | null;
  email?: string | null;
  userId?: string | null;
  idp?: string | null;
  idpSubject?: string | null;
  sessionId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  await query(
    `INSERT INTO login_events (event, result, reason, email, user_id, idp, idp_subject, session_id, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      e.event,
      e.result,
      e.reason ?? null,
      e.email?.toLowerCase() ?? null,
      e.userId ?? null,
      e.idp ?? null,
      e.idpSubject ?? null,
      e.sessionId ?? null,
      e.ip ?? null,
      e.userAgent?.slice(0, 400) ?? null,
    ],
  );
}
