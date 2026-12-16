import { requirePermission } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { CatalogueManager } from "@/components/admin/catalogue-manager";
import { listAllDatasets, listSamples } from "@/lib/server/ots-catalogue";

export const metadata = { title: "Catalogue Manager" };

export default async function CatalogueManagerPage() {
  await requirePermission("catalog.manage");
  const datasets = await listAllDatasets();
  const rows = await Promise.all(datasets.map(async (d) => ({ ...d, samples: await listSamples(d.id) })));
  return (
    <div>
      <PageHeader
        eyebrow="OTS Catalogue"
        title="Catalogue Manager"
        description="What buyers see: datasets grouped by category, each with about five sample files stored on Ethara's own servers. Drafts are visible to staff only. Every change is recorded in the admin audit log."
      />
      <CatalogueManager datasets={rows} />
    </div>
  );
}
