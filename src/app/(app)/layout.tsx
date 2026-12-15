import { getCurrentUser } from "@/lib/server/session";
import { AppShell } from "@/components/shell/app-shell";
import { NAV } from "@/components/shell/nav";
import { sidebarCatalog } from "@/lib/server/catalog";
import { CONSOLE_LABEL, PUBLIC_PERMISSIONS } from "@/lib/shared/permissions";

// The dashboard is public. Each page decides for itself whether it needs a
// session (see requireViewer / requireUser in src/lib/server/session.ts).
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  const items = user
    ? NAV.filter((i) => i.anyOf.some((p) => user.permissions.has(p)))
    : // Visitors see the public sections, plus Samples, which leads to sign-in.
      NAV.filter((i) => !i.adminOnly && (i.signInPrompt || i.anyOf.some((p) => PUBLIC_PERMISSIONS.includes(p))));
  const catalog = await sidebarCatalog(user);
  return (
    <AppShell
      items={items}
      catalog={catalog}
      user={user ? { email: user.email, name: user.name, pictureUrl: user.pictureUrl, roleLabel: CONSOLE_LABEL(user.role) } : null}
    >
      {children}
    </AppShell>
  );
}
