import { requirePermission } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { BuyerAccessClient } from "@/components/admin/buyer-access-client";
import { listAccessRequests, listBuyerAccess } from "@/lib/server/buyer-access";
import { getSetting } from "@/lib/server/settings";
import { env } from "@/lib/server/env";

export const metadata = { title: "Buyer Access" };

export default async function BuyerAccessPage() {
  await requirePermission("catalog.manage");
  const [entries, requests, openSignup] = await Promise.all([listBuyerAccess(), listAccessRequests(), getSetting<boolean>("buyer_open_signup")]);
  return (
    <div>
      <PageHeader
        eyebrow="OTS Catalogue"
        title="Buyer Access"
        description="External buyers sign in with their own email and only ever see the catalogue, never the sourcing pipeline. Control who gets in here."
      />
      <BuyerAccessClient entries={entries} requests={requests} openSignup={openSignup === true} appUrl={env.appUrl} />
    </div>
  );
}
