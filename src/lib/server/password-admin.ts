import "server-only";
import { env } from "./env";
import { query, queryOne } from "./db";
import { recordAdminAudit } from "./audit";
import { normaliseEmail } from "./buyer-access";
import { hashPassword, passwordProblem } from "./passwords";
import { isProtectedAdmin, type Role } from "../shared/permissions";

/**
 * Password management for the operator command (scripts/set-password.ts).
 * Kept apart from password-auth.ts, which pulls in the web session code, so a
 * command-line script can load it.
 */

export const PASSWORD_IDP = "password";

export type SetPasswordResult = { userId: string; role: Role; created: boolean; sessionsEnded: number };

/**
 * Sets or resets an account's password: the way staff and admins get one, and
 * how anyone's password is reset. For the operator command only (it trusts
 * its caller); never expose it to a web request. The account must exist,
 * except a bootstrap or protected admin, which is created as an Admin. Every
 * open session of the account is ended.
 */
export async function setPassword(rawEmail: string, password: string, operator: string): Promise<SetPasswordResult> {
  const email = normaliseEmail(rawEmail);
  if (!email) throw new Error("Enter a valid email address.");
  const weak = passwordProblem(password, email);
  if (weak) throw new Error(weak);

  let created = false;
  let user = await queryOne<{ id: string; role: Role; status: string }>(`SELECT id, role, status FROM users WHERE email = $1`, [email]);
  if (!user) {
    if (!(isProtectedAdmin(email) || env.bootstrapAdminEmails.includes(email))) {
      throw new Error(`No account for ${email}. Add it in User Management (staff) or approve it on Buyer Access (buyers) first.`);
    }
    user = await queryOne<{ id: string; role: Role; status: string }>(
      `INSERT INTO users (email, idp, role, provisioned_by) VALUES ($1, $2, 'admin', 'bootstrap') RETURNING id, role, status`,
      [email, PASSWORD_IDP],
    );
    created = true;
  }
  if (user!.status !== "active") throw new Error(`${email} is disabled. Re-enable it in User Management first.`);

  const hash = await hashPassword(password);
  await query(
    `INSERT INTO user_passwords (user_id, hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, updated_at = now()`,
    [user!.id, hash],
  );
  await query(`DELETE FROM password_signups WHERE email = $1`, [email]);
  const ended = await query(
    `UPDATE sessions SET ended_at = now(), end_reason = 'revoked' WHERE user_id = $1 AND ended_at IS NULL RETURNING id`,
    [user!.id],
  );
  await recordAdminAudit(
    { userId: null, email: operator },
    { action: "user.password_set", targetType: "user", targetId: user!.id, metadata: { email, role: user!.role, created, sessionsEnded: ended.length } },
  );
  return { userId: user!.id, role: user!.role, created, sessionsEnded: ended.length };
}
