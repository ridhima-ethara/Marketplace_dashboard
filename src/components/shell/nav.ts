import type { Permission } from "@/lib/shared/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  anyOf: Permission[];
  adminOnly?: boolean;
  /** Shown to signed-out visitors with a lock; opening it starts Google sign-in. */
  signInPrompt?: boolean;
};

export const NAV: NavItem[] = [
  { href: "/pipeline", label: "Data Sourcing Pipeline", icon: "Workflow", anyOf: ["dashboard.view"] },
  { href: "/audit", label: "User Activity & Audit Logs", icon: "ScrollText", anyOf: ["audit.view_all", "audit.view_own"] },
  { href: "/admin/users", label: "User Management", icon: "Users", anyOf: ["users.manage"], adminOnly: true },
  { href: "/admin/settings", label: "Integrations & Settings", icon: "Settings2", anyOf: ["integrations.manage"], adminOnly: true },
];
