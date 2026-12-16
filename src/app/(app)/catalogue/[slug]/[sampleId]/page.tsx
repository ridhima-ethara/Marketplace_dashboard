import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { datasetWithSamples } from "@/lib/server/catalogue-view";
import { SampleView } from "@/components/catalogue/dataset-pages";
import { isStaffRole } from "@/lib/shared/permissions";

export async function generateMetadata({ params }: PageProps<"/catalogue/[slug]/[sampleId]">) {
  const { slug, sampleId } = await params;
  const user = await getCurrentUser();
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  const s = data?.samples.find((x) => x.id === sampleId);
  return { title: s && data ? `${s.title} · ${data.dataset.title}` : "Sample" };
}

export default async function SamplePage({ params }: PageProps<"/catalogue/[slug]/[sampleId]">) {
  const user = await getCurrentUser();
  const { slug, sampleId } = await params;
  const staff = user ? isStaffRole(user.role) : false;
  const data = await datasetWithSamples(slug, staff);
  const index = data ? data.samples.findIndex((s) => s.id === sampleId) : -1;
  if (!data || index < 0) notFound();
  return (
    <SampleView dataset={data.dataset} samples={data.samples} index={index} signedIn={Boolean(user)} />
  );
}
