import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { tx } from "./db";
import type { ParsedSource } from "./source";
import { SOURCE_COLUMNS, splitReferences, isNonReference, plainUrlIn } from "../shared/source-schema";

export type ReferenceLink = { label: string; url: string };
/** Hyperlinks found in the source sheet, keyed by `${leadId}|${kind}`. */
export type LinkMap = Map<string, ReferenceLink[]>;

export type ImportResult = {
  importId: number;
  recordCount: number;
  activeCount: number;
  droppedCount: number;
  mappingsCreated: number;
  mappingsRemoved: number;
};

export class SourceValidationError extends Error {
  constructor(
    message: string,
    public report: unknown,
  ) {
    super(message);
  }
}

export function sha256(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Imports a validated source into Postgres in a single transaction.
 * Values are written verbatim. Nothing is deleted from `leads`; rows that
 * disappear from the source are flagged `present_in_source = false`.
 * Record counts are re-checked inside the transaction before commit.
 */
export async function importSource(
  parsed: ParsedSource,
  meta: { kind: "csv" | "google_sheet"; ref: string; contentHash: string; importedBy: string; links?: LinkMap },
): Promise<ImportResult> {
  const { records, raw, report } = parsed;
  if (!report.ok) {
    throw new SourceValidationError("Source failed validation; nothing was imported", report);
  }

  return tx(async (c) => {
    const imp = await c.query<{ id: string }>(
      `INSERT INTO source_imports (source_kind, source_ref, source_sha256, record_count, dropped_count, active_count, validation, imported_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [meta.kind, meta.ref, meta.contentHash, report.recordCount, report.droppedCount, report.activeCount, report, meta.importedBy],
    );
    const importId = Number(imp.rows[0].id);

    const fields = SOURCE_COLUMNS.map((c) => c.field);
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const cols = [...fields, "source_row", "source_import_id", "raw_record", "present_in_source"];
      const values = [...fields.map((f) => r[f]), r.source_row, importId, raw[i], true];
      const placeholders = values.map((_, j) => `$${j + 1}`).join(",");
      const updates = cols.filter((col) => col !== "id").map((col) => `${col} = EXCLUDED.${col}`);
      await c.query(
        `INSERT INTO leads (${cols.join(",")}) VALUES (${placeholders})
         ON CONFLICT (id) DO UPDATE SET ${updates.join(", ")}, updated_at = now()`,
        values,
      );
    }
    const ids = records.map((r) => r.id);
    await c.query(`UPDATE leads SET present_in_source = false, updated_at = now() WHERE NOT (id = ANY($1::text[])) AND present_in_source`, [ids]);

    // Count validation against the source before commit.
    const counts = await c.query<{ total: string; active: string }>(
      `SELECT (SELECT count(*) FROM leads WHERE source_import_id = $1) AS total,
              (SELECT count(*) FROM active_leads WHERE source_import_id = $1) AS active`,
      [importId],
    );
    const total = Number(counts.rows[0].total);
    const active = Number(counts.rows[0].active);
    if (total !== report.recordCount || active !== report.activeCount) {
      throw new SourceValidationError(
        `Post-import count mismatch: source has ${report.recordCount} records (${report.activeCount} active) but database has ${total} (${active} active)`,
        report,
      );
    }

    const { created, removed } = await syncMappings(c, records, meta.links);
    return {
      importId,
      recordCount: total,
      activeCount: active,
      droppedCount: total - active,
      mappingsCreated: created,
      mappingsRemoved: removed,
    };
  });
}

async function syncMappings(c: PoolClient, records: ParsedSource["records"], links?: LinkMap) {
  let created = 0;
  let removed = 0;
  for (const r of records) {
    const wanted: { kind: "sample" | "qc_report"; label: string; position: number }[] = [];
    splitReferences(r.samples_link).forEach((label, i) => wanted.push({ kind: "sample", label, position: i }));
    if (r.sample_qc_report?.trim()) wanted.push({ kind: "qc_report", label: r.sample_qc_report.trim(), position: 0 });

    for (const w of wanted) {
      const link = links?.get(`${r.id}|${w.kind}`)?.find((l) => l.label === w.label);
      const status = isNonReference(w.label) ? "not_a_link" : "unresolved";
      const res = await c.query(
        `INSERT INTO drive_mappings (lead_id, kind, label, position, status, source_url)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (lead_id, kind, label) DO UPDATE SET
           position = EXCLUDED.position,
           source_url = COALESCE(EXCLUDED.source_url, drive_mappings.source_url)
         RETURNING (xmax = 0) AS inserted`,
        [r.id, w.kind, w.label, w.position, status, link?.url ?? plainUrlIn(w.label)],
      );
      if (res.rows[0]?.inserted) created++;
    }
    const del = await c.query(
      `DELETE FROM drive_mappings WHERE lead_id = $1
         AND NOT ((kind, label) IN (SELECT * FROM unnest($2::text[], $3::text[])))`,
      [r.id, wanted.map((w) => w.kind), wanted.map((w) => w.label)],
    );
    removed += del.rowCount ?? 0;
  }
  return { created, removed };
}
