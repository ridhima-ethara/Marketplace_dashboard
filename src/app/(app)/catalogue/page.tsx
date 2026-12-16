import { getCurrentUser } from "@/lib/server/session";
import { leadingSamples, visibleDatasets } from "@/lib/server/catalogue-view";
import { CatalogueOverview } from "@/components/catalogue/catalogue-overview";
import { isStaffRole } from "@/lib/shared/permissions";

export const metadata = { title: "Catalogue" };

export default async function CataloguePage() {
  const user = await getCurrentUser();
  const datasets = await visibleDatasets(user ? isStaffRole(user.role) : false);
  const samples = await leadingSamples(datasets.map((d) => d.id));
  return <CatalogueOverview datasets={datasets} samples={samples} signedIn={Boolean(user)} />;
}
