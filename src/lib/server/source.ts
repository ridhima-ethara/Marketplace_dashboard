import Papa from "papaparse";
import {
  SOURCE_COLUMNS,
  normalizeHeader,
  isDropped,
  type SourceRecord,
} from "../shared/source-schema";

export type ValidationIssue = { level: "error" | "warning"; message: string; row?: number };

export type ValidationReport = {
  ok: boolean;
  recordCount: number;
  droppedCount: number;
  activeCount: number;
  uniqueIds: number;
  stageCounts: Record<string, number>;
  issues: ValidationIssue[];
  headers: string[];
};

export type ParsedSource = {
  records: SourceRecord[];
  raw: Record<string, string>[];
  report: ValidationReport;
};

/** Parse a grid (first row = header) into typed records and validate it. */
export function parseGrid(grid: string[][]): ParsedSource {
  const issues: ValidationIssue[] = [];
  const [headerRow, ...body] = grid;
  const headers = (headerRow ?? []).map((h) => h ?? "");
  const index = new Map(headers.map((h, i) => [normalizeHeader(h), i]));

  for (const col of SOURCE_COLUMNS) {
    if (!index.has(normalizeHeader(col.header))) {
      issues.push({ level: "error", message: `Missing column "${col.header}"` });
    }
  }
  const known = new Set(SOURCE_COLUMNS.map((c) => normalizeHeader(c.header)));
  for (const h of headers) {
    if (h.trim() && !known.has(normalizeHeader(h))) {
      issues.push({ level: "warning", message: `Unrecognised column "${h}" (kept in raw record only)` });
    }
  }

  const records: SourceRecord[] = [];
  const raw: Record<string, string>[] = [];
  body.forEach((cells, i) => {
    const sourceRow = i + 1; // 1-based data row (header excluded)
    if (cells.every((c) => !c || !c.trim())) return; // fully blank row
    const rawRow: Record<string, string> = {};
    headers.forEach((h, j) => {
      if (h.trim()) rawRow[h] = cells[j] ?? "";
    });
    const rec = { source_row: sourceRow } as SourceRecord;
    for (const col of SOURCE_COLUMNS) {
      const j = index.get(normalizeHeader(col.header));
      const value = j === undefined ? "" : (cells[j] ?? "");
      // Preserve the value exactly; only an empty cell becomes NULL
      // (= "not provided"), which the UI shows distinctly from zero.
      rec[col.field] = value.trim() === "" ? null : value;
    }
    records.push(rec);
    raw.push(rawRow);
  });

  const seen = new Map<string, number>();
  for (const r of records) {
    if (!r.id) issues.push({ level: "error", message: "Row has no Lead ID", row: r.source_row });
    else if (seen.has(r.id.trim())) {
      issues.push({
        level: "error",
        message: `Duplicate Lead ID ${r.id} (rows ${seen.get(r.id.trim())} and ${r.source_row})`,
        row: r.source_row,
      });
    } else seen.set(r.id.trim(), r.source_row);
    if (r.id && r.id !== r.id.trim()) {
      issues.push({ level: "warning", message: `Lead ID "${r.id}" has surrounding whitespace`, row: r.source_row });
    }
    if (!r.company) issues.push({ level: "error", message: `Lead ${r.id ?? "?"} has no company name`, row: r.source_row });
    if (!r.stage) issues.push({ level: "warning", message: `Lead ${r.id ?? "?"} has no stage`, row: r.source_row });
    if (r.samples && !["yes", "no"].includes(r.samples.trim().toLowerCase())) {
      issues.push({
        level: "warning",
        message: `Lead ${r.id} has Samples = "${r.samples}" (expected Yes or No)`,
        row: r.source_row,
      });
    }
  }

  const stageCounts: Record<string, number> = {};
  for (const r of records) {
    const k = r.stage ?? "(blank)";
    stageCounts[k] = (stageCounts[k] ?? 0) + 1;
  }
  const droppedCount = records.filter((r) => isDropped(r.stage)).length;

  const report: ValidationReport = {
    ok: !issues.some((i) => i.level === "error"),
    recordCount: records.length,
    droppedCount,
    activeCount: records.length - droppedCount,
    uniqueIds: seen.size,
    stageCounts,
    issues,
    headers,
  };
  return { records, raw, report };
}

export function parseCsv(text: string): ParsedSource {
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: false });
  const grid = parsed.data.filter((row, i) => !(i === parsed.data.length - 1 && row.length === 1 && row[0] === ""));
  const out = parseGrid(grid);
  for (const e of parsed.errors) {
    out.report.issues.push({ level: "error", message: `CSV parse error: ${e.message}`, row: e.row });
    out.report.ok = false;
  }
  return out;
}
