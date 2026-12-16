import "server-only";
import { env } from "./env";
import { query, queryOne } from "./db";
import { createSession } from "./session";
import { recordAudit, recordLoginEvent } from "./audit";
import { buyerAccessFor, isStaffDomain, normaliseEmail } from "./buyer-access";
import { requestBuyerAccess } from "./google/identity";
import { burnPasswordCheck, hashPassword, passwordProblem, verifyPassword } from "./passwords";
import { isProtectedAdmin, type Role } from "../shared/permissions";

/**
 * Email and password accounts.
 *
 * Buyers sign themselves up. There are no codes or links, so owning the email
 * is never proven. Access therefore still goes through the buyer list: a
 * sign-up is let in at once only when its exact email is on the list (an
 * admin added it); anyone else waits for approval on the Buyer Access page.
 * A domain entry or open sign-up is not enough for a password account, since
 * anyone could type any address at that domain.
 *
 * Ethara staff and admins can't sign themselves up, for the same reason: an
 * admin account must never go to whoever claims its email first. Their
 * password is set by someone with access to the server
 * (`npm run auth:set-password -- <email>`, see password-admin.ts), and from then on they sign in here
 * like anyone else. Google sign-in stays available to staff when configured.
 */

export { PASSWORD_IDP } from "./password-admin";
import { PASSWORD_IDP } from "./password-admin";

/** A pending sign-up older than this can be replaced by a new one. */
const PENDING_DAYS = 30;

type Ctx = { ip: string | null; userAgent: string | null; returnTo: string };

export type PasswordFailure = "invalid" | "staff" | "pending" | "disabled" | "not_authorized" | "exists" | "weak";
export type PasswordResult =
  | { ok: true; userId: string; role: Role }
  | { ok: false; reason: PasswordFailure; message?: string };

/** Staff, protected and bootstrap admin emails can't sign themselves up. */
export function isStaffEmail(email: string): boolean {
  return isStaffDomain(email) || isProtectedAdmin(email) || env.bootstrapAdminEmails.includes(email);
}

/** Exact-email approval, which a password account needs (see above). */
async function approvedByEmail(email: string): Promise<boolean> {
  return (await buyerAccessFor(email)).via === "buyer_access:email";
}

async function startSession(userId: string, email: string, role: Role, ctx: Ctx, event: "signed_in" | "signed_up") {
  await query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
  const { sessionId } = await createSession(userId, PASSWORD_IDP);
  await recordLoginEvent({ event: "login", result: "success", idp: PASSWORD_IDP, email, userId, sessionId, ip: ctx.ip, userAgent: ctx.userAgent });
  await recordAudit(
    { userId, email, sessionId, ip: ctx.ip },
    {
      action: "auth.signed_in",
      result: "success",
      resourceType: "page",
      resourceId: ctx.returnTo.split(/[?#]/)[0],
      metadata: { idp: PASSWORD_IDP, requested: ctx.returnTo, role, ...(event === "signed_up" ? { firstSignIn: true } : {}) },
    },
  );
}

/** Creates the buyer account (with its password) from an approved sign-up. */
async function createBuyer(email: string, name: string | null, hash: string): Promise<string> {
  const user = await queryOne<{ id: string }>(
    `INSERT INTO users (email, name, idp, role, provisioned_by) VALUES ($1, $2, $3, 'buyer', 'buyer_access:email') RETURNING id`,
    [email, name, PASSWORD_IDP],
  );
  await query(`INSERT INTO user_passwords (user_id, hash) VALUES ($1, $2)`, [user!.id, hash]);
  await query(`DELETE FROM password_signups WHERE email = $1`, [email]);
  return user!.id;
}

export async function signUpWithPassword(
  input: { email: string; password: string; name: string; organisation: string },
  ctx: Ctx,
): Promise<PasswordResult | { ok: true; pending: true }> {
  const email = normaliseEmail(input.email);
  if (!email) return { ok: false, reason: "invalid", message: "Enter a valid email address." };
  if (isStaffEmail(email)) return { ok: false, reason: "staff" };
  const weak = passwordProblem(input.password, email);
  if (weak) return { ok: false, reason: "weak", message: weak };
  const name = input.name.trim().slice(0, 120) || null;
  const organisation = input.organisation.trim().slice(0, 160) || null;

  if (await queryOne(`SELECT 1 FROM users WHERE email = $1`, [email])) return { ok: false, reason: "exists" };
  // A recent sign-up for this email can't be overwritten (that would swap its password).
  const pending = await queryOne(`SELECT 1 FROM password_signups WHERE email = $1 AND created_at > now() - make_interval(days => $2)`, [email, PENDING_DAYS]);
  if (pending) return { ok: false, reason: "pending" };

  const hash = await hashPassword(input.password);
  await query(
    `INSERT INTO password_signups (email, name, organisation, hash, ip) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, organisation = EXCLUDED.organisation, hash = EXCLUDED.hash,
       ip = EXCLUDED.ip, created_at = now()`,
    [email, name, organisation, hash, ctx.ip],
  );

  if (await approvedByEmail(email)) {
    const userId = await createBuyer(email, name, hash);
    await startSession(userId, email, "buyer", ctx, "signed_up");
    return { ok: true, userId, role: "buyer" };
  }
  await requestBuyerAccess(email, name, ctx.ip, "password_sign_up", organisation);
  await recordLoginEvent({ event: "login", result: "failure", idp: PASSWORD_IDP, email, ip: ctx.ip, userAgent: ctx.userAgent, reason: "signed_up_pending" });
  return { ok: true, pending: true };
}

export async function signInWithPassword(input: { email: string; password: string }, ctx: Ctx): Promise<PasswordResult> {
  const email = normaliseEmail(input.email) ?? input.email.trim().toLowerCase().slice(0, 254);
  const fail = async (reason: PasswordFailure, logReason: string, userId?: string) => {
    await recordLoginEvent({ event: "login", result: "failure", idp: PASSWORD_IDP, email, userId, ip: ctx.ip, userAgent: ctx.userAgent, reason: logReason });
    return { ok: false as const, reason };
  };
  const password = input.password.slice(0, 1000);

  const user = await queryOne<{ id: string; status: string; role: Role; hash: string | null }>(
    `SELECT u.id, u.status, u.role, p.hash FROM users u LEFT JOIN user_passwords p ON p.user_id = u.id WHERE u.email = $1`,
    [email],
  );
  if (user) {
    if (!user.hash) {
      await burnPasswordCheck(password);
      return fail("invalid", "no_password");
    }
    if (!(await verifyPassword(password, user.hash))) return fail("invalid", "wrong_password", user.id);
    if (user.status !== "active") return fail("disabled", "account_disabled", user.id);
    if (user.role === "buyer" && !(await buyerAccessFor(email)).allowed) return fail("not_authorized", "buyer_access_removed", user.id);
    await startSession(user.id, email, user.role, ctx, "signed_in");
    return { ok: true, userId: user.id, role: user.role };
  }

  // Only buyers sign up, so a staff email without an account is simply unknown.
  const signup = isStaffEmail(email)
    ? null
    : await queryOne<{ hash: string; name: string | null }>(`SELECT hash, name FROM password_signups WHERE email = $1`, [email]);
  if (!signup) {
    await burnPasswordCheck(password);
    return fail("invalid", "unknown_email");
  }
  if (!(await verifyPassword(password, signup.hash))) return fail("invalid", "wrong_password");
  if (!(await approvedByEmail(email))) return fail("pending", "not_approved_yet");
  const userId = await createBuyer(email, signup.name, signup.hash);
  await startSession(userId, email, "buyer", ctx, "signed_up");
  return { ok: true, userId, role: "buyer" };
}
