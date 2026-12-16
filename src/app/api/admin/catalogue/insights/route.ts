import { withUser } from "@/lib/server/api";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { recentActivity } from "@/lib/server/buyer-insights";
import { actionLabel } from "@/lib/shared/audit-actions";

function csvCell(v: unknown): string {
  const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Buyer activity as CSV (one row per event), for sharing or deeper analysis. */
export const GET = withUser({ permission: "catalog.insights" }, async (req, user) => {
  const days = Math.min(3650, Math.max(1, Number(new URL(req.url).searchParams.get("days")) || 90));
  const rows = await recentActivity(50_000, { days });
  const header = ["Time (UTC)", "Buyer email", "Organisation", "Action", "Dataset", "Item", "Detail"];
  const lines = [header.map(csvCell).join(",")].concat(
    rows.map((r) => [r.occurred_at, r.email, r.organisation, actionLabel(r.action), r.dataset, r.resource_name, r.detail].map(csvCell).join(",")),
  );
  await recordAudit(actorOf(user), { action: "data.exported", result: "success", resourceType: "export", resourceId: "buyer_activity", metadata: { days, rows: rows.length } });
  return new Response(lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="ethara-buyer-activity-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
});
