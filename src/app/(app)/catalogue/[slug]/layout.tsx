import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { datasetWithSamples } from "@/lib/server/catalogue-view";
import { DatasetFrame } from "@/components/catalogue/dataset-frame";
import { isStaffRole } from "@/lib/shared/permissions";

export default async function DatasetLayout({ children, params }: LayoutProps<"/catalogue/[slug]">) {
  const user = await getCurrentUser();
  const { slug } = await params;
  const data = await datasetWithSamples(slug, user ? isStaffRole(user.role) : false);
  if (!data) notFound();
  return (
    <DatasetFrame dataset={data.dataset} samples={data.samples} files={data.files} signedIn={Boolean(user)}>
      {children}
    </DatasetFrame>
  );
}
