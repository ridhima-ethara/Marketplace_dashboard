// The column contract between the pipeline sheet and the database.
// Header text must match the source exactly (case/whitespace-insensitive).

export const SOURCE_COLUMNS = [
  { header: "ID", field: "id", required: true },
  { header: "Lead / company", field: "company", required: true },
  { header: "Domain", field: "domain", required: true },
  { header: "Stage", field: "stage", required: true },
  { header: "Samples link", field: "samples_link", required: true },
  { header: "Sample QC report", field: "sample_qc_report", required: true },
  { header: "Next step", field: "next_step", required: true },
  { header: "Seller type", field: "seller_type", required: true },
  { header: "Data offered", field: "data_offered", required: true },
  { header: "Total volume", field: "total_volume", required: true },
  { header: "Samples", field: "samples", required: true },
  { header: "QC status", field: "qc_status", required: true },
  { header: "Remarks", field: "remarks", required: true },
  { header: "Risks / notes", field: "risks_notes", required: true },
] as const;

export type LeadField = (typeof SOURCE_COLUMNS)[number]["field"];

export type SourceRecord = { [K in LeadField]: string | null } & { source_row: number };

export const DROPPED_STAGE = "dropped";
export const QC_DONE_STAGE = "sample qc done";

export function normalizeHeader(h: string): string {
  return h.replace(/\s+/g, " ").trim().toLowerCase();
}

export function isDropped(stage: string | null | undefined): boolean {
  return (stage ?? "").trim().toLowerCase() === DROPPED_STAGE;
}

export function isQcDone(stage: string | null | undefined): boolean {
  return (stage ?? "").trim().toLowerCase() === QC_DONE_STAGE;
}

/**
 * Splits a multi-line "Samples link" cell into individual references.
 * Only line breaks separate references; commas are part of folder names.
 */
export function splitReferences(cell: string | null): string[] {
  if (!cell) return [];
  return cell
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const PLAIN_URL = /https?:\/\/[^\s<>"')]+/;

/** A URL typed as plain text in a reference line ("CT - https://drive…"), used when the cell has no hyperlink. */
export function plainUrlIn(label: string): string | null {
  return label.match(PLAIN_URL)?.[0] ?? null;
}

/** Display title for a reference line: the text without any pasted URL ("CT - https://…" → "CT"). */
export function referenceTitle(label: string): string {
  // Cut the URLs, then trim separators with plain string checks (no backtracking-prone pattern).
  let t = label.replace(/https?:\/\/\S+/g, " ");
  const SEP = " \t\n\r-–—:|";
  let end = t.length;
  while (end > 0 && SEP.includes(t[end - 1])) end--;
  t = t.slice(0, end).trim();
  return t || label;
}

/** Phrases in the sheet that describe the absence of a resource. */
const NON_REFERENCE = /^(none yet|not proceeding|data na|n\/a|na|-|—)\b/i;

export function isNonReference(label: string): boolean {
  return NON_REFERENCE.test(label.trim());
}

/** Only leads at this stage have their sample links showcased on the dashboard. */
export const SHOWCASE_STAGE = "Sample QC done";
export function isShowcaseStage(stage: string | null | undefined): boolean {
  return (stage ?? "").trim().toLowerCase() === SHOWCASE_STAGE.toLowerCase();
}
