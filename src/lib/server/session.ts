import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { query, queryOne } from "./db";
import { env } from "./env";
import { clientIpFrom } from "./client-ip";
import { hashToken, randomToken } from "./crypto";
import { recordLoginEvent, type AuditActor } from "./audit";
import { PUBLIC_PERMISSIONS, effectivePermissions, type Permission, type Role } from "../shared/permissions";
import { PATH_HEADER, signInHref } from "../shared/auth-links";

export const SESSION_COOKIE = "ethara_session";

export type CurrentUser = {
  id: string;
  email: string;
  name: string | null;
  pictureUrl: string | null;
  role: Role;
  permissions: Set<Permission>;
  sessionId: string;
  sessionExpiresAt: string;
  ip: string | null;
};

type SessionRow = {
  session_id: string;
  created_at: Date;
  last_active_at: Date;
  expires_at: Date;
  ended_at: Date | null;
  user_id: string;
  email: string;
  name: string | null;
  picture_url: string | null;
  role: Role;
  status: string;
  idp: string;
};

export async function clientInfo() {
  const h = await headers();
  const ip = clientIpFrom(h);
  return { ip, userAgent: h.get("user-agent") };
}

export async function createSession(userId: string, idp: string) {
  const token = randomToken();
  const { ip, userAgent } = await clientInfo();
  const expires = new Date(Date.now() + env.sessionAbsoluteHours * 3600_000);
  const row = await queryOne<{ id: string }>(
    `INSERT INTO sessions (token_hash, user_id, idp, expires_at, ip, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [hashToken(token), userId, idp, expires, ip, userAgent?.slice(0, 400) ?? null],
  );
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
    expires,
  });
  return { sessionId: row!.id, expires };
}

async function endSession(row: SessionRow, reason: "logout" | "expired" | "idle_timeout" | "revoked") {
  // Only the request that actually closes the session records the event.
  const closed = await query(
    `UPDATE sessions SET ended_at = now(), end_reason = $2 WHERE id = $1 AND ended_at IS NULL RETURNING id`,
    [row.session_id, reason],
  );
  if (closed.length && reason !== "logout") {
    const { ip, userAgent } = await clientInfo();
    await recordLoginEvent({
      event: reason === "revoked" ? "session_revoked" : "session_expired",
      result: "success",
      reason,
      email: row.email,
      userId: row.user_id,
      idp: row.idp,
      sessionId: row.session_id,
      ip,
      userAgent,
    });
  }
}

/**
 * Resolves the signed-in user from the session cookie, enforcing absolute
 * expiry, idle timeout and account status. Returns null when not signed in.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const row = await queryOne<SessionRow>(
    `SELECT s.id AS session_id, s.created_at, s.last_active_at, s.expires_at, s.ended_at, s.idp,
            u.id AS user_id, u.email, u.name, u.picture_url, u.role, u.status
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1`,
    [hashToken(token)],
  );
  if (!row || row.ended_at) return null;

  const now = Date.now();
  if (row.expires_at.getTime() <= now) {
    await endSession(row, "expired");
    return null;
  }
  if (row.last_active_at.getTime() + env.sessionIdleMinutes * 60_000 <= now) {
    await endSession(row, "idle_timeout");
    return null;
  }
  if (row.status !== "active") {
    await endSession(row, "revoked");
    return null;
  }
  // Throttle activity writes to once a minute.
  if (now - row.last_active_at.getTime() > 60_000) {
    await query(`UPDATE sessions SET last_active_at = now() WHERE id = $1`, [row.session_id]);
  }

  const [perms, overrides] = await Promise.all([
    query<{ permission: Permission }>(`SELECT permission FROM role_permissions WHERE role = $1`, [row.role]),
    query<{ permission: Permission; granted: boolean }>(`SELECT permission, granted FROM user_permission_overrides WHERE user_id = $1`, [row.user_id]),
  ]);
  const { ip } = await clientInfo();
  return {
    id: row.user_id,
    email: row.email,
    name: row.name,
    pictureUrl: row.picture_url,
    role: row.role,
    permissions: effectivePermissions(
      row.role,
      perms.map((p) => p.permission),
      Object.fromEntries(overrides.map((o) => [o.permission, o.granted])),
      row.email,
    ),
    sessionId: row.session_id,
    sessionExpiresAt: row.expires_at.toISOString(),
    ip,
  };
}

export async function signOut(): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await query(
      `UPDATE sessions SET ended_at = now(), end_reason = 'logout' WHERE token_hash = $1 AND ended_at IS NULL`,
      [hashToken(token)],
    );
  }
  jar.delete(SESSION_COOKIE);
  return user;
}

export function actorOf(u: CurrentUser): AuditActor {
  return { userId: u.id, email: u.email, sessionId: u.sessionId, ip: u.ip };
}

export function can(u: CurrentUser, p: Permission): boolean {
  return u.permissions.has(p);
}

/** Permission check that also covers visitors on the public dashboard (null). */
export function viewerCan(u: CurrentUser | null, p: Permission): boolean {
  return u ? u.permissions.has(p) : PUBLIC_PERMISSIONS.includes(p);
}

// ---- Page helpers (Server Components) -------------------------------------

/** The page path + query the browser asked for (set by src/proxy.ts). */
async function requestedPath(): Promise<string> {
  return (await headers()).get(PATH_HEADER) ?? "/";
}

/** Sends the visitor through Google sign-in and back to the page they asked for. */
export async function redirectToSignIn(returnTo?: string): Promise<never> {
  redirect(signInHref(returnTo ?? (await requestedPath())));
}

export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) return redirectToSignIn();
  return u;
}

export async function requirePermission(p: Permission): Promise<CurrentUser> {
  const u = await requireUser();
  if (!can(u, p)) redirect(u.role === "buyer" ? "/catalogue" : "/forbidden");
  return u;
}

/**
 * For public dashboard pages: returns the signed-in user, or null for a
 * visitor who isn't signed in. Anything outside PUBLIC_PERMISSIONS still
 * needs a session; signed-in users need the permission itself.
 */
export async function requireViewer(p: Permission): Promise<CurrentUser | null> {
  const u = await getCurrentUser();
  if (viewerCan(u, p)) return u;
  if (!u) return redirectToSignIn();
  // External buyers only ever have the catalogue; send them back to it.
  redirect(u.role === "buyer" ? "/catalogue" : "/forbidden");
}
