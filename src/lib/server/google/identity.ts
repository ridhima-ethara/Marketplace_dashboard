import "server-only";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../env";
import { query, queryOne } from "../db";
import { createSession } from "../session";
import { recordAudit, recordLoginEvent } from "../audit";
import { getSetting } from "../settings";
import type { GoogleIdClaims } from "./oauth";
import { ensureProtectedAdmins } from "../admin";
import { isProtectedAdmin, type Role } from "../../shared/permissions";
import { buyerAccessFor, createAccessRequest } from "../buyer-access";
import { notifyTeam } from "../mailer";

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

type UserRow = { id: string; email: string; status: string; idp_subject: string | null; role: Role };

export type SignInFailure = "unverified" | "disabled" | "not_authorized";

/** Company a sign-in was started from (e.g. a sample on /companies/L-004), for the audit trail. */
export function companyFromPath(path: string): string | null {
  return path.match(/^\/companies\/([A-Za-z0-9_-]{1,40})(?:[/?#]|$)/)?.[1] ?? null;
}

/** An identity whose email has been proven by Google's signed ID token (`sub` set). `sub` is null only for the local dev sign-in. */
export type VerifiedIdentity = {
  email: string;
  /** Google account ID (`sub`); null for email-code sign-ins. */
  sub: string | null;
  /** Google Workspace hosted domain (`hd`), proving a Workspace account. */
  hd: string | null;
  name: string | null;
  picture: string | null;
};

export type SignInResult = { ok: true; userId: string; email: string; role: Role } | { ok: false; reason: SignInFailure };

/**
 * Applies Ethara's access policy to verified Google claims, then creates the
 * session and records the sign-in (verified email, Google account ID, time and
 * the content that was requested).
 */
export async function signInWithClaims(
  claims: GoogleIdClaims,
  ctx: { returnTo: string; ip: string | null; userAgent: string | null; idp: string },
): Promise<SignInResult> {
  const email = claims.email?.toLowerCase() ?? null;
  const sub = claims.sub ?? null;
  if (!email || !sub || claims.email_verified !== true) {
    await recordLoginEvent({ idp: ctx.idp, ip: ctx.ip, userAgent: ctx.userAgent, event: "login", result: "failure", email, idpSubject: sub, reason: "email_not_verified" });
    return { ok: false, reason: "unverified" };
  }
  return signInVerified({ email, sub, hd: claims.hd ?? null, name: claims.name ?? null, picture: claims.picture ?? null }, ctx);
}

/**
 * Who may sign in, for a verified email:
 * - existing active users (buyers are re-checked against the buyer access list every time);
 * - bootstrap / protected admins;
 * - staff from ALLOWED_EMAIL_DOMAINS (Google needs the matching Workspace `hd`);
 * - buyers on the buyer access list, or anyone when open buyer sign-up is on.
 *   Anyone else gets an access request queued for the team.
 */
export async function signInVerified(
  id: VerifiedIdentity,
  ctx: { returnTo: string; ip: string | null; userAgent: string | null; idp: string },
): Promise<SignInResult> {
  const email = id.email.toLowerCase();
  const sub = id.sub;
  const base = { idp: ctx.idp, ip: ctx.ip, userAgent: ctx.userAgent, event: "login" as const, result: "failure" as const };
  const withIdentity = { ...base, email, idpSubject: sub };
  const viaEmailCode = sub === null; // local dev sign-in only (src/app/api/dev/login)

  const domain = email.split("@")[1];
  const staffDomain = env.allowedEmailDomains.includes(domain);
  const domainAllowed = staffDomain && (viaEmailCode || id.hd === domain); // hd proves a Workspace account
  const autoProvision = (await getSetting<boolean>("auto_provision_domain_users")) ?? true;
  if (isProtectedAdmin(email)) await ensureProtectedAdmins();
  let user = await queryOne<UserRow>(`SELECT id, email, status, idp_subject, role FROM users WHERE email = $1`, [email]);
  let buyerVia: string | null = null;

  if (user) {
    if (user.status !== "active") {
      await recordLoginEvent({ ...withIdentity, userId: user.id, reason: "account_disabled" });
      return { ok: false, reason: "disabled" };
    }
    // The Google account ID is permanent; an email reused by a different account is refused.
    if (sub && user.idp_subject && user.idp_subject !== sub) {
      await recordLoginEvent({ ...withIdentity, userId: user.id, reason: "subject_mismatch" });
      return { ok: false, reason: "not_authorized" };
    }
    if (user.role === "buyer") {
      const access = await buyerAccessFor(email);
      if (!access.allowed) {
        await recordLoginEvent({ ...withIdentity, userId: user.id, reason: "buyer_access_removed" });
        return { ok: false, reason: "not_authorized" };
      }
      buyerVia = access.via;
    }
  } else {
    const isBootstrapAdmin = env.bootstrapAdminEmails.includes(email) || isProtectedAdmin(email);
    let role: Role | null = null;
    let provisionedBy = "";
    if (isBootstrapAdmin) [role, provisionedBy] = ["admin", "bootstrap"];
    else if (domainAllowed && autoProvision) [role, provisionedBy] = ["team_member", "domain"];
    else if (!staffDomain) {
      const access = await buyerAccessFor(email);
      if (access.allowed) [role, provisionedBy, buyerVia] = ["buyer", access.via!, access.via];
    }
    if (!role) {
      await recordLoginEvent({ ...withIdentity, reason: domainAllowed ? "not_approved" : staffDomain ? "domain_not_verified" : "not_on_buyer_list" });
      if (!staffDomain) await requestBuyerAccess(email, id.name, ctx.ip, "google_sign_in");
      return { ok: false, reason: "not_authorized" };
    }
    user = await queryOne<UserRow>(
      `INSERT INTO users (email, name, picture_url, idp, idp_subject, hosted_domain, role, provisioned_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, email, status, idp_subject, role`,
      [email, id.name, id.picture, viaEmailCode ? "email" : "google", sub, id.hd, role, provisionedBy],
    );
  }

  if (sub) {
    await query(
      `UPDATE users SET idp = 'google', idp_subject = $2, hosted_domain = $3, name = coalesce($4, name),
         picture_url = coalesce($5, picture_url), last_login_at = now() WHERE id = $1`,
      [user!.id, sub, id.hd, id.name, id.picture],
    );
  } else {
    await query(`UPDATE users SET idp = coalesce(idp, 'email'), name = coalesce(name, $2), last_login_at = now() WHERE id = $1`, [user!.id, id.name]);
  }
  const { sessionId } = await createSession(user!.id, viaEmailCode ? "email" : "google");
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
      metadata: { idp: ctx.idp, googleAccountId: sub, hd: id.hd, requested: ctx.returnTo, role: user!.role, ...(buyerVia ? { buyerAccess: buyerVia } : {}) },
    },
  );
  return { ok: true, userId: user!.id, email, role: user!.role };
}

/** Someone not on the buyer list: queue them for approval on the Buyer Access page. */
export async function requestBuyerAccess(
  email: string,
  name: string | null,
  ip: string | null,
  via: "google_sign_in" | "password_sign_up",
  organisation: string | null = null,
) {
  const signedUp = via === "password_sign_up";
  const created = await createAccessRequest({
    email,
    name,
    organisation,
    message: signedUp ? "Signed up with email and password (email not verified)" : null,
    ip,
  });
  if (!created) return;
  await recordAudit(null, {
    action: "buyer.access_requested",
    result: "success",
    resourceType: "buyer_access_request",
    resourceId: email,
    metadata: { name, organisation, via },
  });
  await notifyTeam(
    `Catalogue access request: ${email}`,
    `${name ?? "Someone"} (${email}${organisation ? `, ${organisation}` : ""}) ${signedUp ? "signed up for" : "tried to sign in to"} the catalogue.\n\nApprove or decline: ${env.appUrl}/admin/buyers`,
    email,
  );
}

/** Where a freshly signed-in user lands: buyers only ever inside the catalogue. */
export function landingFor(role: Role, returnTo: string): string {
  if (role === "buyer") return returnTo.startsWith("/catalogue") ? returnTo : "/catalogue";
  return returnTo;
}

/** Staff need the one-time Drive grant only when Drive sample previews are on (DRIVE_SAMPLES=1); buyers never do. */
export async function needsDriveGrant(userId: string, role: Role): Promise<boolean> {
  if (role === "buyer" || !env.driveSamples) return false;
  return !(await hasDriveAccess(userId));
}

/** True when the user has already authorised read-only Drive access (tokens are held server-side). */
export async function hasDriveAccess(userId: string): Promise<boolean> {
  const row = await queryOne<{ scopes: string; refresh: boolean }>(
    `SELECT scopes, refresh_token_enc IS NOT NULL AS refresh FROM oauth_tokens WHERE user_id = $1`,
    [userId],
  );
  return Boolean(row?.scopes.includes("drive.readonly") && row.refresh);
}
