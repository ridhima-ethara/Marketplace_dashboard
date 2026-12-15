import { displayCompany } from "@/lib/shared/company-name";
import "server-only";
import { query } from "./db";
import { allMatchingLeads, type Viewer } from "./leads";
import { parseLeadQuery } from "../shared/lead-types";
import { isShowcaseStage } from "../shared/source-schema";

export type CatalogCompany = { id: string; company: string; domain: string | null; stage: string | null; items: number };
export type CatalogGroup = { domain: string; companies: CatalogCompany[] };

/**
 * Sidebar navigation: active companies the viewer may see, grouped by domain,
 * with the number of sample / QC-report references each has in the sheet.
 * Uses the same scoped, Dropped-excluding query as the dashboard.
 */
export async function sidebarCatalog(viewer: Viewer): Promise<CatalogGroup[]> {
  // Sample showcase: only companies whose stage is "Sample QC done".
  const leads = (await allMatchingLeads(viewer, { ...parseLeadQuery(new URLSearchParams()), sort: "company", dir: "asc" })).filter((l) =>
    isShowcaseStage(l.stage),
  );
  if (!leads.length) return [];
  const counts = await query<{ lead_id: string; n: number }>(
    `SELECT lead_id, count(*)::int AS n FROM drive_mappings
      WHERE lead_id = ANY($1::text[]) AND kind = 'sample' AND status NOT IN ('not_a_link', 'inaccessible') GROUP BY lead_id`,
    [leads.map((l) => l.id)],
  );
  const n = new Map(counts.map((c) => [c.lead_id, c.n]));
  const groups = new Map<string, CatalogCompany[]>();
  for (const l of leads) {
    const key = l.domain ?? "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ id: l.id, company: l.dashboard_name ?? displayCompany(l.company), domain: l.domain, stage: l.stage, items: n.get(l.id) ?? 0 });
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([domain, companies]) => ({ domain, companies }));
}
