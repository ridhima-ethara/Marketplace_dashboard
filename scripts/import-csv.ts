// Imports the pipeline CSV (the initial source of truth) into Postgres.
// Usage: npm run db:import-csv -- [path/to/file.csv]
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pool } from "../src/lib/server/db";
import { parseCsv } from "../src/lib/server/source";
import { importSource, sha256, SourceValidationError } from "../src/lib/server/importer";

const DEFAULT = "data/source/Ethara Data Sourcing Pipeline Tracker - Pipeline.csv";

async function main() {
  const path = resolve(process.argv[2] ?? DEFAULT);
  const text = readFileSync(path, "utf8");
  const parsed = parseCsv(text);
  const r = parsed.report;
  console.log(`source: ${path}`);
  console.log(`records=${r.recordCount} uniqueIds=${r.uniqueIds} dropped=${r.droppedCount} active=${r.activeCount}`);
  console.log(`stages: ${JSON.stringify(r.stageCounts)}`);
  for (const i of r.issues) console.log(`  [${i.level}] ${i.message}`);
  const result = await importSource(parsed, {
    kind: "csv",
    ref: path.split("/").pop()!,
    contentHash: sha256(text),
    importedBy: "cli",
  });
  console.log(`imported #${result.importId}: ${result.recordCount} records (${result.activeCount} active, ${result.droppedCount} dropped)`);
  console.log(`drive mappings: +${result.mappingsCreated} / -${result.mappingsRemoved}`);
}

main()
  .catch((err) => {
    if (err instanceof SourceValidationError) console.error(err.message, JSON.stringify(err.report, null, 2));
    else console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
