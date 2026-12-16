import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";

// Open to signed-out visitors (published datasets, first sample of each). A
// signed-in account without catalog.view is refused.
export default async function CatalogueLayout({ children }: LayoutProps<"/catalogue">) {
  const user = await getCurrentUser();
  if (user && !user.permissions.has("catalog.view")) redirect("/forbidden");
  return children;
}
