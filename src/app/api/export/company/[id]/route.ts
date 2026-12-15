import { withViewer, HttpError } from "@/lib/server/api";
import { getLead } from "@/lib/server/leads";
import { getMappings } from "@/lib/server/samples";
import { SOURCE_COLUMNS } from "@/lib/shared/source-schema";
import { xlsxResponse, provenance, stamp, type Row } from "@/lib/server/export";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

type Ctx = { params: Promise<{ id: string }> };

/** Company Details Report (Excel): every source field verbatim, plus sample reference status. */
export const GET = withViewer<Ctx>(
  { permission: "export.pipeline", rate: { bucket: "export", limit: 30, windowSeconds: 300 } },
  async (_req, user, ctx) => {
    const { id } = await ctx.params;
    const lead = await getLead(user, id);
    if (!lead) throw new HttpError(404, "Company not found", "not_found");
    const mappings = await getMappings(id);

    const details: Row[] = [
      ...SOURCE_COLUMNS.map((c) => ({ Field: c.header, Value: lead[c.field] ?? "(not provided in source)" })),
      { Field: "Claimed volume", Value: lead.total_volume ?? "(not provided in source)" },
      { Field: "Delivered sample volume", Value: lead.delivered_sample_volume ?? "Not recorded separately in source" },
      { Field: "Verified volume", Value: lead.verified_volume ?? "Not recorded in source" },
      { Field: "Source row", Value: lead.source_row },
    ];
    const refs: Row[] = mappings.map((m) => ({
      Type: m.kind === "qc_report" ? "QC report" : "Sample",
      Reference: m.label,
      "Drive status": m.status,
      "Drive item": m.status === "resolved" ? (m.drive_name ?? "") : "",
      Note: m.note ?? "",
    }));
    await recordAudit(user ? actorOf(user) : null, {
      action: "data.exported",
      result: "success",
      leadId: id,
      resourceType: "report",
      resourceId: "company_details",
      resourceName: `Company details: ${lead.company}`,
      metadata: { format: "xlsx" },
    });
    return xlsxResponse(
      [
        { name: "Company details", rows: details, widths: [26, 120] },
        { name: "Sample references", rows: refs, columns: ["Type", "Reference", "Drive status", "Drive item", "Note"], widths: [12, 44, 14, 40, 60] },
        { name: "About this export", rows: await provenance(user), widths: [22, 90] },
      ],
      `ethara-company-${lead.id}-${stamp()}.xlsx`,
    );
  },
);
