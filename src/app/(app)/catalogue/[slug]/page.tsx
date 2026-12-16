import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { datasetWithSamples } from "@/lib/server/catalogue-view";
import { DatasetOverview } from "@/components/catalogue/dataset-pages";
import { isStaffRole } from "@/lib/shared/permissions";

export async function generateMetadata({ params }: PageProps<"/catalogue/[slug]">) {
  const { slug } = await params;
  const user = await getCurrentUser();
  // Drafts are staff only, so their titles never reach anyone else's tab either.
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  return { title: data?.dataset.title ?? "Dataset" };
}

export default async function DatasetPage({ params }: PageProps<"/catalogue/[slug]">) {
  const user = await getCurrentUser();
  const { slug } = await params;
  const staff = user ? isStaffRole(user.role) : false;
  const data = await datasetWithSamples(slug, staff);
  if (!data) notFound();
  return <DatasetOverview dataset={data.dataset} samples={data.samples} files={data.files} signedIn={Boolean(user)} />;
}
