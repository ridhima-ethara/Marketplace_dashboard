// Types and helpers for the client-facing OTS data catalogue, shared by server and browser.

/** What a buyer may see about a dataset. No lead, seller or internal fields. */
export type CatalogueDataset = {
  id: string;
  slug: string;
  title: string;
  category: string;
  summary: string;
  description: string;
  modality: string | null;
  formats: string[];
  volume: string | null;
  languages: string | null;
  regions: string | null;
  allow_download: boolean;
  updated_at: string;
  sample_count: number;
  /** Present for staff previews only. */
  status?: "draft" | "published" | "archived";
};

/** A dataset as the sidebar lists it. */
export type SidebarDataset = { slug: string; title: string; category: string; sampleCount: number; draft: boolean };

/**
 * How many samples of each dataset anyone can open without signing in (the
 * first ones by position, so staff choose which by reordering). The rest
 * need a signed-in account; the content route enforces the same rule.
 */
export const OPEN_SAMPLES = 1;

export function sampleLocked(index: number, signedIn: boolean): boolean {
  return !signedIn && index >= OPEN_SAMPLES;
}

export function datasetHref(slug: string, sampleId?: string) {
  return `/catalogue/${encodeURIComponent(slug)}${sampleId ? `/${encodeURIComponent(sampleId)}` : ""}`;
}

export type DatasetAdmin = CatalogueDataset & {
  status: "draft" | "published" | "archived";
  position: number;
  lead_id: string | null;
  internal_note: string | null;
  created_by: string;
  created_at: string;
  published_at: string | null;
};

export type CatalogueSample = {
  id: string;
  dataset_id: string;
  title: string;
  description: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  /** Content hash of the stored file (not secret; lets a buyer check a download). */
  sha256: string;
  position: number;
  created_at: string;
};

/** Suggested categories (free text is allowed; these keep naming consistent). */
export const CATEGORY_SUGGESTIONS = [
  "CAD and 3D",
  "Interior design CAD",
  "Egocentric and robotics video",
  "Speech and call-centre audio",
  "Medical imaging",
  "Code",
  "Enterprise operations data",
] as const;

export const ENQUIRY_INTERESTS = {
  full_dataset: "Access to the full dataset",
  pricing: "Pricing and licensing",
  custom: "A custom collection like this",
  other: "Something else",
} as const;
export type EnquiryInterest = keyof typeof ENQUIRY_INTERESTS;

/** Content-Type for a sample by extension (uploads often arrive as application/octet-stream). */
const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif",
  tif: "image/tiff", tiff: "image/tiff",
  pdf: "application/pdf",
  txt: "text/plain", md: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", jsonl: "application/x-ndjson", xml: "application/xml",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac", aac: "audio/aac", opus: "audio/opus",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska",
  stl: "model/stl", obj: "model/obj", glb: "model/gltf-binary", gltf: "model/gltf+json", step: "model/step", stp: "model/step",
  dcm: "application/dicom",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};

export function mimeFor(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

/** One file of a dataset's full file set (see dataset_files). */
export type DatasetFile = {
  id: string;
  dataset_id: string;
  folder: string;
  name: string;
  size_bytes: number;
  mime_type: string;
  modified_at: string | null;
};

export type FolderEntry = { name: string; path: string; files: number; bytes: number };

/** Size of a dataset's full file set, as shown to buyers. */
export type FileTotals = { count: number; bytes: number };

/** The full file browser of a dataset, at a folder (or a search). */
export function datasetFilesHref(slug: string, opts: { folder?: string; q?: string; page?: number } = {}) {
  const q = new URLSearchParams();
  if (opts.folder) q.set("folder", opts.folder);
  if (opts.q) q.set("q", opts.q);
  if (opts.page && opts.page > 1) q.set("page", String(opts.page));
  return `/catalogue/${encodeURIComponent(slug)}/files${q.size ? `?${q}` : ""}`;
}

export function datasetFileHref(slug: string, fileId: string) {
  return `/catalogue/${encodeURIComponent(slug)}/files/${encodeURIComponent(fileId)}`;
}

export function fileContentUrl(fileId: string) {
  return `/api/catalogue/files/${encodeURIComponent(fileId)}/content`;
}

export function sampleContentUrl(sampleId: string, mode: "preview" | "cad" = "preview", extra?: Record<string, string>): string {
  const q = new URLSearchParams(mode === "preview" ? { ...extra } : { mode, ...extra });
  return `/api/catalogue/samples/${encodeURIComponent(sampleId)}/content${q.size ? `?${q}` : ""}`;
}

export function groupByCategory<T extends { category: string }>(items: T[]): { category: string; items: T[] }[] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    if (!m.has(it.category)) m.set(it.category, []);
    m.get(it.category)!.push(it);
  }
  return [...m.entries()].map(([category, items]) => ({ category, items }));
}

/**
 * Ethara's coding and agent benchmark datasets have their own site. The
 * catalogue and the staff sidebar point there rather than listing them here.
 */
export const CODING_MARKETPLACE = {
  url: "https://marketplace.ethara.ai/",
  label: "Coding Datasets",
  title: "Coding and agent data, ready to train on",
  blurb:
    "Ethara builds verifiable coding tasks and RL environments for training and evaluating AI coding agents. Every task ships with hidden tests, a grading rubric and frontier-model trajectories.",
  points: [
    "Tasks across software engineering, terminal and science work, and apps and agents",
    "Built to benchmark formats such as SWE Bench Pro, TerminalBench 4.0, DeepSWE and SkillBench",
    "Buy sample sets as they are, or commission custom tasks at scale",
  ],
} as const;
