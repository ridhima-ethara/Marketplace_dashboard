import "server-only";
import { sourceInfo } from "./leads";
import { formatIST } from "../shared/format";

/** One-line provenance shown under page titles. */
export async function sourceNote(): Promise<string> {
  const s = await sourceInfo();
  if (!s) return "No source has been imported yet.";
  const kind = s.source_kind === "google_sheet" ? "Google Sheet" : "CSV";
  return `Source: ${kind} import #${s.id} · ${s.record_count} records, ${s.dropped_count} Dropped excluded · showing stage “Sample QC done” only · synced ${formatIST(s.imported_at, false)}`;
}
