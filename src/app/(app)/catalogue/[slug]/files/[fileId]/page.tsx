import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { datasetWithSamples } from "@/lib/server/catalogue-view";
import { folderNeighbours, getDatasetFile } from "@/lib/server/catalogue-files";
import { FileView } from "@/components/catalogue/dataset-pages";
import { isStaffRole } from "@/lib/shared/permissions";

async function load(slug: string, fileId: string) {
  const user = await getCurrentUser();
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  const file = data?.files ? await getDatasetFile(data.dataset.id, fileId) : null;
  return { user, data, file };
}

export async function generateMetadata({ params }: PageProps<"/catalogue/[slug]/files/[fileId]">) {
  const { slug, fileId } = await params;
  const { data, file } = await load(slug, fileId);
  return { title: file && data ? `${file.name} · ${data.dataset.title}` : "File" };
}

export default async function FilePage({ params }: PageProps<"/catalogue/[slug]/files/[fileId]">) {
  const { slug, fileId } = await params;
  const { user, data, file } = await load(slug, fileId);
  if (!data || !file) notFound();
  return <FileView dataset={data.dataset} file={file} nav={await folderNeighbours(file)} signedIn={Boolean(user)} />;
}
