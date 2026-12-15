import "server-only";
import { query, queryOne } from "./db";
import { driveSummaries } from "./drive-summary";
// Keep SHOWCASE_SQL in step with isShowcaseStage() in shared/source-schema.ts.
import type { CurrentUser } from "./session";

/** The signed-in user, or null for a visitor on the public dashboard. */
export type Viewer = CurrentUser | null;
import {
  FILTER_KEYS,
  type FacetOptions,
  type FilterKey,
  type Lead,
  type LeadListResponse,
  type LeadQuery,
  type LeadSummary,
  type Bucket,
} from "../shared/lead-types";

// Every read of lead data goes through `active_leads`, the database view that
// excludes Stage = Dropped (and rows removed from the source). There is no
// code path in the app that selects from the `leads` table for display.

const FILTER_COLUMN: Record<FilterKey, string> = {
  domain: "domain",
  stage: "stage",
  seller: "seller_type",
  samples: "samples",
  qc: "qc_status",
};

const SEARCH_COLUMNS = ["id", "company", "domain", "stage", "seller_type", "data_offered", "total_volume", "qc_status", "(raw_record->>'Name for dashboard')", "(raw_record->>'Modality')"];

// The sheet's "Name for dashboard" column was renamed "Modality"; read either. No commas: SORT_SQL entries are split on them.
const DASHBOARD_NAME_SQL =
  "(CASE WHEN btrim(raw_record->>'Name for dashboard') <> '' THEN raw_record->>'Name for dashboard' ELSE raw_record->>'Modality' END)";

const SORT_SQL: Record<LeadQuery["sort"], string> = {
  id: "id",
  company: "lower(company)",
  // No commas here: the sort clause is split on "," to apply ASC/DESC per part.
  name: `CASE WHEN btrim(${DASHBOARD_NAME_SQL}) <> '' THEN lower(${DASHBOARD_NAME_SQL}) END`,
  domain: "lower(domain)",
  stage: "stage_sort_key(stage), lower(stage)",
  volume: "volume_sort_key(total_volume)",
  qc: "qc_sort_key(qc_status), lower(qc_status)",
};

const LEAD_COLUMNS = `id, company, domain, stage, samples_link, sample_qc_report, next_step, seller_type, data_offered,
  total_volume, samples, qc_status, remarks, risks_notes, delivered_sample_volume, verified_volume, source_row,
  source_import_id, updated_at,
  nullif(btrim(${DASHBOARD_NAME_SQL}), '') AS dashboard_name`;

class Sql {
  params: unknown[] = [];
  add(v: unknown) {
    this.params.push(v);
    return `$${this.params.length}`;
  }
}

/**
 * Company scoping. Visitors who aren't signed in see the public dashboard
 * (every active lead, with no sample access). Signed-in users with
 * leads.view_all see everything, and other signed-in users see only the
 * companies assigned to them, exactly as before.
 */
function scopeClause(sql: Sql, user: Viewer): string {
  // The dashboard only showcases leads at stage "Sample QC done" (on top of
  // the database's Dropped exclusion). Applies to listing, KPIs, facets,
  // search, exports and company pages alike.
  const showcase = SHOWCASE_SQL;
  if (!user || user.permissions.has("leads.view_all")) return showcase;
  return `${showcase} AND id IN (SELECT lead_id FROM user_company_access WHERE user_id = ${sql.add(user.id)})`;
}

/** SQL form of isShowcaseStage(). */
export const SHOWCASE_SQL = "lower(btrim(coalesce(stage, ''))) = 'sample qc done'";

function whereClause(sql: Sql, user: Viewer, q: Pick<LeadQuery, "q" | "filters">): string {
  const parts = [scopeClause(sql, user)];
  if (q.q.trim()) {
    const p = sql.add(`%${q.q.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    parts.push(`(${SEARCH_COLUMNS.map((c) => `coalesce(${c}, '') ILIKE ${p}`).join(" OR ")})`);
  }
  for (const k of FILTER_KEYS) {
    const vals = q.filters[k];
    if (!vals?.length) continue;
    // "(blank)" lets users filter for missing values explicitly.
    const hasBlank = vals.includes("(blank)");
    const concrete = vals.filter((v) => v !== "(blank)");
    const col = FILTER_COLUMN[k];
    const ors: string[] = [];
    if (concrete.length) ors.push(`${col} = ANY(${sql.add(concrete)}::text[])`);
    if (hasBlank) ors.push(`${col} IS NULL`);
    parts.push(`(${ors.join(" OR ")})`);
  }
  return parts.join(" AND ");
}

export async function listLeads(user: Viewer, q: LeadQuery): Promise<LeadListResponse> {
  const sql = new Sql();
  const where = whereClause(sql, user, q);
  const countRow = await queryOne<{ n: string }>(`SELECT count(*) AS n FROM active_leads WHERE ${where}`, sql.params);
  const total = Number(countRow?.n ?? 0);
  const pageCount = Math.max(1, Math.ceil(total / q.pageSize));
  const page = Math.min(q.page, pageCount);
  const dir = q.dir === "desc" ? "DESC" : "ASC";
  const order = SORT_SQL[q.sort]
    .split(",")
    .map((s) => `${s.trim()} ${dir} NULLS LAST`)
    .join(", ");
  const limit = sql.add(q.pageSize);
  const offset = sql.add((page - 1) * q.pageSize);
  // `id` as the final tiebreaker gives a total order, so pages never overlap or skip.
  const rows = await query<Lead>(
    `SELECT ${LEAD_COLUMNS} FROM active_leads WHERE ${where} ORDER BY ${order}, id ASC LIMIT ${limit} OFFSET ${offset}`,
    sql.params,
  );
  const [summary, facets, drive] = await Promise.all([
    summarize(user, q),
    facetOptions(user),
    driveSummaries(rows.map((r) => r.id)),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, drive: drive.get(r.id) })),
    total,
    page,
    pageSize: q.pageSize,
    pageCount,
    summary,
    facets,
  };
}

/** All active leads matching the query (no pagination) — used by exports. */
export async function allMatchingLeads(user: Viewer, q: Pick<LeadQuery, "q" | "filters" | "sort" | "dir">) {
  const sql = new Sql();
  const where = whereClause(sql, user, q);
  const dir = q.dir === "desc" ? "DESC" : "ASC";
  const order = SORT_SQL[q.sort]
    .split(",")
    .map((s) => `${s.trim()} ${dir} NULLS LAST`)
    .join(", ");
  return query<Lead>(`SELECT ${LEAD_COLUMNS} FROM active_leads WHERE ${where} ORDER BY ${order}, id ASC`, sql.params);
}

async function buckets(where: string, params: unknown[], col: string): Promise<Bucket[]> {
  const rows = await query<{ key: string | null; n: string }>(
    `SELECT ${col} AS key, count(*) AS n FROM active_leads WHERE ${where} GROUP BY ${col} ORDER BY count(*) DESC, ${col}`,
    params,
  );
  return rows.map((r) => ({ key: r.key ?? "(blank)", count: Number(r.n) }));
}

export async function summarize(user: Viewer, q: Pick<LeadQuery, "q" | "filters">): Promise<LeadSummary> {
  const sql = new Sql();
  const where = whereClause(sql, user, q);
  const p = sql.params;
  const agg = await queryOne<Record<string, string>>(
    `SELECT count(*) AS total,
            count(DISTINCT domain) AS unique_domains,
            count(*) FILTER (WHERE lower(btrim(samples)) = 'yes') AS samples_yes,
            count(*) FILTER (WHERE lower(btrim(samples)) = 'no') AS samples_no,
            count(*) FILTER (WHERE samples IS NULL OR lower(btrim(samples)) NOT IN ('yes','no')) AS samples_unknown,
            count(*) FILTER (WHERE lower(btrim(stage)) = 'sample qc done') AS qc_done
       FROM active_leads WHERE ${where}`,
    p,
  );
  const [byDomain, byStage, bySeller, byQc, bySamples, volumes] = await Promise.all([
    buckets(where, p, "domain"),
    buckets(where, p, "stage"),
    buckets(where, p, "seller_type"),
    buckets(where, p, "qc_status"),
    buckets(where, p, "samples"),
    query<{ id: string; company: string; total_volume: string | null }>(
      `SELECT id, company, total_volume FROM active_leads WHERE ${where} ORDER BY id`,
      p,
    ),
  ]);
  byStage.sort((a, b) => stageOrder(a.key) - stageOrder(b.key));
  const total = Number(agg?.total ?? 0);
  const qcDone = Number(agg?.qc_done ?? 0);
  return {
    total,
    uniqueDomains: Number(agg?.unique_domains ?? 0),
    samplesReceived: Number(agg?.samples_yes ?? 0),
    samplesPending: Number(agg?.samples_no ?? 0),
    samplesUnknown: Number(agg?.samples_unknown ?? 0),
    qcCompleted: qcDone,
    qcPending: total - qcDone,
    byDomain,
    byStage,
    bySeller,
    byQc,
    bySamples,
    volumes,
  };
}

const STAGE_ORDER = ["lead", "contacted", "nda signed", "catalogue received", "manifest received", "sample received", "sample qc done", "negotiation", "contracted"];
export function stageOrder(s: string) {
  const i = STAGE_ORDER.indexOf(s.trim().toLowerCase());
  return i === -1 ? 99 : i;
}

export async function facetOptions(user: Viewer): Promise<FacetOptions> {
  const sql = new Sql();
  const where = scopeClause(sql, user);
  const out = {} as FacetOptions;
  await Promise.all(
    FILTER_KEYS.map(async (k) => {
      const col = FILTER_COLUMN[k];
      const rows = await query<{ v: string | null }>(
        `SELECT DISTINCT ${col} AS v FROM active_leads WHERE ${where} ORDER BY 1`,
        sql.params,
      );
      out[k] = rows.map((r) => r.v ?? "(blank)");
    }),
  );
  out.stage.sort((a, b) => stageOrder(a) - stageOrder(b));
  return out;
}

/** Returns an active lead the user may see, or null (Dropped/out-of-scope look identical: not found). */
export async function getLead(user: Viewer, id: string): Promise<Lead | null> {
  const sql = new Sql();
  const idParam = sql.add(id);
  return queryOne<Lead>(
    `SELECT ${LEAD_COLUMNS} FROM active_leads WHERE id = ${idParam} AND ${scopeClause(sql, user)}`,
    sql.params,
  );
}

export async function sourceInfo() {
  return queryOne<{
    id: string;
    source_kind: string;
    source_ref: string;
    source_sha256: string;
    record_count: number;
    dropped_count: number;
    active_count: number;
    imported_by: string;
    imported_at: Date;
    validation: unknown;
  }>(`SELECT * FROM source_imports ORDER BY id DESC LIMIT 1`);
}
