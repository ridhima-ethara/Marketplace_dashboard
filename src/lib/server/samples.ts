import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, stat, rename } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { query, queryOne } from "./db";
import { env } from "./env";
import { getSetting } from "./settings";
import { getLead } from "./leads";
import type { CurrentUser } from "./session";
import { HttpError } from "./http-error";
import { scrubBrand } from "../shared/company-name";
import { Readable } from "node:stream";
import { cadExt, cadPreviews, DibScanner, firstPng, MAX_DIB_SCAN } from "./cad-preview";
import { archivePreviews } from "./archive-preview";
import { TRANSCODE_EXT, TRANSCODE_MAX_BYTES, transcodeToMp4 } from "./transcode";
import { SHEET_THUMB_EXT, sheetThumbnail } from "./sheet-thumb";
import { referenceTitle as displayLabel } from "../shared/source-schema";
import {
  FOLDER_MIME,
  listChildren,
  getFileMeta,
  effective,
  fetchMedia,
  exportFile,
  EXPORT_TARGETS,
  type DriveFile,
} from "./google/drive";

export type Mapping = {
  id: number;
  lead_id: string;
  kind: "sample" | "qc_report";
  label: string;
  position: number;
  drive_id: string | null;
  drive_mime: string | null;
  drive_name: string | null;
  status: "unresolved" | "resolved" | "not_a_link" | "inaccessible";
  resolution_source: string | null;
  source_url: string | null;
  note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
};

export type Crumb = { id: string; name: string };

export type ExplorerItem = {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedTime: string | null;
  isFolder: boolean;
  childCount?: number | null;
};

/**
 * Whether a signed-in user may open this company's samples. Same rule as
 * requireLead (active lead, plus leads.view_all or an assignment), as a
 * boolean for rendering.
 */
export async function hasSampleAccess(user: CurrentUser, leadId: string): Promise<boolean> {
  return (await getLead(user, leadId)) !== null;
}

/** Ensures the lead is active and visible to the user, else 404. */
export async function requireLead(user: CurrentUser, leadId: string) {
  const lead = await getLead(user, leadId);
  if (!lead) throw new HttpError(404, "Company not found", "not_found");
  return lead;
}

export async function getMappings(leadId: string): Promise<Mapping[]> {
  return query<Mapping>(
    `SELECT m.* FROM drive_mappings m JOIN active_leads l ON l.id = m.lead_id
      WHERE m.lead_id = $1 ORDER BY m.kind DESC, m.position`,
    [leadId],
  );
}

type Located =
  | { type: "root"; mapping: Mapping; crumbs: Crumb[]; depth: 0 }
  | { type: "item"; mapping: Mapping; crumbs: Crumb[]; depth: number; name: string };

/**
 * A Drive ID may be served only if it is a resolved mapping root for this lead
 * or was discovered beneath one. Arbitrary Drive IDs are rejected.
 */
export async function locate(leadId: string, driveId: string): Promise<Located> {
  const root = await queryOne<Mapping>(
    `SELECT * FROM drive_mappings WHERE lead_id = $1 AND drive_id = $2 AND status = 'resolved' ORDER BY id LIMIT 1`,
    [leadId, driveId],
  );
  if (root) return { type: "root", mapping: root, crumbs: [], depth: 0 };
  const item = await queryOne<{ mapping_id: number; crumbs: Crumb[]; depth: number; name: string }>(
    `SELECT i.mapping_id, i.crumbs, i.depth, i.name FROM drive_items i
       JOIN drive_mappings m ON m.id = i.mapping_id AND m.status = 'resolved'
      WHERE i.lead_id = $1 AND i.drive_id = $2 LIMIT 1`,
    [leadId, driveId],
  );
  if (!item) throw new HttpError(404, "This file is not part of this company's mapped samples", "not_mapped");
  const mapping = await queryOne<Mapping>(`SELECT * FROM drive_mappings WHERE id = $1`, [item.mapping_id]);
  return { type: "item", mapping: mapping!, crumbs: item.crumbs, depth: item.depth, name: item.name };
}

function toItem(f: DriveFile): ExplorerItem {
  const eff = effective(f);
  return {
    id: eff.id,
    name: f.name,
    mimeType: eff.mimeType,
    size: f.size ? Number(f.size) : null,
    modifiedTime: f.modifiedTime ?? null,
    isFolder: eff.mimeType === FOLDER_MIME,
  };
}

async function storeChildren(leadId: string, mappingId: number, parentId: string, crumbs: Crumb[], depth: number, files: DriveFile[]) {
  const items = files.map(toItem);
  await query(`DELETE FROM drive_items WHERE lead_id = $1 AND parent_id = $2 AND NOT (drive_id = ANY($3::text[]))`, [
    leadId,
    parentId,
    items.map((i) => i.id),
  ]);
  for (const it of items) {
    await query(
      `INSERT INTO drive_items (drive_id, lead_id, mapping_id, parent_id, name, mime_type, size_bytes, modified_time, md5, is_folder, depth, crumbs, last_seen_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
       ON CONFLICT (drive_id, lead_id) DO UPDATE SET parent_id = EXCLUDED.parent_id, name = EXCLUDED.name,
         mime_type = EXCLUDED.mime_type, size_bytes = EXCLUDED.size_bytes, modified_time = EXCLUDED.modified_time,
         md5 = EXCLUDED.md5, is_folder = EXCLUDED.is_folder, depth = EXCLUDED.depth, crumbs = EXCLUDED.crumbs,
         mapping_id = EXCLUDED.mapping_id, last_seen_at = now()`,
      [it.id, leadId, mappingId, parentId, it.name, it.mimeType, it.size, it.modifiedTime,
       files.find((f) => effective(f).id === it.id)?.md5Checksum ?? null, it.isFolder, depth, JSON.stringify(crumbs)],
    );
  }
  await query(
    `INSERT INTO drive_folder_cache (folder_id, listed_at) VALUES ($1, now())
     ON CONFLICT (folder_id) DO UPDATE SET listed_at = now()`,
    [`${leadId}:${parentId}`],
  );
  return items;
}

export async function listFolder(user: CurrentUser, leadId: string, folderId: string, refresh: boolean) {
  const loc = await locate(leadId, folderId);
  // Always re-check the *user's own* Drive access before serving anything,
  // even from cache, so Workspace sharing restrictions are respected.
  const meta = await getFileMeta(user.id, folderId);
  if (effective(meta).mimeType !== FOLDER_MIME) throw new HttpError(400, "Not a folder", "not_folder");

  const folderName = loc.type === "root" ? loc.mapping.label : loc.name;
  const crumbs: Crumb[] = loc.type === "root" ? [] : loc.crumbs;
  const here: Crumb = { id: folderId, name: loc.type === "root" ? loc.mapping.label : meta.name };
  const childCrumbs = [...crumbs, here];

  const ttl = (await getSetting<number>("drive_listing_cache_minutes")) ?? 10;
  const cached = await queryOne<{ listed_at: Date }>(`SELECT listed_at FROM drive_folder_cache WHERE folder_id = $1`, [
    `${leadId}:${folderId}`,
  ]);
  let items: ExplorerItem[];
  let fromCache = false;
  if (!refresh && cached && cached.listed_at.getTime() > Date.now() - ttl * 60_000) {
    fromCache = true;
    items = (
      await query<{ drive_id: string; name: string; mime_type: string; size_bytes: string | null; modified_time: Date | null; is_folder: boolean }>(
        `SELECT drive_id, name, mime_type, size_bytes, modified_time, is_folder FROM drive_items
          WHERE lead_id = $1 AND parent_id = $2 ORDER BY is_folder DESC, lower(name)`,
        [leadId, folderId],
      )
    ).map((r) => ({
      id: r.drive_id,
      name: r.name,
      mimeType: r.mime_type,
      size: r.size_bytes === null ? null : Number(r.size_bytes),
      modifiedTime: r.modified_time?.toISOString() ?? null,
      isFolder: r.is_folder,
    }));
  } else {
    const files = await listChildren(user.id, folderId);
    items = await storeChildren(leadId, loc.mapping.id, folderId, childCrumbs, loc.depth + 1, files);
  }
  // Display names never carry the broker's brand (Drive keeps the originals).
  return {
    folder: { id: folderId, name: scrubBrand(displayLabel(folderName)), mappingId: loc.mapping.id, mappingKind: loc.mapping.kind },
    crumbs: scrubCrumbs(childCrumbs),
    items: items.map((i) => ({ ...i, name: scrubBrand(i.name) })),
    fromCache,
  };
}

/** Breadth-first crawl of all resolved folder mappings for a lead (bounded). */
export async function indexLead(user: CurrentUser, leadId: string, maxItems = 5000, maxDepth = 12) {
  const mappings = (await getMappings(leadId)).filter((m) => m.status === "resolved" && m.drive_mime === FOLDER_MIME);
  let all = 0;
  let folders = 0;
  let truncated = false;
  // The item cap applies to each sample folder, so one large folder can't starve the others.
  for (const m of mappings) {
    let total = 0;
    type Node = { id: string; name: string; crumbs: Crumb[]; depth: number };
    const queue: Node[] = [{ id: m.drive_id!, name: m.label, crumbs: [], depth: 0 }];
    while (queue.length && total < maxItems) {
      const cur = queue.shift()!;
      const files = await listChildren(user.id, cur.id);
      const childCrumbs = [...cur.crumbs, { id: cur.id, name: cur.name }];
      const items = await storeChildren(leadId, m.id, cur.id, childCrumbs, cur.depth + 1, files);
      folders++;
      total += items.length;
      if (cur.depth + 1 < maxDepth) {
        for (const it of items) {
          if (it.isFolder) queue.push({ id: it.id, name: it.name, crumbs: childCrumbs, depth: cur.depth + 1 });
        }
      }
    }
    all += total;
    if (total >= maxItems) truncated = true;
  }
  return { folders, items: all, truncated };
}

export async function searchItems(leadId: string, q: string) {
  const rows = await query<{
    drive_id: string; name: string; mime_type: string; size_bytes: string | null; modified_time: Date | null;
    is_folder: boolean; crumbs: Crumb[]; parent_id: string;
  }>(
    `SELECT i.drive_id, i.name, i.mime_type, i.size_bytes, i.modified_time, i.is_folder, i.crumbs, i.parent_id
       FROM drive_items i JOIN drive_mappings m ON m.id = i.mapping_id AND m.status = 'resolved'
      WHERE i.lead_id = $1 AND i.name ILIKE $2 ORDER BY i.is_folder DESC, lower(i.name) LIMIT 200`,
    [leadId, `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`],
  );
  return rows.map((r) => ({
    id: r.drive_id,
    name: scrubBrand(r.name),
    mimeType: r.mime_type,
    size: r.size_bytes === null ? null : Number(r.size_bytes),
    modifiedTime: r.modified_time?.toISOString() ?? null,
    isFolder: r.is_folder,
    crumbs: scrubCrumbs(r.crumbs),
    parentId: r.parent_id,
  }));
}

/** Breadcrumbs for display: reference titles without pasted URLs or the broker's brand. */
export function scrubCrumbs(crumbs: Crumb[]): Crumb[] {
  return crumbs.map((c) => ({ ...c, name: scrubBrand(displayLabel(c.name)) }));
}

export async function indexStats(leadId: string) {
  const row = await queryOne<{ files: string; folders: string; bytes: string | null }>(
    `SELECT count(*) FILTER (WHERE NOT is_folder) AS files, count(*) FILTER (WHERE is_folder) AS folders,
            sum(size_bytes) FILTER (WHERE NOT is_folder) AS bytes
       FROM drive_items i JOIN drive_mappings m ON m.id = i.mapping_id AND m.status = 'resolved' WHERE i.lead_id = $1`,
    [leadId],
  );
  return { files: Number(row?.files ?? 0), folders: Number(row?.folders ?? 0), bytes: row?.bytes ? Number(row.bytes) : 0 };
}

// ---- Content -------------------------------------------------------------

export type ContentSource = {
  meta: DriveFile;
  mimeType: string; // content type actually served
  fileName: string;
  size: number | null;
  body: Buffer | ReadableStream<Uint8Array>;
  status: number; // 200 or 206
  contentRange?: string | null;
  fromCache: boolean;
};

/** Absolute preview-cache directory (resolved at runtime, not traced at build). */
function cacheDir(): string {
  const dir = env.previewCacheDir;
  return isAbsolute(dir) ? dir : resolve(/* turbopackIgnore: true */ process.cwd(), dir);
}

function cachePath(id: string, version: string, suffix: string) {
  const key = createHash("sha256").update(`${id}:${version}:${suffix}`).digest("hex").slice(0, 32);
  return join(cacheDir(), key);
}

function sliceRange(buf: Buffer, range: string | null): { body: Buffer; status: number; contentRange: string | null } {
  if (!range) return { body: buf, status: 200, contentRange: null };
  const m = range.match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return { body: buf, status: 200, contentRange: null };
  let start = m[1] ? Number(m[1]) : NaN;
  let end = m[2] ? Number(m[2]) : buf.length - 1;
  if (Number.isNaN(start)) {
    start = Math.max(0, buf.length - end);
    end = buf.length - 1;
  }
  end = Math.min(end, buf.length - 1);
  if (start > end) return { body: buf, status: 200, contentRange: null };
  return { body: buf.subarray(start, end + 1), status: 206, contentRange: `bytes ${start}-${end}/${buf.length}` };
}

async function readCache(path: string): Promise<Buffer | null> {
  try {
    await stat(path);
    return await readFile(path);
  } catch {
    return null;
  }
}

async function writeCache(path: string, buf: Buffer) {
  await mkdir(cacheDir(), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, buf);
  await rename(tmp, path);
}

/**
 * Fetches file bytes with the user's own Google token (so Drive permissions
 * apply). Files under the cache limit are cached on disk keyed by
 * id + md5/modifiedTime; larger files are streamed with Range pass-through.
 */
export async function getContent(user: CurrentUser, fileId: string, range: string | null): Promise<ContentSource> {
  const meta = await getFileMeta(user.id, fileId);
  const eff = effective(meta);
  const version = meta.md5Checksum ?? meta.modifiedTime ?? "v0";
  const exportTarget = EXPORT_TARGETS[eff.mimeType];

  if (exportTarget) {
    const path = cachePath(eff.id, version, `export:${exportTarget.mime}`);
    let buf = await readCache(path);
    const fromCache = Boolean(buf);
    if (!buf) {
      const res = await exportFile(user.id, eff.id, exportTarget.mime);
      buf = Buffer.from(await res.arrayBuffer());
      await writeCache(path, buf);
    }
    const sliced = sliceRange(buf, range);
    return {
      meta, mimeType: exportTarget.mime, fileName: `${meta.name}.${exportTarget.ext}`, size: buf.length,
      body: sliced.body, status: sliced.status, contentRange: sliced.contentRange, fromCache,
    };
  }

  const size = meta.size ? Number(meta.size) : null;
  if (size !== null && size <= env.previewCacheMaxBytes) {
    const path = cachePath(eff.id, version, "media");
    let buf = await readCache(path);
    const fromCache = Boolean(buf);
    if (!buf) {
      const res = await fetchMedia(user.id, eff.id, null);
      buf = Buffer.from(await res.arrayBuffer());
      await writeCache(path, buf);
    }
    const sliced = sliceRange(buf, range);
    return {
      meta, mimeType: eff.mimeType, fileName: meta.name, size: buf.length,
      body: sliced.body, status: sliced.status, contentRange: sliced.contentRange, fromCache,
    };
  }

  // Large file: stream through, honouring Range for chunked loading / seeking.
  const res = await fetchMedia(user.id, eff.id, range);
  return {
    meta, mimeType: eff.mimeType, fileName: meta.name, size,
    body: res.body!, status: res.status, contentRange: res.headers.get("content-range"), fromCache: false,
  };
}

export type CadManifest = {
  count: number;
  /** Which file each preview came from (archives), aligned with the images. */
  labels: string[];
  /** Archive contents, for .zip files. */
  entries?: { name: string; size: number }[];
};

// One extraction per file at a time; big streamed scans also queue behind each other.
const inflight = new Map<string, Promise<CadManifest>>();
let heavyQueue: Promise<unknown> = Promise.resolve();
function heavy<T>(fn: () => Promise<T>): Promise<T> {
  const run = heavyQueue.then(fn, fn);
  heavyQueue = run.catch(() => undefined);
  return run;
}

const CAD_V = "v4";

async function rangeReader(user: CurrentUser, id: string) {
  const read = async (start: number, end: number) => {
    const res = await fetchMedia(user.id, id, `bytes=${start}-${end}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const stream = async (start: number, end: number) => {
    const res = await fetchMedia(user.id, id, `bytes=${start}-${end}`);
    return res.body!;
  };
  return { read, stream };
}

/**
 * Preview images saved inside CAD files and archives (SolidWorks, FreeCAD, DWG,
 * SketchUp, 3ds Max, and those inside .zip files). Small files are read whole;
 * archives and large scenes are read with range requests or streamed once.
 * The result (including "no preview") is cached per file version. Uses the
 * viewer's own Drive access.
 */
export async function getCadManifest(user: CurrentUser, fileId: string): Promise<CadManifest> {
  const meta = await getFileMeta(user.id, fileId);
  const ext = cadExt(meta.name);
  if (!ext) return { count: 0, labels: [] };
  const eff = effective(meta);
  const version = meta.md5Checksum ?? meta.modifiedTime ?? "v0";
  const manifestPath = cachePath(eff.id, version, `cad-manifest-${CAD_V}`);
  const cached = await readCache(manifestPath);
  if (cached) return JSON.parse(cached.toString("utf8")) as CadManifest;

  const key = `${eff.id}:${version}`;
  const running = inflight.get(key);
  if (running) return running;
  const job = (async (): Promise<CadManifest> => {
    const size = meta.size ? Number(meta.size) : 0;
    let images: Buffer[] = [];
    let labels: string[] = [];
    let entries: CadManifest["entries"];
    if (ext === "zip") {
      const { read, stream } = await rangeReader(user, eff.id);
      const r = await heavy(() => archivePreviews(size, read, stream));
      images = r.previews.map((p) => p.png);
      labels = r.previews.map((p) => p.name);
      entries = r.entries.filter((e) => !e.dir).slice(0, 2000).map((e) => ({ name: e.name, size: e.usize }));
    } else if (ext === "skp") {
      const { read } = await rangeReader(user, eff.id);
      const png = firstPng(await read(0, Math.min(size, 4 * 1024 * 1024) - 1));
      images = png ? [png] : [];
    } else if (ext === "max") {
      if (size <= MAX_DIB_SCAN) {
        const { stream } = await rangeReader(user, eff.id);
        const png = await heavy(async () => {
          const sc = new DibScanner();
          for await (const chunk of Readable.fromWeb((await stream(0, size - 1)) as never)) sc.push(chunk as Buffer);
          return sc.best();
        });
        images = png ? [png] : [];
      }
    } else if (size <= 60 * 1024 * 1024) {
      const c = await getContent(user, fileId, null);
      const buf = Buffer.isBuffer(c.body) ? c.body : Buffer.from(await new Response(c.body).arrayBuffer());
      images = cadPreviews(meta.name, buf);
    }
    if (labels.length !== images.length) labels = images.map(() => meta.name);
    for (let i = 0; i < images.length; i++) await writeCache(cachePath(eff.id, version, `cad-preview-${CAD_V}-${i}`), images[i]);
    const manifest: CadManifest = { count: images.length, labels, ...(entries ? { entries } : {}) };
    await writeCache(manifestPath, Buffer.from(JSON.stringify(manifest)));
    return manifest;
  })();
  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

/** One preview image from {@link getCadManifest} (null when out of range). */
export async function getCadPreview(user: CurrentUser, fileId: string, page: number): Promise<Buffer | null> {
  const manifest = await getCadManifest(user, fileId);
  if (!manifest.count) return null;
  const meta = await getFileMeta(user.id, fileId);
  const version = meta.md5Checksum ?? meta.modifiedTime ?? "v0";
  const i = Math.max(0, Math.min(manifest.count - 1, page));
  return readCache(cachePath(effective(meta).id, version, `cad-preview-${CAD_V}-${i}`));
}

/** SVG grid render of a spreadsheet's first sheet, used as a card thumbnail (cached). */
export async function getSheetThumb(user: CurrentUser, fileId: string): Promise<Buffer | null> {
  const meta = await getFileMeta(user.id, fileId);
  if (!SHEET_THUMB_EXT.test(meta.name)) return null;
  const size = meta.size ? Number(meta.size) : 0;
  if (size > 25 * 1024 * 1024) return null;
  const version = meta.md5Checksum ?? meta.modifiedTime ?? "v0";
  const path = cachePath(effective(meta).id, version, "sheet-thumb");
  const cached = await readCache(path);
  if (cached) return cached.length ? cached : null;
  const c = await getContent(user, fileId, null);
  const buf = Buffer.isBuffer(c.body) ? c.body : Buffer.from(await new Response(c.body).arrayBuffer());
  const svg = await sheetThumbnail(meta.name, buf);
  await writeCache(path, svg ?? Buffer.alloc(0));
  return svg;
}

/**
 * Browser-playable MP4 (and poster frame) for video formats browsers can't
 * play, made once per file version with ffmpeg and cached on disk.
 */
export async function getTranscoded(user: CurrentUser, fileId: string, part: "mp4" | "poster"): Promise<Buffer | null> {
  const meta = await getFileMeta(user.id, fileId);
  if (!TRANSCODE_EXT.test(meta.name)) return null;
  const size = meta.size ? Number(meta.size) : 0;
  if (size > TRANSCODE_MAX_BYTES) return null;
  const eff = effective(meta);
  const version = meta.md5Checksum ?? meta.modifiedTime ?? "v0";
  const mp4Path = cachePath(eff.id, version, "transcode-mp4-v2");
  const posterPath = cachePath(eff.id, version, "transcode-poster-v2");
  const want = part === "mp4" ? mp4Path : posterPath;
  const hit = await readCache(want);
  if (hit) return hit.length ? hit : null;
  const key = `tx:${eff.id}:${version}`;
  let job = txInflight.get(key);
  if (!job) {
    job = heavy(async () => {
      if (await readCache(mp4Path)) return;
      const res = await fetchMedia(user.id, eff.id, null);
      const t = await transcodeToMp4(res.body!);
      await writeCache(posterPath, t.poster ?? Buffer.alloc(0));
      await writeCache(mp4Path, t.mp4);
    }).finally(() => txInflight.delete(key));
    txInflight.set(key, job);
  }
  await job;
  const b = await readCache(want);
  return b && b.length ? b : null;
}
const txInflight = new Map<string, Promise<void>>();

export { sliceRange };
