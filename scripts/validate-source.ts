// Validates the source CSV and compares it with what the database is serving.
// Exits non-zero on any mismatch — run before publishing a deployment.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pool } from "../src/lib/server/db";
import { parseCsv } from "../src/lib/server/source";
import { SOURCE_COLUMNS, isDropped } from "../src/lib/shared/source-schema";

async function main() {
  const path = resolve(process.argv[2] ?? "data/source/Ethara Data Sourcing Pipeline Tracker - Pipeline.csv");
  const { records, report } = parseCsv(readFileSync(path, "utf8"));
  const problems: string[] = report.issues.filter((i) => i.level === "error").map((i) => i.message);
  const db = (await pool().query(`SELECT * FROM leads`)).rows as Record<string, unknown>[];
  const active = (await pool().query(`SELECT id FROM active_leads`)).rows.map((r) => r.id as string);
  const byId = new Map(db.map((r) => [r.id as string, r]));

  for (const r of records) {
    const row = byId.get(r.id!);
    if (!row) {
      problems.push(`${r.id} missing from database`);
      continue;
    }
    for (const c of SOURCE_COLUMNS) {
      if ((row[c.field] ?? null) !== (r[c.field] ?? null)) problems.push(`${r.id}.${c.field} differs from source`);
    }
  }
  const expectedActive = records.filter((r) => !isDropped(r.stage)).map((r) => r.id!).sort();
  if (JSON.stringify(expectedActive) !== JSON.stringify([...active].sort())) {
    problems.push(`active set differs: source=${expectedActive.join(",")} db=${[...active].sort().join(",")}`);
  }
  if (active.some((id) => isDropped(byId.get(id)?.stage as string))) problems.push("a Dropped record is in active_leads");

  console.log(`source records=${report.recordCount} dropped=${report.droppedCount} active=${report.activeCount}`);
  console.log(`database records=${db.length} active=${active.length}`);
  if (problems.length) {
    console.error(`FAILED (${problems.length}):\n  ` + problems.join("\n  "));
    process.exitCode = 1;
  } else console.log("OK: every source field matches the database and only non-Dropped records are active");
}
main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
