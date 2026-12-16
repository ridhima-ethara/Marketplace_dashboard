import type { Permission } from "@/lib/shared/permissions";
import { CODING_MARKETPLACE } from "@/lib/shared/catalogue";

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  anyOf: Permission[];
  adminOnly?: boolean;
  /** Shown to signed-out visitors with a lock; opening it starts Google sign-in. */
  signInPrompt?: boolean;
  /** Listed with the catalogue datasets at the top of the sidebar. */
  section?: "ots";
  /** Hidden from external buyers even when they hold the permission. */
  staffOnly?: boolean;
  /** Active only on its own path, not on the pages below it. */
  exact?: boolean;
  /** Opens another site in a new tab. */
  external?: boolean;
};

export const NAV: NavItem[] = [
  { href: "/catalogue", label: "Catalogue", icon: "Store", anyOf: ["catalog.view"], section: "ots", exact: true },
  { href: "/insights", label: "Buyer Interest", icon: "TrendingUp", anyOf: ["catalog.insights"], section: "ots" },
  { href: "/admin/catalogue", label: "Catalogue Manager", icon: "PackageOpen", anyOf: ["catalog.manage"], section: "ots" },
  { href: "/admin/buyers", label: "Buyer Access", icon: "UserCheck", anyOf: ["catalog.manage"], section: "ots" },
  {
    href: CODING_MARKETPLACE.url,
    label: CODING_MARKETPLACE.label,
    icon: "Code2",
    anyOf: ["catalog.view"],
    section: "ots",
    external: true,
  },
  { href: "/audit", label: "User Activity & Audit Logs", icon: "ScrollText", anyOf: ["audit.view_all", "audit.view_own"] },
  { href: "/admin/users", label: "User Management", icon: "Users", anyOf: ["users.manage"], adminOnly: true },
  { href: "/admin/settings", label: "Integrations & Settings", icon: "Settings2", anyOf: ["integrations.manage"], adminOnly: true },
];
