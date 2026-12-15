import { withViewer } from "@/lib/server/api";
import { allMatchingLeads } from "@/lib/server/leads";
import { parseLeadQuery, FILTER_KEYS } from "@/lib/shared/lead-types";
import { SOURCE_COLUMNS } from "@/lib/shared/source-schema";
import { csvResponse, xlsxResponse, provenance, stamp, type Row } from "@/lib/server/export";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";

/** Active Pipeline export (CSV or Excel). Uses the same filters as the on-screen table. */
export const GET = withViewer(
  { permission: "export.pipeline", rate: { bucket: "export", limit: 30, windowSeconds: 300 } },
  async (req, user) => {
    const sp = new URL(req.url).searchParams;
    const format = sp.get("format") === "xlsx" ? "xlsx" : "csv";
    const q = parseLeadQuery(sp);
    const leads = await allMatchingLeads(user, q);
    const columns = SOURCE_COLUMNS.map((c) => c.header);
    const rows: Row[] = leads.map((l) => Object.fromEntries(SOURCE_COLUMNS.map((c) => [c.header, l[c.field] ?? ""])));

    const applied = Object.fromEntries(FILTER_KEYS.filter((k) => q.filters[k].length).map((k) => [k, q.filters[k]]));
    await recordAudit(user ? actorOf(user) : null, {
      action: "data.exported",
      result: "success",
      resourceType: "report",
      resourceId: "active_pipeline",
      resourceName: `Active pipeline (${format.toUpperCase()})`,
      metadata: { format, records: rows.length, query: q.q || null, filters: applied },
    });

    const name = `ethara-active-pipeline-${stamp()}.${format}`;
    if (format === "csv") return csvResponse(rows, name, columns);
    const filterText = [q.q ? `search "${q.q}"` : "", ...Object.entries(applied).map(([k, v]) => `${k}: ${v.join(", ")}`)]
      .filter(Boolean)
      .join("; ");
    return xlsxResponse(
      [
        { name: "Active pipeline", rows, columns, widths: [8, 34, 20, 18, 34, 22, 60, 18, 60, 60, 9, 12, 70, 70] },
        {
          name: "About this export",
          rows: await provenance(user, { "Records exported": String(rows.length), Filters: filterText || "None" }),
          widths: [22, 90],
        },
      ],
      name,
    );
  },
);
