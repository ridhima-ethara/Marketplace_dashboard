import "server-only";
import { query } from "./db";
import type { DriveSummary } from "../shared/lead-types";

const MIME_LABEL: [RegExp, string][] = [
  [/^image\/(dicom)|dicom/i, "DICOM"],
  [/^image\//, "Images"],
  [/^audio\//, "Audio"],
  [/^video\//, "Video"],
  [/pdf/, "PDF"],
  [/spreadsheet|excel|csv/, "Sheets"],
  [/wordprocessing|msword|document/, "Docs"],
  [/presentation|powerpoint/, "Slides"],
  [/zip|compressed|tar|rar|7z/, "Archives"],
  [/json|xml|text\//, "Text / data"],
];

function typeLabel(mime: string, name: string): string {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  if (["dcm", "dicom"].includes(ext)) return "DICOM";
  if (["step", "stp", "stl", "obj", "gltf", "glb", "dwg", "dxf", "skp", "3ds", "max", "iges", "igs"].includes(ext)) return "CAD / 3D";
  for (const [re, label] of MIME_LABEL) if (re.test(mime)) return label;
  return ext ? ext.toUpperCase() : "Other";
}

/**
 * Per-company summary of the linked Drive samples: how many sheet references
 * are linked, and what the indexed folders contain. Only indexed metadata is
 * used (names, types, sizes); no file content and no Google token.
 */
export async function driveSummaries(leadIds: string[]): Promise<Map<string, DriveSummary>> {
  const out = new Map<string, DriveSummary>();
  if (!leadIds.length) return out;
  const [refs, items] = await Promise.all([
    query<{ lead_id: string; refs: number; linked: number }>(
      `SELECT lead_id, count(*) FILTER (WHERE status NOT IN ('not_a_link', 'inaccessible'))::int AS refs,
              count(*) FILTER (WHERE status = 'resolved')::int AS linked
         FROM drive_mappings WHERE kind = 'sample' AND lead_id = ANY($1::text[]) GROUP BY lead_id`,
      [leadIds],
    ),
    query<{ lead_id: string; name: string; mime_type: string; is_folder: boolean; size_bytes: string | null }>(
      `SELECT i.lead_id, i.name, i.mime_type, i.is_folder, i.size_bytes
         FROM drive_items i JOIN drive_mappings m ON m.id = i.mapping_id AND m.status = 'resolved' AND m.kind = 'sample'
        WHERE i.lead_id = ANY($1::text[])`,
      [leadIds],
    ),
  ]);
  for (const r of refs) out.set(r.lead_id, { refs: r.refs, linked: r.linked, files: 0, folders: 0, bytes: 0, types: [] });
  const typeCounts = new Map<string, Map<string, number>>();
  for (const it of items) {
    const s = out.get(it.lead_id);
    if (!s) continue;
    if (it.is_folder) {
      s.folders++;
      continue;
    }
    s.files++;
    s.bytes += Number(it.size_bytes ?? 0);
    const tc = typeCounts.get(it.lead_id) ?? new Map<string, number>();
    const label = typeLabel(it.mime_type, it.name);
    tc.set(label, (tc.get(label) ?? 0) + 1);
    typeCounts.set(it.lead_id, tc);
  }
  for (const [id, tc] of typeCounts) {
    out.get(id)!.types = [...tc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([label, count]) => ({ label, count }));
  }
  return out;
}

/** Same, per sheet reference (mapping), for the company workspace item list. */
export async function mappingSummaries(leadId: string): Promise<Map<string, { files: number; folders: number }>> {
  const rows = await query<{ mapping_id: string; files: number; folders: number }>(
    `SELECT mapping_id, count(*) FILTER (WHERE NOT is_folder)::int AS files, count(*) FILTER (WHERE is_folder)::int AS folders
       FROM drive_items WHERE lead_id = $1 GROUP BY mapping_id`,
    [leadId],
  );
  return new Map(rows.map((r) => [String(r.mapping_id), { files: r.files, folders: r.folders }]));
}
