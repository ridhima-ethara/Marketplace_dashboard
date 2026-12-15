import { NextResponse } from "next/server";
import { withUser } from "@/lib/server/api";
import { requireLead, getMappings, indexStats } from "@/lib/server/samples";
import { queryOne } from "@/lib/server/db";
import { scrubBrand } from "@/lib/shared/company-name";
import { referenceTitle } from "@/lib/shared/source-schema";

type Ctx = { params: Promise<{ id: string }> };

/** Sample & QC-report references for a company, with their Drive resolution status. */
export const GET = withUser<Ctx>({ permission: ["samples.preview", "qc.view_reports"] }, async (_req, user, ctx) => {
  const { id } = await ctx.params;
  await requireLead(user, id);
  const mappings = await getMappings(id);
  const visible = mappings.filter((m) =>
    m.kind === "qc_report" ? user.permissions.has("qc.view_reports") : user.permissions.has("samples.preview"),
  );
  const google = await queryOne<{ scopes: string }>(`SELECT scopes FROM oauth_tokens WHERE user_id = $1`, [user.id]);
  return NextResponse.json({
    mappings: visible.map((m) => ({
      id: m.id,
      kind: m.kind,
      label: scrubBrand(referenceTitle(m.label)),
      status: m.status,
      driveId: m.status === "resolved" ? m.drive_id : null,
      driveMime: m.status === "resolved" ? m.drive_mime : null,
      driveName: m.status === "resolved" ? scrubBrand(m.drive_name) : null,
      note: scrubBrand(m.note),
    })),
    index: await indexStats(id),
    driveConnected: Boolean(google?.scopes.includes("drive.readonly")),
    canDownload: user.permissions.has("samples.download"),
  });
});
