import { redirect } from "next/navigation";
import { requireUser, can } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { AuditClient } from "@/components/audit/audit-client";

export const metadata = { title: "User Activity & Audit Logs" };

export default async function AuditPage() {
  const user = await requireUser();
  if (user.role === "buyer") redirect("/catalogue");
  if (!can(user, "audit.view_all") && !can(user, "audit.view_own")) redirect("/forbidden");
  const scope = can(user, "audit.view_all") ? "all" : "own";
  return (
    <div>
      <PageHeader
        eyebrow="User Activity & Audit Logs"
        title={scope === "all" ? "Who signed in and what they accessed" : "Your activity history"}
        description={
          scope === "all"
            ? "Every sign-in, file preview, download, export and permission change, recorded server-side against the verified Google identity."
            : "Your own sign-ins and actions on this platform."
        }
      />
      <AuditClient
        scope={scope}
        canLogins={can(user, "login_activity.view")}
        canExport={can(user, "export.user_activity")}
        canAdmin={can(user, "users.manage")}
      />
    </div>
  );
}
