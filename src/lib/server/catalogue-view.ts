import "server-only";
import { cache } from "react";
import { query } from "./db";
import { getDataset, listAllDatasets, listPublishedDatasets, listSamples } from "./ots-catalogue";
import { datasetSource } from "./catalogue-files";
import type { CatalogueDataset, CatalogueSample, FileTotals, SidebarDataset } from "../shared/catalogue";

/**
 * What the catalogue pages and the sidebar show. Buyers see published
 * datasets only; staff also see drafts (marked) so they can check a dataset
 * before it goes live. Internal fields (lead, internal note) never leave here.
 */
export const visibleDatasets = cache(async (staff: boolean): Promise<CatalogueDataset[]> => {
  if (!staff) return listPublishedDatasets();
  return (await listAllDatasets())
    .filter((d) => d.status !== "archived")
    .map(({ id, slug, title, category, summary, description, modality, formats, volume, languages, regions, allow_download, updated_at, sample_count, status }) => ({
      id,
      slug,
      title,
      category,
      summary,
      description,
      modality,
      formats,
      volume,
      languages,
      regions,
      allow_download,
      updated_at,
      sample_count,
      status,
    }));
});

export async function sidebarDatasets(staff: boolean): Promise<SidebarDataset[]> {
  return (await visibleDatasets(staff)).map((d) => ({
    slug: d.slug,
    title: d.title,
    category: d.category,
    sampleCount: d.sample_count,
    draft: d.status === "draft",
  }));
}

/** The first few samples of each dataset, for the overview page. */
export async function leadingSamples(datasetIds: string[], perDataset = 3): Promise<Record<string, CatalogueSample[]>> {
  if (!datasetIds.length) return {};
  const rows = await query<CatalogueSample>(
    `SELECT id, dataset_id, title, description, file_name, mime_type, size_bytes, sha256, position, created_at FROM (
       SELECT s.id, s.dataset_id, s.title, s.description, s.file_name, s.mime_type, s.size_bytes::float8 AS size_bytes, s.sha256,
              s.position, s.created_at, row_number() OVER (PARTITION BY s.dataset_id ORDER BY s.position, s.created_at, s.id) AS rn
         FROM dataset_samples s WHERE s.dataset_id = ANY($1::uuid[])) x
      WHERE rn <= $2 ORDER BY dataset_id, rn`,
    [datasetIds, perDataset],
  );
  const out: Record<string, CatalogueSample[]> = {};
  for (const r of rows) (out[r.dataset_id] ??= []).push(r);
  return out;
}

/** One dataset with its samples, shared by the dataset layout and its pages within a request. */
export const datasetWithSamples = cache(async (slug: string, staff: boolean) => {
  const dataset = await getDataset(slug, { includeUnpublished: staff });
  if (!dataset) return null;
  const [samples, source] = await Promise.all([listSamples(dataset.id), datasetSource(dataset.id)]);
  // Only totals leave the server, never where the files are kept.
  const files: FileTotals | null = source ? { count: source.file_count, bytes: source.total_bytes } : null;
  return { dataset: staff ? dataset : { ...dataset, status: undefined }, samples, files };
});
