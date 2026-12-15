import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { requireLead, locate, scrubCrumbs } from "@/lib/server/samples";
import { scrubBrand } from "@/lib/shared/company-name";
import { getFileMeta, effective } from "@/lib/server/google/drive";
import { previewKind } from "@/lib/shared/file-types";

type Ctx = { params: Promise<{ id: string; fileId: string }> };

/** Live metadata for one mapped file (also confirms the user's own Drive access). */
export const GET = withUser<Ctx>({ permission: ["samples.preview", "qc.view_reports"] }, async (_req, user, ctx) => {
  const { id, fileId } = await ctx.params;
  await requireLead(user, id);
  const loc = await locate(id, fileId);
  const meta = await getFileMeta(user.id, fileId);
  const eff = effective(meta);
  return NextResponse.json({
    id: eff.id,
    name: scrubBrand(meta.name),
    mimeType: eff.mimeType,
    size: meta.size ? Number(meta.size) : null,
    modifiedTime: meta.modifiedTime ?? null,
    kind: previewKind(meta.name, eff.mimeType),
    mappingKind: loc.mapping.kind,
    crumbs: scrubCrumbs(loc.crumbs),
    canDownloadInDrive: meta.capabilities?.canDownload ?? true,
  });
});
