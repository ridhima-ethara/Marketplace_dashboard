import { headers } from "next/headers";
import { getCurrentUser, redirectToSignIn } from "@/lib/server/session";
import { PATH_HEADER, isPublicCataloguePath } from "@/lib/shared/auth-links";
import { AppShell } from "@/components/shell/app-shell";
import { NAV } from "@/components/shell/nav";
import { sidebarCatalog } from "@/lib/server/catalog";
import { sidebarDatasets } from "@/lib/server/catalogue-view";
import { CONSOLE_LABEL, isStaffRole } from "@/lib/shared/permissions";

// One app for everyone. Signed-out visitors see the catalogue only; buyers
// get the catalogue once signed in; staff also get the admin pages (staff pages
// send buyers back to the catalogue, see requirePermission / requireViewer).
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await getCurrentUser();
  if (!user) {
    const path = ((await headers()).get(PATH_HEADER) ?? "/").split(/[?#]/)[0];
    if (!isPublicCataloguePath(path)) return redirectToSignIn();
  }
  const staff = user ? isStaffRole(user.role) : false;
  const items = user
    ? NAV.filter((i) => i.anyOf.some((p) => user.permissions.has(p)) && (staff || !i.staffOnly))
    : NAV.filter((i) => !i.adminOnly && !i.staffOnly && i.anyOf.includes("catalog.view"));
  const catalog = staff ? await sidebarCatalog(user) : [];
  const datasets = !user || user.permissions.has("catalog.view") ? await sidebarDatasets(staff) : [];
  return (
    <AppShell
      items={items}
      catalog={catalog}
      datasets={datasets}
      user={user ? { email: user.email, name: user.name, pictureUrl: user.pictureUrl, roleLabel: CONSOLE_LABEL(user.role), isStaff: staff } : null}
    >
      {children}
    </AppShell>
  );
}
