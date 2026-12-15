import { notFound } from "next/navigation";
import { requireViewer, can, redirectToSignIn } from "@/lib/server/session";
import { getLead } from "@/lib/server/leads";
import { getMappings, hasSampleAccess } from "@/lib/server/samples";
import { sidebarCatalog } from "@/lib/server/catalog";
import { mappingSummaries } from "@/lib/server/drive-summary";
import { CompanyWorkspace, type WorkspaceItem } from "@/components/company/company-workspace";
import { CompanyBeacon } from "@/components/company/company-beacon";
import { isShowcaseStage } from "@/lib/shared/source-schema";
import { scrubBrand, scrubRecord } from "@/lib/shared/company-name";
import { referenceTitle } from "@/lib/shared/source-schema";

export async function generateMetadata({ params }: PageProps<"/companies/[id]">) {
  const { id } = await params;
  return { title: id };
}

export default async function CompanyPage({ params, searchParams }: PageProps<"/companies/[id]">) {
  const user = await requireViewer("dashboard.view");
  const { id } = await params;
  const sp = await searchParams;
  const lead = await getLead(user, id);
  if (!lead) notFound();

  const initialFile = typeof sp.file === "string" ? sp.file : null;
  const initialFolder = typeof sp.folder === "string" ? sp.folder : null;
  const requestedItem = typeof sp.item === "string" ? sp.item : null;

  const [mappings, sampleAccess, catalog, sizes] = await Promise.all([
    getMappings(id),
    user ? hasSampleAccess(user, lead.id) : Promise.resolve(false),
    sidebarCatalog(user),
    mappingSummaries(id),
  ]);

  // Items: every sample / QC-report reference from the sheet (samples first), in sheet order.
  const items: WorkspaceItem[] = mappings
    // QC-report files aren't shown on the dashboard; only seller samples.
    .filter((m) => isShowcaseStage(lead.stage) && m.kind === "sample" && m.status !== "not_a_link" && m.status !== "inaccessible")
    .map((m) => {
      const s = sizes.get(String(m.id));
      const isFolder = m.drive_mime === "application/vnd.google-apps.folder";
      return {
        id: String(m.id),
        kind: m.kind,
        label: scrubBrand(referenceTitle(m.label)),
        status: m.status,
        kindLabel: m.status !== "resolved" ? null : isFolder ? "Folder" : m.drive_mime?.includes("spreadsheet") ? "Sheet" : m.drive_mime?.includes("pdf") ? "PDF" : "File",
        files: s?.files ?? null,
        folders: s?.folders ?? null,
      };
    });

  // A deep link to a folder/file without ?item= opens the first linked sample.
  // ?item=first opens the first sample (used by "Samples link" in the tables).
  // No overview item: a company page always opens on a sample (the first by default).
  let selected =
    requestedItem === "first"
      ? (items[0]?.id ?? null)
      : requestedItem && items.some((i) => i.id === requestedItem)
        ? requestedItem
        : null;
  if (!selected && (initialFile || initialFolder)) selected = items.find((i) => i.status === "resolved")?.id ?? null;

  // Links straight to sample files need a session.
  if (!user && (initialFile || initialFolder)) {
    const qs = new URLSearchParams(Object.entries({ item: selected, folder: initialFolder, file: initialFile }).filter(([, v]) => v) as [string, string][]);
    await redirectToSignIn(`/companies/${lead.id}?${qs}`);
  }

  const flat = catalog.flatMap((g) => g.companies);
  const at = flat.findIndex((c) => c.id === lead.id);
  const neighbour = (i: number) => (i >= 0 && i < flat.length ? { id: flat[i].id, company: flat[i].company } : null);


  return (
    <>
      {user && <CompanyBeacon leadId={lead.id} />}
      <CompanyWorkspace
        lead={scrubRecord(lead)}
        items={items}
        selected={selected}
        signedIn={Boolean(user)}
        canPreview={Boolean(user && sampleAccess && can(user, "samples.preview"))}
        canQc={Boolean(user && sampleAccess && can(user, "qc.view_reports"))}
        initialFile={initialFile}
        initialFolder={initialFolder}
        prevCompany={at > 0 ? neighbour(at - 1) : null}
        nextCompany={at >= 0 ? neighbour(at + 1) : null}
      />
    </>
  );
}
