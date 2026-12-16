import "server-only";
import type { Readable } from "node:stream";
import { z } from "zod";
import { query, queryOne } from "./db";
import { recordAdminAudit, type AuditActor } from "./audit";
import { HttpError } from "./http-error";
import { putStream, removeFile } from "./sample-storage";
import { mimeFor, type CatalogueDataset, type CatalogueSample, type DatasetAdmin } from "../shared/catalogue";

/**
 * The client-facing OTS data catalogue. Datasets and their sample files are
 * curated by Ethara staff and stored in Ethara's own database and storage.
 * Nothing here reads leads or Drive, so buyers can never reach seller data.
 */

const PUBLIC_COLUMNS = `d.id, d.slug, d.title, d.category, d.summary, d.description, d.modality, d.formats, d.volume,
  d.languages, d.regions, d.allow_download, d.updated_at,
  (SELECT count(*)::int FROM dataset_samples s WHERE s.dataset_id = d.id) AS sample_count`;
const ADMIN_COLUMNS = `${PUBLIC_COLUMNS}, d.status, d.position, d.lead_id, d.internal_note, d.created_by, d.created_at, d.published_at`;

const SAMPLE_COLUMNS = `id, dataset_id, title, description, file_name, mime_type, size_bytes::float8 AS size_bytes, sha256, position, created_at`;

export async function listDatasets(opts: { admin?: boolean } = {}): Promise<CatalogueDataset[] | DatasetAdmin[]> {
  if (opts.admin)
    return query<DatasetAdmin>(`SELECT ${ADMIN_COLUMNS} FROM datasets d ORDER BY d.position, d.title`);
  return query<CatalogueDataset>(`SELECT ${PUBLIC_COLUMNS} FROM datasets d WHERE d.status = 'published' ORDER BY d.position, d.title`);
}

export async function listPublishedDatasets(): Promise<CatalogueDataset[]> {
  return (await listDatasets()) as CatalogueDataset[];
}

export async function listAllDatasets(): Promise<DatasetAdmin[]> {
  return (await listDatasets({ admin: true })) as DatasetAdmin[];
}

/** A dataset buyers may see (published), or any dataset for staff previewing drafts. */
export async function getDataset(slug: string, opts: { includeUnpublished?: boolean } = {}): Promise<CatalogueDataset | null> {
  return queryOne<CatalogueDataset>(
    `SELECT ${PUBLIC_COLUMNS}, d.status FROM datasets d WHERE d.slug = $1 ${opts.includeUnpublished ? "" : "AND d.status = 'published'"}`,
    [slug],
  );
}

export async function getDatasetAdmin(id: string): Promise<DatasetAdmin | null> {
  return queryOne<DatasetAdmin>(`SELECT ${ADMIN_COLUMNS} FROM datasets d WHERE d.id = $1`, [id]);
}

export async function listSamples(datasetId: string): Promise<CatalogueSample[]> {
  return query<CatalogueSample>(`SELECT ${SAMPLE_COLUMNS} FROM dataset_samples WHERE dataset_id = $1 ORDER BY position, created_at, id`, [datasetId]);
}

export type ServableSample = CatalogueSample & {
  storage_key: string;
  /** 0-based place in the dataset's sample order (as listSamples orders them). */
  sample_index: number;
  dataset_slug: string;
  dataset_title: string;
  dataset_status: string;
  allow_download: boolean;
};

export async function getServableSample(sampleId: string): Promise<ServableSample | null> {
  if (!z.uuid().safeParse(sampleId).success) return null;
  return queryOne<ServableSample>(
    `SELECT s.id, s.dataset_id, s.title, s.description, s.file_name, s.mime_type, s.size_bytes::float8 AS size_bytes, s.position,
            s.created_at, s.storage_key, d.slug AS dataset_slug, d.title AS dataset_title, d.status AS dataset_status, d.allow_download,
            (SELECT count(*)::int FROM dataset_samples o
              WHERE o.dataset_id = s.dataset_id AND (o.position, o.created_at, o.id) < (s.position, s.created_at, s.id)) AS sample_index
       FROM dataset_samples s JOIN datasets d ON d.id = s.dataset_id WHERE s.id = $1`,
    [sampleId],
  );
}

// ---- Admin -------------------------------------------------------------------

export function slugify(v: string): string {
  return v
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const datasetInput = z.object({
  title: text(160).min(3, "Give the dataset a title"),
  slug: z
    .string()
    .trim()
    .max(80)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, numbers and hyphens")
    .optional(),
  category: text(80).min(2, "Choose a category"),
  summary: text(240).default(""),
  description: text(8000).default(""),
  modality: optionalText(80),
  formats: z.array(text(24).min(1)).max(20).default([]),
  volume: optionalText(400),
  languages: optionalText(400),
  regions: optionalText(400),
  status: z.enum(["draft", "published", "archived"]).default("draft"),
  allow_download: z.boolean().default(false), // samples are view-only; kept for the schema
  position: z.number().int().min(0).max(10_000).default(0),
  lead_id: optionalText(40),
  internal_note: optionalText(4000),
});
export type DatasetInput = z.input<typeof datasetInput>;

export async function createDataset(actor: AuditActor, raw: unknown): Promise<DatasetAdmin> {
  const d = datasetInput.parse(raw);
  const slug = d.slug || slugify(d.title);
  if (!slug) throw new HttpError(400, "Give the dataset a title");
  if (await queryOne(`SELECT 1 FROM datasets WHERE slug = $1`, [slug])) throw new HttpError(409, `A dataset with the address "${slug}" already exists`);
  const row = await queryOne<{ id: string }>(
    `INSERT INTO datasets (slug, title, category, summary, description, modality, formats, volume, languages, regions, status,
                           allow_download, position, lead_id, internal_note, created_by, published_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, CASE WHEN $11 = 'published' THEN now() END)
     RETURNING id`,
    [slug, d.title, d.category, d.summary, d.description, d.modality, d.formats, d.volume, d.languages, d.regions, d.status, d.allow_download, d.position, d.lead_id, d.internal_note, actor.email],
  );
  const after = await getDatasetAdmin(row!.id);
  await recordAdminAudit(actor, { action: "dataset.created", targetType: "dataset", targetId: row!.id, after });
  return after!;
}

export async function updateDataset(actor: AuditActor, id: string, raw: unknown): Promise<DatasetAdmin> {
  const before = await getDatasetAdmin(id);
  if (!before) throw new HttpError(404, "Dataset not found");
  const d = datasetInput.partial().parse(raw);
  if (d.slug && d.slug !== before.slug && (await queryOne(`SELECT 1 FROM datasets WHERE slug = $1`, [d.slug])))
    throw new HttpError(409, `A dataset with the address "${d.slug}" already exists`);
  const fields: [string, unknown][] = [];
  for (const k of ["slug", "title", "category", "summary", "description", "modality", "formats", "volume", "languages", "regions", "status", "allow_download", "position", "lead_id", "internal_note"] as const) {
    if (d[k] !== undefined) fields.push([k, d[k]]);
  }
  if (!fields.length) return before;
  const sets = fields.map(([k], i) => `${k} = $${i + 2}`);
  if (d.status === "published" && before.status !== "published") sets.push("published_at = now()");
  await query(`UPDATE datasets SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, [id, ...fields.map(([, v]) => v)]);
  const after = await getDatasetAdmin(id);
  await recordAdminAudit(actor, { action: "dataset.updated", targetType: "dataset", targetId: id, before, after });
  return after!;
}

async function dropUnreferenced(keys: string[]) {
  for (const key of new Set(keys)) {
    const used = await queryOne(`SELECT 1 FROM dataset_samples WHERE storage_key = $1 LIMIT 1`, [key]);
    if (!used) await removeFile(key);
  }
}

export async function deleteDataset(actor: AuditActor, id: string): Promise<void> {
  const before = await getDatasetAdmin(id);
  if (!before) throw new HttpError(404, "Dataset not found");
  const keys = (await query<{ storage_key: string }>(`SELECT storage_key FROM dataset_samples WHERE dataset_id = $1`, [id])).map((r) => r.storage_key);
  await query(`DELETE FROM datasets WHERE id = $1`, [id]);
  await recordAdminAudit(actor, { action: "dataset.deleted", targetType: "dataset", targetId: id, before });
  await dropUnreferenced(keys);
}

export async function addSample(
  actor: AuditActor,
  datasetId: string,
  input: { title: string | null; description: string | null; fileName: string; mimeType: string | null; body: ReadableStream<Uint8Array> | Readable },
): Promise<CatalogueSample> {
  const ds = await getDatasetAdmin(datasetId);
  if (!ds) throw new HttpError(404, "Dataset not found");
  const fileName = input.fileName.replace(/[\\/\u0000-\u001f]/g, "_").trim().slice(0, 200);
  if (!fileName) throw new HttpError(400, "The file needs a name");
  const stored = await putStream(input.body);
  const mime = input.mimeType && input.mimeType !== "application/octet-stream" ? input.mimeType : mimeFor(fileName);
  const title = input.title?.trim().slice(0, 200) || fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  const row = await queryOne<{ id: string }>(
    `INSERT INTO dataset_samples (dataset_id, title, description, file_name, mime_type, size_bytes, sha256, storage_key, position, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8, (SELECT coalesce(max(position) + 1, 0) FROM dataset_samples WHERE dataset_id = $1), $9)
     RETURNING id`,
    [datasetId, title, input.description?.trim().slice(0, 2000) ?? "", fileName, mime.slice(0, 120), stored.size, stored.sha256, stored.key, actor.email],
  );
  await query(`UPDATE datasets SET updated_at = now() WHERE id = $1`, [datasetId]);
  const sample = await queryOne<CatalogueSample>(`SELECT ${SAMPLE_COLUMNS} FROM dataset_samples WHERE id = $1`, [row!.id]);
  await recordAdminAudit(actor, { action: "sample.added", targetType: "dataset_sample", targetId: row!.id, after: { ...sample, sha256: stored.sha256 } });
  return sample!;
}

const samplePatch = z.object({
  title: text(200).min(1).optional(),
  description: text(2000).optional(),
  file_name: text(200).min(1).optional(),
  position: z.number().int().min(0).max(10_000).optional(),
});

export async function updateSample(actor: AuditActor, sampleId: string, raw: unknown): Promise<CatalogueSample> {
  const before = await getServableSample(sampleId);
  if (!before) throw new HttpError(404, "Sample not found");
  const p = samplePatch.parse(raw);
  const fields = Object.entries(p).filter(([, v]) => v !== undefined);
  if (fields.length) {
    await query(`UPDATE dataset_samples SET ${fields.map(([k], i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [sampleId, ...fields.map(([, v]) => v)]);
    await query(`UPDATE datasets SET updated_at = now() WHERE id = $1`, [before.dataset_id]);
  }
  const after = await queryOne<CatalogueSample>(`SELECT ${SAMPLE_COLUMNS} FROM dataset_samples WHERE id = $1`, [sampleId]);
  await recordAdminAudit(actor, { action: "sample.updated", targetType: "dataset_sample", targetId: sampleId, before, after });
  return after!;
}

export async function deleteSample(actor: AuditActor, sampleId: string): Promise<void> {
  const before = await getServableSample(sampleId);
  if (!before) throw new HttpError(404, "Sample not found");
  await query(`DELETE FROM dataset_samples WHERE id = $1`, [sampleId]);
  await query(`UPDATE datasets SET updated_at = now() WHERE id = $1`, [before.dataset_id]);
  await recordAdminAudit(actor, { action: "sample.deleted", targetType: "dataset_sample", targetId: sampleId, before });
  await dropUnreferenced([before.storage_key]);
}

/** Moves a sample one place up or down within its dataset. */
export async function moveSample(actor: AuditActor, sampleId: string, dir: "up" | "down"): Promise<void> {
  const s = await getServableSample(sampleId);
  if (!s) throw new HttpError(404, "Sample not found");
  const list = await listSamples(s.dataset_id);
  const i = list.findIndex((x) => x.id === sampleId);
  const j = dir === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  for (const [pos, x] of list.entries()) await query(`UPDATE dataset_samples SET position = $2 WHERE id = $1`, [x.id, pos]);
  await recordAdminAudit(actor, { action: "sample.moved", targetType: "dataset_sample", targetId: sampleId, metadata: { dir } });
}
