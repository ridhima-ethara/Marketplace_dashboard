export const PERMISSIONS = {
  "dashboard.view": "View dashboard and pipeline",
  "leads.view_all": "Access samples for every company (otherwise only assigned companies)",
  "samples.preview": "Preview sample files",
  "samples.download": "Download sample files",
  "qc.view_reports": "View QC reports",
  "analytics.view": "View analytics & insights",
  "export.pipeline": "Export pipeline, company and QC reports",
  "export.user_activity": "Export user activity report",
  "audit.view_all": "View all users' activity logs",
  "audit.view_own": "View own activity history",
  "login_activity.view": "View login activity",
  "users.manage": "Manage users, roles and access",
  "integrations.manage": "Manage integrations and system configuration",
  "catalog.view": "View the OTS data catalogue and its samples",
  "catalog.manage": "Manage catalogue datasets, samples and buyer access",
  "catalog.insights": "View buyer interest (who viewed which datasets and samples)",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const ROLES = ["admin", "leadership", "team_member", "buyer"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "Admin",
  leadership: "User",
  team_member: "User",
  buyer: "Buyer",
};

/** Roles an admin can assign: Admin → Admin Console, User → User Console. */
export const ASSIGNABLE_ROLES = ["admin", "team_member"] as const satisfies readonly Role[];
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const CONSOLE_LABEL = (role: Role) => (role === "admin" ? "Admin Console" : role === "buyer" ? "Buyer" : "User Console");

/**
 * External buyers only ever get the catalogue, whatever role_permissions or
 * per-user overrides say, so a misconfiguration can never expose the pipeline.
 */
export const BUYER_PERMISSIONS: Permission[] = ["catalog.view"];

/**
 * The two initial admins. Always Admin, always active, and they always keep the
 * admin modules, so nobody can lock the platform out by accident.
 */
export const PROTECTED_ADMIN_EMAILS = ["sathvik.boorgu@ethara.ai", "ridhima@ethara.ai"] as const;
export function isProtectedAdmin(email: string | null | undefined): boolean {
  return PROTECTED_ADMIN_EMAILS.includes((email ?? "").trim().toLowerCase() as (typeof PROTECTED_ADMIN_EMAILS)[number]);
}

/**
 * Admin Console modules. A User Console account never has these from its role;
 * an admin can still grant one to a specific person.
 */
export const ADMIN_MODULE_PERMISSIONS: Permission[] = [
  "audit.view_all",
  "audit.view_own",
  "login_activity.view",
  "export.user_activity",
  "users.manage",
  "integrations.manage",
  "catalog.manage",
];

/** Module-level permissions as shown in the Admin Console, grouped by dashboard section. */
export const MODULES: { key: string; label: string; description: string; permissions: Permission[]; adminModule?: boolean }[] = [
  { key: "pipeline", label: "Data Sourcing Pipeline", description: "Pipeline, company details and exports", permissions: ["dashboard.view", "export.pipeline"] },
  {
    key: "samples",
    label: "Samples",
    description: "Open, preview and download sample files",
    permissions: ["samples.preview", "samples.download", "leads.view_all"],
  },
  {
    key: "activity",
    label: "User Activity & Audit Logs",
    description: "Own and everyone's activity, sign-ins and activity exports",
    permissions: ["audit.view_own", "audit.view_all", "login_activity.view", "export.user_activity"],
    adminModule: true,
  },
  { key: "users", label: "User Management", description: "Add users, assign roles, grant or revoke modules", permissions: ["users.manage"], adminModule: true },
  {
    key: "catalogue",
    label: "OTS Data Catalogue",
    description: "Browse the buyer catalogue and see buyer interest",
    permissions: ["catalog.view", "catalog.insights"],
  },
  { key: "catalogue_admin", label: "Catalogue & Buyer Access", description: "Publish datasets, upload samples, manage who can sign in as a buyer", permissions: ["catalog.manage"], adminModule: true },
  { key: "integrations", label: "Integrations & Settings", description: "Google Sheet sync, Drive links and configuration", permissions: ["integrations.manage"], adminModule: true },
];

/** Overrides set for one user in the Admin Console: true = granted, false = revoked. */
export type PermissionOverrides = Partial<Record<Permission, boolean>>;

/**
 * Effective permissions: the role's defaults (User Console roles never carry
 * admin modules), then per-user grants and revocations. Protected admins
 * always keep the locked admin permissions.
 */
export function effectivePermissions(
  role: Role,
  rolePermissions: Iterable<Permission>,
  overrides: PermissionOverrides,
  email?: string | null,
): Set<Permission> {
  const out = new Set<Permission>();
  if (role === "buyer") {
    const defaults = new Set(rolePermissions);
    for (const p of BUYER_PERMISSIONS) {
      const o = overrides[p];
      if (o === true || (o !== false && defaults.has(p))) out.add(p);
    }
    return out;
  }
  for (const p of rolePermissions) {
    if (!(ALL_PERMISSIONS as string[]).includes(p)) continue;
    if (role !== "admin" && ADMIN_MODULE_PERMISSIONS.includes(p)) continue;
    out.add(p);
  }
  for (const [p, granted] of Object.entries(overrides) as [Permission, boolean][]) {
    if (!(ALL_PERMISSIONS as string[]).includes(p)) continue;
    if (granted) out.add(p);
    else out.delete(p);
  }
  if (role === "admin" && isProtectedAdmin(email)) for (const p of ADMIN_LOCKED) out.add(p);
  return out;
}

/** Permissions that must always stay with Admin so the system can't be locked out. */
export const ADMIN_LOCKED: Permission[] = ["users.manage", "integrations.manage", "audit.view_all"];

/**
 * What anyone can do without signing in: nothing. The app's link is shared
 * with external buyers, and the sourcing pipeline (seller names, stages,
 * remarks, risks) is internal, so every page needs a session. Buyers see only
 * the OTS catalogue (BUYER_PERMISSIONS).
 */
export const PUBLIC_PERMISSIONS: Permission[] = [];

/** Ethara staff (any internal role), as opposed to external buyers. */
export function isStaffRole(role: Role): boolean {
  return role !== "buyer";
}
