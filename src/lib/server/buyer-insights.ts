import "server-only";
import { query, queryOne } from "./db";
import { orgFor, organisationLabels } from "./buyer-access";

/**
 * Buyer interest, computed from the append-only audit trail and the
 * enquiries table. Every number here counts Buyer accounts only, so staff
 * previewing the catalogue never inflate it, and every screen uses the same
 * rules: a tile equals the sum of its column. Signed-out visitors can't be
 * attributed and are not counted. Samples are view-only, so there are no
 * downloads to count.
 */

export const CATALOGUE_ACTIONS = [
  "catalogue.viewed",
  "catalogue.searched",
  "catalogue.coding_opened",
  "dataset.viewed",
  "catalogue_sample.viewed",
  "catalogue_sample.downloaded",
  "dataset.enquiry",
] as const;

const DATASET_OF = `CASE WHEN a.resource_type = 'dataset' THEN a.resource_id ELSE a.metadata->>'datasetId' END`;

export type InsightTotals = {
  buyers: number;
  activeBuyers: number;
  signIns: number;
  datasetViews: number;
  sampleViews: number;
  enquiries: number;
  pendingRequests: number;
};

export type BuyerRow = {
  user_id: string;
  email: string;
  organisation: string;
  status: string;
  created_at: string;
  last_login_at: string | null;
  last_seen: string | null;
  sign_ins: number;
  datasets_viewed: number;
  sample_views: number;
  enquiries: number;
  top_datasets: string[];
};

export type DatasetInterestRow = {
  id: string;
  slug: string;
  title: string;
  category: string;
  status: string;
  buyers: number;
  views: number;
  sample_views: number;
  enquiries: number;
  last_activity: string | null;
};

export type ActivityRow = {
  occurred_at: string;
  email: string;
  organisation: string;
  action: string;
  resource_name: string | null;
  dataset: string | null;
  detail: string | null;
};

export type EnquiryRow = {
  id: number;
  created_at: string;
  email: string;
  organisation: string;
  dataset_title: string | null;
  dataset_slug: string | null;
  interest: string;
  message: string | null;
  status: string;
  handled_by: string | null;
};

export async function insightTotals(days: number): Promise<InsightTotals> {
  const row = await queryOne<Record<keyof InsightTotals, number>>(
    `WITH ev AS (
       SELECT a.* FROM audit_events a JOIN users u ON u.id = a.user_id
        WHERE u.role = 'buyer' AND a.result = 'success' AND a.occurred_at > now() - make_interval(days => $1))
     SELECT
       (SELECT count(*) FROM users WHERE role = 'buyer')::int AS "buyers",
       (SELECT count(DISTINCT user_id) FROM ev)::int AS "activeBuyers",
       (SELECT count(*) FROM ev WHERE action = 'auth.signed_in')::int AS "signIns",
       (SELECT count(*) FROM ev WHERE action = 'dataset.viewed')::int AS "datasetViews",
       (SELECT count(*) FROM ev WHERE action = 'catalogue_sample.viewed')::int AS "sampleViews",
       (SELECT count(*) FROM ev WHERE action = 'dataset.enquiry')::int AS "enquiries",
       (SELECT count(*) FROM buyer_access_requests WHERE status = 'pending')::int AS "pendingRequests"`,
    [days],
  );
  return row as InsightTotals;
}

export async function buyerRows(days: number): Promise<BuyerRow[]> {
  const labels = await organisationLabels();
  const rows = await query<Omit<BuyerRow, "organisation">>(
    `WITH ev AS (
       SELECT a.user_id, a.action, a.occurred_at, ${DATASET_OF} AS dataset_id
         FROM audit_events a JOIN users u ON u.id = a.user_id
        WHERE u.role = 'buyer' AND a.result = 'success' AND a.occurred_at > now() - make_interval(days => $1)),
     top AS (
       SELECT user_id, array_agg(title ORDER BY n DESC, title) AS top_datasets FROM (
         SELECT ev.user_id, d.title, count(*) n, row_number() OVER (PARTITION BY ev.user_id ORDER BY count(*) DESC, d.title) rn
           FROM ev JOIN datasets d ON d.id::text = ev.dataset_id GROUP BY ev.user_id, d.title) t
        WHERE rn <= 3 GROUP BY user_id)
     SELECT u.id AS user_id, u.email, u.status, u.created_at, u.last_login_at,
            max(ev.occurred_at) AS last_seen,
            count(*) FILTER (WHERE ev.action = 'auth.signed_in')::int AS sign_ins,
            count(DISTINCT ev.dataset_id) FILTER (WHERE ev.action IN ('dataset.viewed', 'catalogue_sample.viewed'))::int AS datasets_viewed,
            count(*) FILTER (WHERE ev.action = 'catalogue_sample.viewed')::int AS sample_views,
            count(*) FILTER (WHERE ev.action = 'dataset.enquiry')::int AS enquiries,
            coalesce(top.top_datasets, '{}') AS top_datasets
       FROM users u LEFT JOIN ev ON ev.user_id = u.id LEFT JOIN top ON top.user_id = u.id
      WHERE u.role = 'buyer'
      GROUP BY u.id, top.top_datasets
      ORDER BY max(ev.occurred_at) DESC NULLS LAST, u.created_at DESC`,
    [days],
  );
  return rows.map((r) => ({ ...r, organisation: orgFor(r.email, labels) }));
}

export async function datasetInterest(days: number): Promise<DatasetInterestRow[]> {
  return query<DatasetInterestRow>(
    `WITH ev AS (
       SELECT a.user_id, a.action, a.occurred_at, ${DATASET_OF} AS dataset_id
         FROM audit_events a JOIN users u ON u.id = a.user_id
        WHERE u.role = 'buyer' AND a.result = 'success' AND a.occurred_at > now() - make_interval(days => $1))
     SELECT d.id, d.slug, d.title, d.category, d.status,
            count(DISTINCT ev.user_id)::int AS buyers,
            count(*) FILTER (WHERE ev.action = 'dataset.viewed')::int AS views,
            count(*) FILTER (WHERE ev.action = 'catalogue_sample.viewed')::int AS sample_views,
            count(*) FILTER (WHERE ev.action = 'dataset.enquiry')::int AS enquiries,
            max(ev.occurred_at) AS last_activity
       FROM datasets d LEFT JOIN ev ON ev.dataset_id = d.id::text
      GROUP BY d.id
      ORDER BY count(DISTINCT ev.user_id) DESC, count(ev.*) DESC, d.title`,
    [days],
  );
}

export async function recentActivity(limit: number, opts: { days?: number; userId?: string } = {}): Promise<ActivityRow[]> {
  const labels = await organisationLabels();
  const rows = await query<Omit<ActivityRow, "organisation">>(
    `SELECT a.occurred_at, a.user_email AS email, a.action, a.resource_name,
            d.title AS dataset,
            CASE a.action WHEN 'catalogue.searched' THEN a.metadata->>'query'
                          WHEN 'dataset.enquiry' THEN a.metadata->>'interest'
                          WHEN 'auth.signed_in' THEN a.metadata->>'idp' END AS detail
       FROM audit_events a JOIN users u ON u.id = a.user_id
       LEFT JOIN datasets d ON d.id::text = ${DATASET_OF}
      WHERE u.role = 'buyer' AND a.result = 'success'
        AND (a.action = ANY($1::text[]) OR a.action = 'auth.signed_in')
        AND a.occurred_at > now() - make_interval(days => $2)
        AND ($3::uuid IS NULL OR a.user_id = $3::uuid)
      ORDER BY a.occurred_at DESC LIMIT $4`,
    [[...CATALOGUE_ACTIONS], opts.days ?? 3650, opts.userId ?? null, limit],
  );
  return rows.map((r) => ({ ...r, organisation: orgFor(r.email, labels) }));
}

export async function listEnquiries(limit = 200): Promise<EnquiryRow[]> {
  const labels = await organisationLabels();
  const rows = await query<Omit<EnquiryRow, "organisation">>(
    `SELECT e.id, e.created_at, e.email, d.title AS dataset_title, d.slug AS dataset_slug, e.interest, e.message, e.status, e.handled_by
       FROM enquiries e JOIN users u ON u.id = e.user_id AND u.role = 'buyer'
       LEFT JOIN datasets d ON d.id = e.dataset_id
      ORDER BY (e.status = 'new') DESC, e.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({ ...r, organisation: orgFor(r.email, labels) }));
}
