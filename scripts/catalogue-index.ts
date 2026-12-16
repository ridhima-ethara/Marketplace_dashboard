// Indexes every file of a dataset so buyers can browse the full set, not only
// the showcase samples. Files stay where they are; only names, folders, sizes
// and types are stored. Re-running refreshes the index and keeps file links
// stable (files are matched by path or Drive ID). Indexing is the approval
// step: only index folders that are cleared to show (de-identified, no
// credentials, names safe to display).
//
// Usage:
//   npm run catalogue:index -- <dataset-slug> --dir <folder on this server>
//   npm run catalogue:index -- <dataset-slug> --drive <Drive folder ID or link> [--path <sub/folder>]
//   npm run catalogue:index -- <dataset-slug> --s3 <Drive folder name, as uploaded by catalogue:s3>
// --s3 lists S3_BUCKET under S3_PREFIX/<folder>/ (scripts/catalogue-s3-publish.sh puts
// the Drive folder there); files keep the same paths, so their IDs and links carry over.
// Drive folders are read with the service account (GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
// share the folder with its email as Viewer), or else CATALOGUE_DRIVE_ACCOUNT
// (an admin who has granted read-only Drive access by signing in). Add --admin <email> to choose who the
// change is recorded against. Add --exclude <subfolder> (repeatable) to leave
// a subfolder out, e.g. one that is not cleared yet.
import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pool } from "../src/lib/server/db";
import { recordAdminAudit } from "../src/lib/server/audit";
import { extractDriveId, listChildren } from "../src/lib/server/google/drive";
import { SERVICE_ACCOUNT, serviceAccountConfigured } from "../src/lib/server/google/service-account";
import { mimeFor } from "../src/lib/shared/catalogue";
import { env } from "../src/lib/server/env";
import { s3Configured, s3List } from "../src/lib/server/s3";

type Entry = { folder: string; name: string; size: number; mime: string; ref: string; modified: string | null };

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i > 0 ? (process.argv[i + 1] ?? null) : null;
}

/** Every value of a repeatable flag, e.g. --exclude a --exclude b. */
function args(name: string): string[] {
  return process.argv.flatMap((a, i) => (a === name && process.argv[i + 1] ? [process.argv[i + 1]] : []));
}

/** Subfolders (relative to the root) that must never be indexed. */
const excluded = args("--exclude").map((e) => e.replace(/^\/+|\/+$/g, ""));
const isExcluded = (rel: string) => excluded.some((e) => rel === e || rel.startsWith(`${e}/`));

/** Skipped everywhere: OS clutter, hidden files and Drive for desktop's
 *  placeholders for Google Docs/Sheets/Slides, which have no file to show. */
const hidden = (name: string) =>
  name.startsWith(".") || name === "Thumbs.db" || name === "desktop.ini" || /\.(gdoc|gsheet|gslides|gform|gdraw|gmap|gsite|gjam|glink)$/i.test(name);

function walkLocal(root: string): Entry[] {
  const out: Entry[] = [];
  const visit = (dir: string) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (hidden(d.name)) continue;
      const p = join(dir, d.name);
      if (isExcluded(relative(root, p).split(sep).join("/"))) continue;
      if (d.isDirectory()) visit(p);
      else if (d.isFile()) {
        const st = statSync(p);
        const rel = relative(root, p).split(sep).join("/");
        const folder = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
        out.push({ folder, name: d.name, size: st.size, mime: mimeFor(d.name), ref: rel, modified: st.mtime.toISOString() });
      }
    }
  };
  visit(root);
  return out;
}

/** Every object under <prefix>/, with the same filters as a folder walk. */
async function walkS3(prefix: string): Promise<Entry[]> {
  const out: Entry[] = [];
  for await (const o of s3List(`${prefix}/`)) {
    const rel = o.key.slice(prefix.length + 1);
    const parts = rel.split("/");
    if (parts.some(hidden) || isExcluded(rel)) continue;
    const name = parts.at(-1)!;
    const folder = parts.slice(0, -1).join("/");
    // S3 only knows when a file was uploaded, not when it was last changed: an
    // existing row keeps its date (see the upsert), a new one has none.
    out.push({ folder, name, size: o.size, mime: mimeFor(name), ref: rel, modified: null });
  }
  return out;
}

const FOLDER = "application/vnd.google-apps.folder";

async function walkDrive(userId: string, rootId: string): Promise<{ files: Entry[]; skipped: string[] }> {
  const files: Entry[] = [];
  const skipped: string[] = [];
  const visit = async (id: string, folder: string) => {
    for (const f of await listChildren(userId, id, 100_000)) {
      if (hidden(f.name)) continue;
      const path = folder ? `${folder}/${f.name}` : f.name;
      if (isExcluded(path)) continue;
      if (f.mimeType === FOLDER) await visit(f.id, path);
      // Shortcuts and Google Docs/Sheets have no file of their own to show.
      else if (f.shortcutDetails || f.mimeType.startsWith("application/vnd.google-apps.")) skipped.push(path);
      else
        files.push({
          folder,
          name: f.name,
          size: Number(f.size ?? 0),
          mime: f.mimeType && f.mimeType !== "application/octet-stream" ? f.mimeType : mimeFor(f.name),
          ref: f.id,
          modified: f.modifiedTime ?? null,
        });
    }
  };
  await visit(rootId, "");
  return { files, skipped };
}

async function main() {
  const slug = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
  const dir = arg("--dir");
  const drive = arg("--drive");
  const s3Folder = arg("--s3");
  if (!slug || [dir, drive, s3Folder].filter(Boolean).length !== 1) {
    throw new Error(
      "Usage: npm run catalogue:index -- <dataset-slug> (--dir <folder> | --drive <folder ID or link> | --s3 <folder>) [--exclude <subfolder>]... [--admin email]",
    );
  }
  const db = pool();
  const ds = (await db.query<{ id: string; title: string }>(`SELECT id, title FROM datasets WHERE slug = $1`, [slug])).rows[0];
  if (!ds) throw new Error(`No dataset with slug ${slug}`);
  const adminEmail = arg("--admin");
  const admin = (
    await db.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE role = 'admin' AND status = 'active' ${adminEmail ? "AND email = $1" : ""} ORDER BY last_login_at DESC NULLS LAST LIMIT 1`,
      adminEmail ? [adminEmail.toLowerCase()] : [],
    )
  ).rows[0];
  if (!admin) throw new Error(adminEmail ? `${adminEmail} is not an active admin` : "No active admin account found");

  let kind: "local" | "drive" | "s3";
  let ref: string;
  let files: Entry[];
  let skipped: string[] = [];
  if (s3Folder) {
    if (!s3Configured()) throw new Error("Set S3_BUCKET and S3_REGION (and AWS credentials) to index from S3");
    kind = "s3";
    const folder = s3Folder.replace(/^\/+|\/+$/g, "");
    if (!folder || folder.split("/").some((p) => p === "." || p === "..")) throw new Error(`Bad folder name: ${s3Folder}`);
    ref = `${env.s3Prefix}/${folder}`;
    files = await walkS3(ref);
    if (!files.length) throw new Error(`Nothing in s3://${env.s3Bucket}/${ref}/ (upload it first with npm run catalogue:s3)`);
  } else if (dir) {
    kind = "local";
    ref = resolve(dir);
    if (!statSync(ref).isDirectory()) throw new Error(`${ref} is not a folder`);
    files = walkLocal(ref);
  } else {
    kind = "drive";
    ref = extractDriveId(drive!) ?? drive!;
    let reader = SERVICE_ACCOUNT;
    if (!serviceAccountConfigured()) {
      const email = process.env.CATALOGUE_DRIVE_ACCOUNT?.trim().toLowerCase();
      if (!email) throw new Error("Set GOOGLE_SERVICE_ACCOUNT_KEY_FILE (or CATALOGUE_DRIVE_ACCOUNT) to read Drive folders");
      const u = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email])).rows[0];
      if (!u) throw new Error(`${email} hasn't signed in yet`);
      reader = u.id;
    }
    // --path "CAD/Interior Design CAD" picks a subfolder of the --drive folder by name.
    for (const part of (arg("--path") ?? "").split("/").filter(Boolean)) {
      const next = (await listChildren(reader, ref, 100_000)).find((f) => f.mimeType === FOLDER && f.name === part);
      if (!next) throw new Error(`No folder "${part}" in Drive folder ${ref}`);
      ref = next.id;
    }
    ({ files, skipped } = await walkDrive(reader, ref));
  }

  const client = await db.connect();
  let removed = 0;
  let added = 0;
  let changed = 0;
  try {
    await client.query("BEGIN");
    // Upsert by ref so a file keeps its ID (and its links) across re-indexes.
    // Unchanged rows are left alone, so a re-run only reports real changes.
    const up = await client.query<{ inserted: boolean }>(
      `INSERT INTO dataset_files (dataset_id, folder, name, size_bytes, mime_type, ref, modified_at)
       SELECT $1, * FROM unnest($2::text[], $3::text[], $4::bigint[], $5::text[], $6::text[], $7::timestamptz[])
       ON CONFLICT (dataset_id, ref) DO UPDATE SET folder = EXCLUDED.folder, name = EXCLUDED.name,
         size_bytes = EXCLUDED.size_bytes, mime_type = EXCLUDED.mime_type,
         modified_at = coalesce(EXCLUDED.modified_at, dataset_files.modified_at)
       WHERE (dataset_files.folder, dataset_files.name, dataset_files.size_bytes, dataset_files.mime_type, dataset_files.modified_at)
         IS DISTINCT FROM (EXCLUDED.folder, EXCLUDED.name, EXCLUDED.size_bytes, EXCLUDED.mime_type,
                           coalesce(EXCLUDED.modified_at, dataset_files.modified_at))
       RETURNING (xmax = 0) AS inserted`,
      [
        ds.id,
        files.map((f) => f.folder),
        files.map((f) => f.name),
        files.map((f) => f.size),
        files.map((f) => f.mime),
        files.map((f) => f.ref),
        files.map((f) => f.modified),
      ],
    );
    added = up.rows.filter((r) => r.inserted).length;
    changed = up.rows.length - added;
    removed = (await client.query(`DELETE FROM dataset_files WHERE dataset_id = $1 AND NOT (ref = ANY($2::text[]))`, [ds.id, files.map((f) => f.ref)])).rowCount ?? 0;
    const total = files.reduce((a, f) => a + f.size, 0);
    await client.query(
      `INSERT INTO dataset_sources (dataset_id, kind, ref, file_count, total_bytes, indexed_at, indexed_by) VALUES ($1,$2,$3,$4,$5,now(),$6)
       ON CONFLICT (dataset_id) DO UPDATE SET kind = EXCLUDED.kind, ref = EXCLUDED.ref, file_count = EXCLUDED.file_count,
         total_bytes = EXCLUDED.total_bytes, indexed_at = now(), indexed_by = EXCLUDED.indexed_by`,
      [ds.id, kind, ref, files.length, total, admin.email],
    );
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  // Sync re-runs this: only a run that changed something is recorded.
  if (added || changed || removed) {
    await recordAdminAudit(
      { userId: admin.id, email: admin.email },
      {
        action: "catalogue.files_indexed",
        targetType: "dataset",
        targetId: ds.id,
        metadata: { slug, kind, ref, files: files.length, added, changed, removed, skipped: skipped.length, excluded },
      },
    );
  }
  const gb = files.reduce((a, f) => a + f.size, 0) / 1024 ** 3;
  console.log(
    `${slug}: ${files.length} files (${gb.toFixed(2)} GB) from ${kind} ${ref}; ${added} added, ${changed} changed, ${removed} removed; ${skipped.length} skipped`,
  );
  for (const s of skipped.slice(0, 20)) console.log(`  skipped (Google Doc or shortcut): ${s}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
