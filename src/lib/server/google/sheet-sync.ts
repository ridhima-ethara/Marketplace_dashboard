import "server-only";
import { getGoogleAccessToken } from "./oauth";
import { getFileMeta, extractDriveId, DriveError, effective } from "./drive";
import { parseGrid } from "../source";
import { importSource, sha256, type LinkMap, type ImportResult } from "../importer";
import { query } from "../db";
import { normalizeHeader } from "../../shared/source-schema";

type Run = { startIndex?: number; format?: { link?: { uri?: string } } };
type ChipRun = { startIndex?: number; chip?: { richLinkProperties?: { uri?: string } } };
type CellData = { formattedValue?: string; hyperlink?: string; textFormatRuns?: Run[]; chipRuns?: ChipRun[] };

async function sheetsGet(userId: string, url: string) {
  const token = await getGoogleAccessToken(userId);
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" });
  if (res.status === 403 || res.status === 404)
    throw new Error("Your Google account cannot read the source sheet. Ask the sheet owner to share it with you.");
  if (!res.ok) throw new Error(`Google Sheets returned ${res.status}`);
  return res.json();
}

/** Assigns hyperlinks to each line of a multi-line cell. */
export function linksPerLine(cell: CellData): { label: string; url: string }[] {
  const text = cell.formattedValue ?? "";
  const lines: { label: string; start: number; end: number }[] = [];
  let offset = 0;
  for (const raw of text.split("\n")) {
    const label = raw.trim();
    if (label) lines.push({ label, start: offset, end: offset + raw.length });
    offset += raw.length + 1;
  }
  const runs: { start: number; uri?: string }[] = [
    ...(cell.textFormatRuns ?? []).map((r) => ({ start: r.startIndex ?? 0, uri: r.format?.link?.uri })),
    ...(cell.chipRuns ?? []).map((r) => ({ start: r.startIndex ?? 0, uri: r.chip?.richLinkProperties?.uri })),
  ].sort((a, b) => a.start - b.start);

  const out: { label: string; url: string }[] = [];
  for (const line of lines) {
    let found: string | undefined;
    for (let i = 0; i < runs.length; i++) {
      const start = runs[i].start;
      const end = i + 1 < runs.length ? runs[i + 1].start : Number.MAX_SAFE_INTEGER;
      if (runs[i].uri && start < line.end && end > line.start) {
        found = runs[i].uri;
        break;
      }
    }
    if (!found && cell.hyperlink && lines.length === 1) found = cell.hyperlink;
    if (found) out.push({ label: line.label, url: found });
  }
  return out;
}

export async function syncFromSheet(
  userId: string,
  actorEmail: string,
  spreadsheetId: string,
  gid: number,
): Promise<{ result: ImportResult; resolution: { resolved: number; inaccessible: number; noLink: number } }> {
  const meta = await sheetsGet(
    userId,
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
  );
  const tab = (meta.sheets as { properties: { sheetId: number; title: string } }[]).find((s) => s.properties.sheetId === gid);
  if (!tab) throw new Error(`Sheet tab with gid ${gid} not found`);

  const fields =
    "sheets.data.rowData.values(formattedValue,hyperlink,textFormatRuns(startIndex,format.link.uri),chipRuns(startIndex,chip.richLinkProperties.uri))";
  const data = await sheetsGet(
    userId,
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?includeGridData=true&ranges=${encodeURIComponent(
      `'${tab.properties.title.replace(/'/g, "''")}'`,
    )}&fields=${encodeURIComponent(fields)}`,
  );
  const rows: { values?: CellData[] }[] = data.sheets?.[0]?.data?.[0]?.rowData ?? [];
  const grid = rows.map((r) => (r.values ?? []).map((c) => c.formattedValue ?? ""));
  const parsed = parseGrid(grid);

  const header = grid[0] ?? [];
  const col = (name: string) => header.findIndex((h) => normalizeHeader(h) === normalizeHeader(name));
  const idCol = col("ID");
  const sampleCol = col("Samples link");
  const qcCol = col("Sample QC report");
  const links: LinkMap = new Map();
  rows.slice(1).forEach((r) => {
    const cells = r.values ?? [];
    const id = cells[idCol]?.formattedValue;
    if (!id) return;
    if (sampleCol >= 0 && cells[sampleCol]) links.set(`${id}|sample`, linksPerLine(cells[sampleCol]));
    if (qcCol >= 0 && cells[qcCol]) links.set(`${id}|qc_report`, linksPerLine(cells[qcCol]));
  });

  const result = await importSource(parsed, {
    kind: "google_sheet",
    ref: `${spreadsheetId}#gid=${gid}`,
    contentHash: sha256(JSON.stringify(grid)),
    importedBy: actorEmail,
    links,
  });

  // Resolve sheet hyperlinks to real Drive resources. Manual mappings are kept.
  const pending = await query<{ id: string; source_url: string | null }>(
    `SELECT m.id, m.source_url FROM drive_mappings m JOIN active_leads l ON l.id = m.lead_id
      WHERE m.status <> 'not_a_link' AND coalesce(m.resolution_source, '') <> 'manual'`,
  );
  const resolution = { resolved: 0, inaccessible: 0, noLink: 0 };
  for (const m of pending) {
    const driveId = m.source_url ? extractDriveId(m.source_url) : null;
    if (!driveId) {
      resolution.noLink++;
      await query(
        `UPDATE drive_mappings SET status = 'unresolved', note = $2 WHERE id = $1`,
        [m.id, m.source_url ? "Sheet link is not a Google Drive resource" : "No hyperlink on this reference in the source sheet"],
      );
      continue;
    }
    try {
      const f = await getFileMeta(userId, driveId);
      const eff = effective(f);
      await query(
        `UPDATE drive_mappings SET drive_id = $2, drive_mime = $3, drive_name = $4, status = 'resolved',
           resolution_source = 'sheet_hyperlink', note = NULL, resolved_by = $5, resolved_at = now() WHERE id = $1`,
        [m.id, eff.id, eff.mimeType, f.name, actorEmail],
      );
      resolution.resolved++;
    } catch (err) {
      resolution.inaccessible++;
      await query(
        `UPDATE drive_mappings SET drive_id = $2, status = 'inaccessible', resolution_source = 'sheet_hyperlink', note = $3 WHERE id = $1`,
        [m.id, driveId, err instanceof DriveError ? err.message : "Could not verify the Drive resource"],
      );
    }
  }
  return { result, resolution };
}
