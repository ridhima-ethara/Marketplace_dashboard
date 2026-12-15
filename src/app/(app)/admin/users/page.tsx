import { requirePermission } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { UsersClient } from "@/components/admin/users-client";

export const metadata = { title: "User Management" };

export default async function UsersPage() {
  const user = await requirePermission("users.manage");
  return (
    <div>
      <PageHeader
        eyebrow="Admin Console"
        title="User Management"
        description="Add any email, assign the Admin or User role, and grant or revoke individual modules. Every change is enforced on the server and recorded in the administrative audit log."
      />
      <UsersClient selfId={user.id} />
    </div>
  );
}
