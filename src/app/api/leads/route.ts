import { NextResponse } from "next/server";
import { withViewer } from "@/lib/server/api";
import { listLeads } from "@/lib/server/leads";
import { parseLeadQuery, FILTER_KEYS } from "@/lib/shared/lead-types";
import { recordAudit } from "@/lib/server/audit";
import { actorOf } from "@/lib/server/session";
import { scrubRecord } from "@/lib/shared/company-name";

/**
 * Active pipeline listing: search, filters, sort, server-side pagination,
 * plus KPI summary and chart buckets computed over the same filtered set.
 */
export const GET = withViewer({ permission: "dashboard.view", rate: { bucket: "leads", limit: 240, windowSeconds: 60 } }, async (req, user) => {
  const sp = new URL(req.url).searchParams;
  const q = parseLeadQuery(sp);
  const raw = await listLeads(user, q);
  // Display copy: the broker's brand never reaches the dashboard (exports keep the source text).
  const out = {
    ...raw,
    rows: raw.rows.map((r) => scrubRecord(r)),
    summary: { ...raw.summary, volumes: raw.summary.volumes.map((v) => scrubRecord(v)) },
  };

  // Search and filter activity is attributed to signed-in users only.
  if (!user) return NextResponse.json(out);
  const view = sp.get("view") ?? "pipeline";
  const actor = actorOf(user);
  if (q.q.trim()) {
    await recordAudit(actor, {
      action: "search.performed",
      result: "success",
      resourceType: "pipeline",
      metadata: { query: q.q.trim(), results: out.total, view },
      dedupeSeconds: 15,
    });
  }
  const applied = Object.fromEntries(FILTER_KEYS.filter((k) => q.filters[k].length).map((k) => [k, q.filters[k]]));
  if (Object.keys(applied).length) {
    await recordAudit(actor, {
      action: "filters.applied",
      result: "success",
      resourceType: "pipeline",
      resourceId: JSON.stringify(applied),
      metadata: { filters: applied, results: out.total, view },
      dedupeSeconds: 15,
    });
  }
  return NextResponse.json(out);
});
