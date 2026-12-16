// Bulk-loads curated catalogue datasets and their sample files from a manifest.
// Idempotent: datasets are matched by slug, samples by content hash, so a
// re-run only adds what's new. Everything is recorded in the admin audit log
// against an admin account.
//
// Usage: npm run catalogue:import -- <manifest.json> [--admin email] [--publish]
//
// Manifest: { "datasets": [ { slug, title, category, summary, description, modality,
//   formats[], volume, languages, regions, status, allow_download, lead_id,
//   internal_note, samples: [ { path, title, description } ] } ] }
// Datasets are imported as drafts unless the manifest says otherwise or
// --publish is given. Review every draft in the Catalogue Manager first.
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { pool } from "../src/lib/server/db";
import { ensureProtectedAdmins } from "../src/lib/server/admin";
import { addSample, createDataset, datasetInput, updateDataset } from "../src/lib/server/ots-catalogue";
import { mimeFor } from "../src/lib/shared/catalogue";

type ManifestSample = { path: string; title?: string; description?: string; file_name?: string };
type ManifestDataset = Record<string, unknown> & { slug: string; samples?: ManifestSample[] };

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i > 0 ? (process.argv[i + 1] ?? null) : null;
}

async function sha256(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer);
  return h.digest("hex");
}

async function main() {
  const file = process.argv.slice(2).find((a) => !a.startsWith("--") && a !== arg("--admin"));
  if (!file) throw new Error("Usage: npm run catalogue:import -- <manifest.json> [--admin email] [--publish]");
  const manifestPath = resolve(file);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { datasets?: ManifestDataset[] };
  if (!Array.isArray(manifest.datasets)) throw new Error("Manifest has no datasets array");
  const publish = process.argv.includes("--publish");

  await ensureProtectedAdmins();
  const adminEmail = arg("--admin");
  const { rows } = await pool().query<{ id: string; email: string }>(
    `SELECT id, email FROM users WHERE role = 'admin' AND status = 'active' ${adminEmail ? "AND email = $1" : ""} ORDER BY last_login_at DESC NULLS LAST LIMIT 1`,
    adminEmail ? [adminEmail.toLowerCase()] : [],
  );
  if (!rows[0]) throw new Error(adminEmail ? `${adminEmail} is not an active admin` : "No active admin account found");
  const actor = { userId: rows[0].id, email: rows[0].email, sessionId: null, ip: null };

  // Check every file before changing anything.
  const missing = manifest.datasets.flatMap((d) =>
    (d.samples ?? []).map((s) => (isAbsolute(s.path) ? s.path : resolve(dirname(manifestPath), s.path))).filter((p) => !existsSync(p)),
  );
  if (missing.length) throw new Error(`Missing sample files:\n  ${missing.join("\n  ")}`);

  for (const d of manifest.datasets) {
    const { samples = [], ...fields } = d;
    if (publish) fields.status = "published";
    // Validate up front so a bad entry fails with a clear message.
    datasetInput.parse({ ...fields, status: fields.status ?? "draft" });
    const existing = await pool().query<{ id: string }>(`SELECT id FROM datasets WHERE slug = $1`, [d.slug]);
    const ds = existing.rows[0] ? await updateDataset(actor, existing.rows[0].id, fields) : await createDataset(actor, { status: "draft", ...fields });
    let added = 0;
    let skipped = 0;
    for (const s of samples) {
      const p = isAbsolute(s.path) ? s.path : resolve(dirname(manifestPath), s.path);
      const hash = await sha256(p);
      const dup = await pool().query(`SELECT 1 FROM dataset_samples WHERE dataset_id = $1 AND sha256 = $2`, [ds.id, hash]);
      if (dup.rowCount) {
        skipped++;
        continue;
      }
      const name = s.file_name ?? basename(p);
      await addSample(actor, ds.id, {
        title: s.title ?? null,
        description: s.description ?? null,
        fileName: name,
        mimeType: mimeFor(name),
        body: createReadStream(p),
      });
      added++;
    }
    const size = samples.reduce((n, s) => n + statSync(isAbsolute(s.path) ? s.path : resolve(dirname(manifestPath), s.path)).size, 0);
    console.log(`${ds.status.padEnd(9)} ${ds.slug}: +${added} sample(s)${skipped ? `, ${skipped} already there` : ""} (${(size / 1048576).toFixed(1)} MB in manifest)`);
  }
}

main()
  .catch((e) => {
    console.error("Import failed:", (e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
