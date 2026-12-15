export type Lead = {
  id: string;
  company: string;
  domain: string | null;
  stage: string | null;
  samples_link: string | null;
  sample_qc_report: string | null;
  next_step: string | null;
  seller_type: string | null;
  data_offered: string | null;
  total_volume: string | null;
  samples: string | null;
  qc_status: string | null;
  remarks: string | null;
  risks_notes: string | null;
  delivered_sample_volume: string | null;
  verified_volume: string | null;
  source_row: number;
  source_import_id: number;
  updated_at: string;
  /** "Name for dashboard" column from the sheet (null when the cell is empty). */
  dashboard_name: string | null;
};

export const FILTER_KEYS = ["domain", "stage", "seller", "samples", "qc"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export const FILTER_LABELS: Record<FilterKey, string> = {
  domain: "Domain",
  stage: "Stage",
  seller: "Seller type",
  samples: "Samples",
  qc: "QC status",
};

export const SORT_KEYS = ["company", "name", "domain", "stage", "volume", "qc", "id"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const PAGE_SIZES = [10, 25, 50, 100] as const;

export type LeadQuery = {
  q: string;
  filters: Record<FilterKey, string[]>;
  sort: SortKey;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
};

export type Bucket = { key: string; count: number };

export type LeadSummary = {
  total: number;
  uniqueDomains: number;
  samplesReceived: number;
  samplesPending: number;
  samplesUnknown: number;
  qcCompleted: number;
  qcPending: number;
  byDomain: Bucket[];
  byStage: Bucket[];
  bySeller: Bucket[];
  byQc: Bucket[];
  bySamples: Bucket[];
  volumes: { id: string; company: string; total_volume: string | null }[];
};

export type FacetOptions = Record<FilterKey, string[]>;

/** What the linked Google Drive samples hold for a company (from the Drive index). */
export type DriveSummary = {
  refs: number; // sample + QC-report references in the sheet
  linked: number; // of those, verified Drive links
  files: number; // indexed files under the linked folders
  folders: number;
  bytes: number;
  types: { label: string; count: number }[]; // most common file types
};

export type LeadListResponse = {
  rows: (Lead & { drive?: DriveSummary })[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  summary: LeadSummary;
  facets: FacetOptions;
};

/** Parses URLSearchParams into a normalised LeadQuery (shared by client & server). */
export function parseLeadQuery(sp: URLSearchParams): LeadQuery {
  const filters = {} as Record<FilterKey, string[]>;
  for (const k of FILTER_KEYS) filters[k] = sp.getAll(k).filter(Boolean).slice(0, 50);
  const sort = (SORT_KEYS as readonly string[]).includes(sp.get("sort") ?? "") ? (sp.get("sort") as SortKey) : "id";
  const dir = sp.get("dir") === "desc" ? "desc" : "asc";
  const size = Number(sp.get("pageSize"));
  const pageSize = (PAGE_SIZES as readonly number[]).includes(size) ? size : 10;
  const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
  return { q: (sp.get("q") ?? "").slice(0, 200), filters, sort, dir, page, pageSize };
}

export function leadQueryToParams(q: Partial<LeadQuery>): URLSearchParams {
  const sp = new URLSearchParams();
  if (q.q) sp.set("q", q.q);
  if (q.filters) for (const k of FILTER_KEYS) for (const v of q.filters[k] ?? []) sp.append(k, v);
  if (q.sort && q.sort !== "id") sp.set("sort", q.sort);
  if (q.dir && q.dir !== "asc") sp.set("dir", q.dir);
  if (q.page && q.page > 1) sp.set("page", String(q.page));
  if (q.pageSize && q.pageSize !== 10) sp.set("pageSize", String(q.pageSize));
  return sp;
}

export function hasActiveFilters(q: LeadQuery): boolean {
  return Boolean(q.q) || FILTER_KEYS.some((k) => q.filters[k].length > 0);
}
