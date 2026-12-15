import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../env";
import { query, queryOne } from "../db";
import { createSession } from "../session";
import { recordAudit, recordLoginEvent } from "../audit";
import { getSetting } from "../settings";
import type { GoogleIdClaims } from "./oauth";
import { ensureProtectedAdmins } from "../admin";
import { isProtectedAdmin } from "../../shared/permissions";

/**
 * Google Identity Services (GIS) sign-in.
 *
 * The browser's "Sign in with Google" button returns a signed ID token (a JWT).
 * It is only a claim until this module verifies it on the server against
 * Google's published keys: signature, issuer, audience (our client ID), expiry
 * and the one-time nonce we issued. Only then is a session created.
 */

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** httpOnly cookie that binds a GIS credential to the browser that asked for it. */
export const GIS_NONCE_COOKIE = "ethara_gis_nonce";

export async function verifyGisCredential(credential: string, expectedNonce: string): Promise<GoogleIdClaims> {
  const { payload } = await jwtVerify(credential, JWKS, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: env.googleClientId,
    algorithms: ["RS256"],
    clockTolerance: 30,
    maxTokenAge: "10m",
  });
  const claims = payload as GoogleIdClaims;
  if (!claims.nonce || claims.nonce !== expectedNonce) throw new Error("nonce mismatch");
  return claims;
}

type UserRow = { id: string; email: string; status: string; idp_subject: string | null; role: string };

export type SignInFailure = "unverified" | "disabled" | "not_authorized";

/** Company a sign-in was started from (e.g. a sample on /companies/L-004), for the audit trail. */
export function companyFromPath(path: string): string | null {
  return path.match(/^\/companies\/([A-Za-z0-9_-]{1,40})(?:[/?#]|$)/)?.[1] ?? null;
}

/**
 * Applies Ethara's access policy to verified Google claims, then creates the
 * session and records the sign-in (verified email, Google account ID, time and
 * the content that was requested).
 */
export async function signInWithClaims(
  claims: GoogleIdClaims,
  ctx: { returnTo: string; ip: string | null; userAgent: string | null; idp: string },
): Promise<{ ok: true; userId: string; email: string } | { ok: false; reason: SignInFailure }> {
  const base = { idp: ctx.idp, ip: ctx.ip, userAgent: ctx.userAgent, event: "login" as const, result: "failure" as const };
  const email = claims.email?.toLowerCase() ?? null;
  const sub = claims.sub ?? null;
  const withIdentity = { ...base, email, idpSubject: sub };
  if (!email || !sub || claims.email_verified !== true) {
    await recordLoginEvent({ ...withIdentity, reason: "email_not_verified" });
    return { ok: false, reason: "unverified" };
  }

  const domain = email.split("@")[1];
  const domainAllowed = env.allowedEmailDomains.includes(domain) && claims.hd === domain; // hd proves a Workspace account
  const autoProvision = (await getSetting<boolean>("auto_provision_domain_users")) ?? true;
  if (isProtectedAdmin(email)) await ensureProtectedAdmins();
  let user = await queryOne<UserRow>(`SELECT id, email, status, idp_subject, role FROM users WHERE email = $1`, [email]);

  if (user) {
    if (user.status !== "active") {
      await recordLoginEvent({ ...withIdentity, userId: user.id, reason: "account_disabled" });
      return { ok: false, reason: "disabled" };
    }
    // The Google account ID is permanent; an email reused by a different account is refused.
    if (user.idp_subject && user.idp_subject !== sub) {
      await recordLoginEvent({ ...withIdentity, userId: user.id, reason: "subject_mismatch" });
      return { ok: false, reason: "not_authorized" };
    }
  } else {
    const isBootstrapAdmin = env.bootstrapAdminEmails.includes(email) || isProtectedAdmin(email);
    if (!isBootstrapAdmin && !(domainAllowed && autoProvision)) {
      await recordLoginEvent({ ...withIdentity, reason: domainAllowed ? "not_approved" : "domain_not_allowed" });
      return { ok: false, reason: "not_authorized" };
    }
    user = await queryOne<UserRow>(
      `INSERT INTO users (email, name, picture_url, idp, idp_subject, hosted_domain, role, provisioned_by)
       VALUES ($1,$2,$3,'google',$4,$5,$6,$7) RETURNING id, email, status, idp_subject, role`,
      [email, claims.name ?? null, claims.picture ?? null, sub, claims.hd ?? null, isBootstrapAdmin ? "admin" : "team_member", isBootstrapAdmin ? "bootstrap" : "domain"],
    );
  }

  await query(
    `UPDATE users SET idp = 'google', idp_subject = $2, hosted_domain = $3, name = coalesce($4, name),
       picture_url = coalesce($5, picture_url), last_login_at = now() WHERE id = $1`,
    [user!.id, sub, claims.hd ?? null, claims.name ?? null, claims.picture ?? null],
  );
  const { sessionId } = await createSession(user!.id, "google");
  await recordLoginEvent({ ...withIdentity, result: "success", userId: user!.id, sessionId });
  const companyId = companyFromPath(ctx.returnTo);
  await recordAudit(
    { userId: user!.id, email, sessionId, ip: ctx.ip },
    {
      action: "auth.signed_in",
      result: "success",
      leadId: companyId,
      resourceType: companyId ? "company" : "page",
      resourceId: companyId ?? ctx.returnTo.split(/[?#]/)[0],
      metadata: { idp: ctx.idp, googleAccountId: sub, hd: claims.hd ?? null, requested: ctx.returnTo },
    },
  );
  return { ok: true, userId: user!.id, email };
}

/** True when the user has already authorised read-only Drive access (tokens are held server-side). */
export async function hasDriveAccess(userId: string): Promise<boolean> {
  const row = await queryOne<{ scopes: string; refresh: boolean }>(
    `SELECT scopes, refresh_token_enc IS NOT NULL AS refresh FROM oauth_tokens WHERE user_id = $1`,
    [userId],
  );
  return Boolean(row?.scopes.includes("drive.readonly") && row.refresh);
}
