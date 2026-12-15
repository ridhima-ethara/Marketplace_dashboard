import { Suspense } from "react";
import { requireViewer, viewerCan } from "@/lib/server/session";
import { sourceNote } from "@/lib/server/source-note";
import { PipelineClient } from "@/components/pipeline/pipeline-client";

export const metadata = { title: "Data Sourcing Pipeline" };

export default async function PipelinePage() {
  const user = await requireViewer("dashboard.view");
  return (
    <Suspense>
      <PipelineClient canExport={viewerCan(user, "export.pipeline")} sourceNote={await sourceNote()} />
    </Suspense>
  );
}
