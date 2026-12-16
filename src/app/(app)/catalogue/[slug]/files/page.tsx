import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { datasetWithSamples } from "@/lib/server/catalogue-view";
import { cleanFolder, listFolder, searchFiles } from "@/lib/server/catalogue-files";
import { FileBrowser } from "@/components/catalogue/file-browser";
import { isStaffRole } from "@/lib/shared/permissions";

const PER_PAGE = 100;

export async function generateMetadata({ params }: PageProps<"/catalogue/[slug]/files">) {
  const { slug } = await params;
  const user = await getCurrentUser();
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  return { title: data?.files ? `All files · ${data.dataset.title}` : "Not found" };
}

export default async function FilesPage({ params, searchParams }: PageProps<"/catalogue/[slug]/files">) {
  const user = await getCurrentUser();
  const { slug } = await params;
  const sp = await searchParams;
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  if (!data?.files) notFound();
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const folder = cleanFolder(one(sp.folder));
  const q = one(sp.q).trim().slice(0, 200);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(one(sp.page))) || 1));
  const [listing, results] = q ? [null, await searchFiles(data.dataset.id, q)] : [await listFolder(data.dataset.id, folder, page, PER_PAGE), null];
  return (
    <FileBrowser
      dataset={data.dataset}
      totals={data.files}
      folder={folder}
      q={q}
      page={page}
      perPage={PER_PAGE}
      listing={listing}
      results={results}
      signedIn={Boolean(user)}
    />
  );
}
