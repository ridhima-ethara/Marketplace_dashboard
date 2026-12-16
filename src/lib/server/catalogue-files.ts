import "server-only";
import { resolve, sep } from "node:path";
import { z } from "zod";
import { query, queryOne } from "./db";
import { HttpError } from "./http-error";
import { rangeFromPath, type RangeResult } from "./sample-storage";
import { pathSource, type ByteSource } from "./catalogue-previews";
import { fetchMedia } from "./google/drive";
import { datasetFileKey, s3ByteSource, s3Range } from "./s3";
import { SERVICE_ACCOUNT, serviceAccountConfigured } from "./google/service-account";
import type { DatasetFile, FolderEntry } from "../shared/catalogue";

/**
 * A dataset's full file set: an index (dataset_files) of a folder in the S3
 * bucket, a Google Drive folder or a folder on this server, built by
 * scripts/catalogue-index.ts. The files are read where they are. Drive files are read with the
 * Google account named in CATALOGUE_DRIVE_ACCOUNT (an Ethara admin who has
 * granted read-only Drive access), so buyers never need Drive access.
 */

export type SourceKind = "local" | "drive" | "s3";
export type DatasetSource = { kind: SourceKind; ref: string; file_count: number; total_bytes: number; indexed_at: string };

export type ServableFile = DatasetFile & {
  ref: string;
  dataset_slug: string;
  dataset_title: string;
  dataset_status: string;
  source_kind: SourceKind;
  source_ref: string;
};

const FILE_COLUMNS = `f.id, f.dataset_id, f.folder, f.name, f.size_bytes::float8 AS size_bytes, f.mime_type, f.modified_at`;

/** Folder paths are '/'-joined names; '' is the top. */
export function cleanFolder(v: string | null | undefined): string {
  return (v ?? "")
    .split("/")
    // Not trimmed: Drive folder names can end in a space ("WD ").
    .filter((s) => s.trim() && s !== "." && s !== "..")
    .join("/")
    .slice(0, 1000);
}

export async function datasetSource(datasetId: string): Promise<DatasetSource | null> {
  return queryOne<DatasetSource>(
    `SELECT kind, ref, file_count, total_bytes::float8 AS total_bytes, indexed_at FROM dataset_sources WHERE dataset_id = $1`,
    [datasetId],
  );
}

/** One folder: its subfolders (with totals) and one page of its files. */
export async function listFolder(datasetId: string, folder: string, page: number, perPage = 100) {
  const prefix = folder ? `${folder}/` : "";
  const [folders, files, count] = await Promise.all([
    query<FolderEntry>(
      `SELECT split_part(substr(folder, $3::int + 1), '/', 1) AS name, count(*)::int AS files, sum(size_bytes)::float8 AS bytes
         FROM dataset_files
        WHERE dataset_id = $1 AND left(folder, $3::int) = $2 AND length(folder) > $3::int
        GROUP BY 1 ORDER BY 1`,
      // Postgres counts characters, JS .length counts UTF-16 units (emoji differ).
      [datasetId, prefix, [...prefix].length],
    ),
    query<DatasetFile>(
      `SELECT ${FILE_COLUMNS} FROM dataset_files f WHERE f.dataset_id = $1 AND f.folder = $2 ORDER BY f.name, f.id LIMIT $3 OFFSET $4`,
      [datasetId, folder, perPage, (page - 1) * perPage],
    ),
    queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM dataset_files WHERE dataset_id = $1 AND folder = $2`, [datasetId, folder]),
  ]);
  return { folders: folders.map((f) => ({ ...f, path: prefix + f.name })), files, total: count?.n ?? 0 };
}

/** Files whose name or folder contains every word of the query. */
export async function searchFiles(datasetId: string, q: string, limit = 200): Promise<DatasetFile[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const like = words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  return query<DatasetFile>(
    `SELECT ${FILE_COLUMNS} FROM dataset_files f
      WHERE f.dataset_id = $1 AND (SELECT bool_and(lower(f.folder || '/' || f.name) LIKE w) FROM unnest($2::text[]) w)
      ORDER BY f.folder, f.name LIMIT $3`,
    [datasetId, like, limit],
  );
}

export async function getServableFile(fileId: string): Promise<ServableFile | null> {
  if (!z.uuid().safeParse(fileId).success) return null;
  return queryOne<ServableFile>(
    `SELECT ${FILE_COLUMNS}, f.ref, d.slug AS dataset_slug, d.title AS dataset_title, d.status AS dataset_status,
            s.kind AS source_kind, s.ref AS source_ref
       FROM dataset_files f JOIN datasets d ON d.id = f.dataset_id JOIN dataset_sources s ON s.dataset_id = f.dataset_id
      WHERE f.id = $1`,
    [fileId],
  );
}

/** One file of a dataset, for its page (nothing about where it is kept). */
export async function getDatasetFile(datasetId: string, fileId: string): Promise<DatasetFile | null> {
  if (!z.uuid().safeParse(fileId).success) return null;
  return queryOne<DatasetFile>(`SELECT ${FILE_COLUMNS} FROM dataset_files f WHERE f.dataset_id = $1 AND f.id = $2`, [datasetId, fileId]);
}

/** The file's place in its folder, and the files either side of it. */
export async function folderNeighbours(file: DatasetFile) {
  const row = await queryOne<{ position: number; total: number; prev: string | null; next: string | null }>(
    `WITH o AS (
       SELECT id, row_number() OVER (ORDER BY name, id)::int AS position, count(*) OVER ()::int AS total,
              lag(id) OVER (ORDER BY name, id) AS prev, lead(id) OVER (ORDER BY name, id) AS next
         FROM dataset_files WHERE dataset_id = $1 AND folder = $2)
     SELECT position, total, prev, next FROM o WHERE id = $3`,
    [file.dataset_id, file.folder, file.id],
  );
  return row ?? { position: 1, total: 1, prev: null, next: null };
}

// ---- Reading bytes -------------------------------------------------------------

/** Absolute path of a file in a server folder, refusing anything outside it. */
function localPath(root: string, ref: string): string {
  const base = resolve(root);
  const p = resolve(base, ref);
  if (!p.startsWith(base + sep)) throw new HttpError(404, "File not found", "not_found");
  return p;
}

/** Who reads Drive: the service account when one is configured, else an admin's own Drive grant. */
async function driveAccount(): Promise<string> {
  if (serviceAccountConfigured()) return SERVICE_ACCOUNT;
  const email = process.env.CATALOGUE_DRIVE_ACCOUNT?.trim().toLowerCase();
  if (!email) throw new HttpError(503, "Drive files aren't connected on this server (set GOOGLE_SERVICE_ACCOUNT_KEY_FILE).", "drive_not_configured");
  const u = await queryOne<{ id: string }>(`SELECT id FROM users WHERE email = $1 AND status = 'active'`, [email]);
  if (!u) throw new HttpError(503, "The catalogue's Drive account hasn't signed in yet.", "drive_not_configured");
  return u.id;
}

export type FileBody = { status: 200 | 206 | 416; size: number; start: number; end: number; body: RangeResult["body"] };

/** A file's bytes for an HTTP response, honouring a single `bytes=` Range. */
export async function openFileRange(f: ServableFile, range: string | null): Promise<FileBody> {
  if (f.source_kind === "s3") return s3Range(datasetFileKey(f.source_ref, f.ref), range, f.size_bytes);
  if (f.source_kind === "local") return rangeFromPath(localPath(f.source_ref, f.ref), range);
  const res = await fetchMedia(await driveAccount(), f.ref, range);
  const size = f.size_bytes;
  const cr = res.headers.get("content-range")?.match(/bytes (\d+)-(\d+)\/(\d+)/);
  const start = cr ? Number(cr[1]) : 0;
  const end = cr ? Number(cr[2]) : size - 1;
  return { status: res.status === 206 ? 206 : 200, size: cr ? Number(cr[3]) : size, start, end, body: res.body };
}

/** Random access to a file, for the CAD and archive previews. */
export async function fileByteSource(f: ServableFile): Promise<ByteSource> {
  if (f.source_kind === "s3") return s3ByteSource(datasetFileKey(f.source_ref, f.ref));
  if (f.source_kind === "local") return pathSource(localPath(f.source_ref, f.ref));
  const account = await driveAccount();
  return {
    async read(start, end) {
      const res = await fetchMedia(account, f.ref, `bytes=${start}-${end}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async stream(start, end) {
      const res = await fetchMedia(account, f.ref, `bytes=${start}-${end}`);
      if (!res.body) throw new HttpError(502, "Google Drive returned no data", "upstream");
      return res.body;
    },
  };
}
