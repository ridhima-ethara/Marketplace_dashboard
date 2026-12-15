// Applies SQL migrations in db/migrations in filename order, once each.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pool } from "../src/lib/server/db";

async function main() {
  const dir = join(process.cwd(), "db", "migrations");
  const client = await pool().connect();
  try {
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
    );
    const applied = new Set(
      (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
    );
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (applied.has(file)) continue;
      const sql = readFileSync(join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        console.log(`applied ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    console.log("migrations up to date");
  } finally {
    client.release();
    await pool().end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
