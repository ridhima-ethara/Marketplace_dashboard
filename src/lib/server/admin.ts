import "server-only";
import { query, queryOne, tx } from "./db";
import { recordAdminAudit, recordAudit, recordLoginEvent, type AuditActor } from "./audit";
import { HttpError } from "./http-error";
import {
  ADMIN_LOCKED,
  ALL_PERMISSIONS,
  ASSIGNABLE_ROLES,
  PROTECTED_ADMIN_EMAILS,
  ROLES,
  effectivePermissions,
  isProtectedAdmin,
  type Permission,
  type PermissionOverrides,
  type Role,
} from "../shared/permissions";

export type AdminUserRow = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  status: "active" | "disabled";
  idp: string | null;
  idp_subject: string | null;
  has_password: boolean;
  provisioned_by: string;
  created_at: string;
  last_login_at: string | null;
  active_sessions: number;
  companies: string[];
  overrides: PermissionOverrides;
  protected: boolean;
  effective: Permission[];
};

/**
 * The two initial admins always exist as active Admins (created on first use,
 * linked to their Google account at first sign-in). Inserts only; never removes anyone.
 */
export async function ensureProtectedAdmins() {
  for (const email of PROTECTED_ADMIN_EMAILS) {
    await query(
      `INSERT INTO users (email, role, provisioned_by) VALUES ($1, 'admin', 'protected') ON CONFLICT (email) DO NOTHING`,
      [email],
    );
    await query(`UPDATE users SET role = 'admin', status = 'active' WHERE email = $1 AND (role <> 'admin' OR status <> 'active')`, [email]);
  }
}

export async function listUsers(): Promise<AdminUserRow[]> {
  await ensureProtectedAdmins();
  const [rows, matrix] = await Promise.all([
    query<Omit<AdminUserRow, "protected" | "effective">>(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.idp, u.idp_subject, u.provisioned_by, u.created_at, u.last_login_at,
              EXISTS (SELECT 1 FROM user_passwords p WHERE p.user_id = u.id) AS has_password,
              (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.ended_at IS NULL AND s.expires_at > now()) AS active_sessions,
              coalesce((SELECT array_agg(lead_id ORDER BY lead_id) FROM user_company_access a WHERE a.user_id = u.id), '{}') AS companies,
              coalesce((SELECT jsonb_object_agg(o.permission, o.granted) FROM user_permission_overrides o WHERE o.user_id = u.id), '{}'::jsonb) AS overrides
         FROM users u ORDER BY (u.role = 'admin') DESC, u.email`,
    ),
    rolePermissionMatrix(),
  ]);
  return rows.map((r) => ({
    ...r,
    protected: isProtectedAdmin(r.email),
    effective: [...effectivePermissions(r.role, matrix[r.role] ?? [], r.overrides, r.email)],
  }));
}

async function snapshot(userId: string) {
  return queryOne<{ email: string; role: Role; status: string; companies: string[] }>(
    `SELECT email, role, status,
            coalesce((SELECT array_agg(lead_id ORDER BY lead_id) FROM user_company_access WHERE user_id = $1), '{}') AS companies
       FROM users WHERE id = $1`,
    [userId],
  );
}

async function adminCount(exceptId?: string) {
  const r = await queryOne<{ n: string }>(
    `SELECT count(*) n FROM users WHERE role = 'admin' AND status = 'active' AND id <> coalesce($1::uuid, '00000000-0000-0000-0000-000000000000')`,
    [exceptId ?? null],
  );
  return Number(r?.n ?? 0);
}

export async function addApprovedUser(actor: AuditActor, email: string, role: Role) {
  const e = email.trim().toLowerCase();
  if (e.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new HttpError(400, "Enter a valid email address");
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(role)) throw new HttpError(400, "Choose Admin or User");
  const existing = await queryOne(`SELECT 1 FROM users WHERE email = $1`, [e]);
  if (existing) throw new HttpError(409, "That account already exists");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO users (email, role, provisioned_by) VALUES ($1,$2,$3) RETURNING id`,
    [e, role, actor.email],
  );
  await recordAdminAudit(actor, { action: "user.approved", targetType: "user", targetId: row!.id, after: { email: e, role } });
  await recordAudit(actor, {
    action: "user.permissions_changed",
    result: "success",
    resourceType: "user",
    resourceId: row!.id,
    resourceName: e,
    metadata: { change: "approved_account", role },
  });
  return row!.id;
}

export async function updateUser(
  actor: AuditActor,
  userId: string,
  patch: { role?: Role; status?: "active" | "disabled"; companies?: string[] },
) {
  const before = await snapshot(userId);
  if (!before) throw new HttpError(404, "User not found");
  if (patch.role && !(ASSIGNABLE_ROLES as readonly string[]).includes(patch.role)) throw new HttpError(400, "Choose Admin or User");
  if (isProtectedAdmin(before.email) && ((patch.role && patch.role !== "admin") || patch.status === "disabled")) {
    throw new HttpError(403, `${before.email} is a protected admin. Their Admin role and access can't be removed.`, "protected_admin");
  }
  if (userId === actor.userId && (patch.status === "disabled" || (patch.role && patch.role !== "admin"))) {
    throw new HttpError(400, "You cannot remove your own admin access");
  }
  if (before.role === "admin" && (patch.status === "disabled" || (patch.role && patch.role !== "admin")) && (await adminCount(userId)) === 0) {
    throw new HttpError(400, "At least one active admin is required");
  }
  await tx(async (c) => {
    if (patch.role) await c.query(`UPDATE users SET role = $2 WHERE id = $1`, [userId, patch.role]);
    if (patch.status) await c.query(`UPDATE users SET status = $2 WHERE id = $1`, [userId, patch.status]);
    if (patch.companies) {
      const valid = await c.query<{ id: string }>(`SELECT id FROM active_leads WHERE id = ANY($1::text[])`, [patch.companies]);
      await c.query(`DELETE FROM user_company_access WHERE user_id = $1`, [userId]);
      for (const v of valid.rows) {
        await c.query(`INSERT INTO user_company_access (user_id, lead_id, granted_by) VALUES ($1,$2,$3)`, [userId, v.id, actor.email]);
      }
    }
  });
  if (patch.status === "disabled") await revokeSessions(actor, userId, "account_disabled");
  const after = await snapshot(userId);
  await recordAdminAudit(actor, { action: "user.updated", targetType: "user", targetId: userId, before, after });
  await recordAudit(actor, {
    action: "user.permissions_changed",
    result: "success",
    resourceType: "user",
    resourceId: userId,
    resourceName: before.email,
    metadata: { before, after },
  });
}

export async function revokeSessions(actor: AuditActor, userId: string, reason = "admin_revoked") {
  const ended = await query<{ id: string; email: string }>(
    `UPDATE sessions s SET ended_at = now(), end_reason = 'revoked' FROM users u
      WHERE s.user_id = $1 AND u.id = s.user_id AND s.ended_at IS NULL RETURNING s.id, u.email`,
    [userId],
  );
  for (const s of ended) {
    await recordLoginEvent({ event: "session_revoked", result: "success", reason, email: s.email, userId, sessionId: s.id, idp: "google" });
  }
  if (ended.length) {
    await recordAdminAudit(actor, { action: "sessions.revoked", targetType: "user", targetId: userId, metadata: { count: ended.length, reason } });
  }
  return ended.length;
}

/**
 * Grants (true), revokes (false) or resets (null = role default) module permissions for one user.
 * Protected admins keep the locked admin permissions; nobody can revoke their own user management.
 */
export async function setUserPermissions(actor: AuditActor, userId: string, changes: Partial<Record<Permission, boolean | null>>) {
  const before = await snapshot(userId);
  if (!before) throw new HttpError(404, "User not found");
  const entries = (Object.entries(changes) as [Permission, boolean | null][]).filter(([p]) => ALL_PERMISSIONS.includes(p));
  for (const [p, v] of entries) {
    if (v === false && isProtectedAdmin(before.email) && ADMIN_LOCKED.includes(p))
      throw new HttpError(403, `${before.email} is a protected admin and always keeps “${p}”.`, "protected_admin");
    if (v === false && userId === actor.userId && p === "users.manage") throw new HttpError(400, "You cannot remove your own user management access");
  }
  const prev = await query<{ permission: Permission; granted: boolean }>(`SELECT permission, granted FROM user_permission_overrides WHERE user_id = $1`, [userId]);
  await tx(async (c) => {
    for (const [p, v] of entries) {
      if (v === null) await c.query(`DELETE FROM user_permission_overrides WHERE user_id = $1 AND permission = $2`, [userId, p]);
      else
        await c.query(
          `INSERT INTO user_permission_overrides (user_id, permission, granted, changed_by) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, permission) DO UPDATE SET granted = EXCLUDED.granted, changed_by = EXCLUDED.changed_by, changed_at = now()`,
          [userId, p, v, actor.email],
        );
    }
  });
  const beforeO = Object.fromEntries(prev.map((o) => [o.permission, o.granted]));
  const afterO = { ...beforeO };
  for (const [p, v] of entries) {
    if (v === null) delete afterO[p];
    else afterO[p] = v;
  }
  await recordAdminAudit(actor, { action: "user.permissions_updated", targetType: "user", targetId: userId, before: beforeO, after: afterO });
  await recordAudit(actor, {
    action: "user.permissions_changed",
    result: "success",
    resourceType: "user",
    resourceId: userId,
    resourceName: before.email,
    metadata: { change: "module_permissions", changes: Object.fromEntries(entries) },
  });
}

export async function rolePermissionMatrix() {
  const rows = await query<{ role: Role; permission: Permission }>(`SELECT role, permission FROM role_permissions`);
  const out = Object.fromEntries(ROLES.map((r) => [r, [] as Permission[]])) as Record<Role, Permission[]>;
  for (const r of rows) out[r.role].push(r.permission);
  return out;
}

export async function setRolePermissions(actor: AuditActor, role: Role, permissions: Permission[]) {
  if (!ROLES.includes(role)) throw new HttpError(400, "Unknown role");
  const clean = [...new Set(permissions.filter((p) => ALL_PERMISSIONS.includes(p)))];
  if (role === "admin") for (const p of ADMIN_LOCKED) if (!clean.includes(p)) clean.push(p);
  const before = (await rolePermissionMatrix())[role];
  await tx(async (c) => {
    await c.query(`DELETE FROM role_permissions WHERE role = $1`, [role]);
    for (const p of clean) await c.query(`INSERT INTO role_permissions (role, permission) VALUES ($1,$2)`, [role, p]);
  });
  await recordAdminAudit(actor, { action: "role.permissions_updated", targetType: "role", targetId: role, before, after: clean });
  await recordAudit(actor, {
    action: "user.permissions_changed",
    result: "success",
    resourceType: "role",
    resourceId: role,
    metadata: { added: clean.filter((p) => !before.includes(p)), removed: before.filter((p) => !clean.includes(p)) },
  });
}
