import "server-only";
import { open } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { resolve, join } from "node:path";
import { env } from "./env";
import { s3ByteSource, sampleKey } from "./s3";
import { archivePreviews } from "./archive-preview";
import { DibScanner, MAX_DIB_SCAN, cadExt, cadPreviews, firstPng } from "./cad-preview";

/**
 * Preview images saved inside CAD files and .zip archives for catalogue
 * samples, read from Ethara's own storage with the same parsers the Drive
 * previews use. Nothing is re-rendered. Results are kept in a small in-memory
 * cache keyed by the file's content hash.
 */

export type CadManifest = { count: number; labels: string[]; entries?: { name: string; size: number }[] };
type Entry = { manifest: CadManifest; images: Buffer[] };

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry>>();
const MAX_ENTRIES = 24;
const MAX_IN_MEMORY = 120 * 1024 * 1024;

function pathFor(key: string): string {
  return join(resolve(env.sampleStorageDir), key.slice(0, 2), key.slice(2, 4), key);
}

/** Random access to a file's bytes, wherever it lives (local disk or Google Drive). */
export type ByteSource = {
  read(start: number, end: number): Promise<Buffer>;
  stream(start: number, end: number): Promise<ReadableStream<Uint8Array>>;
};

/** A file on this server's disk. */
export function pathSource(p: string): ByteSource {
  return {
    async read(start, end) {
      const fh = await open(p, "r");
      try {
        const buf = Buffer.alloc(end - start + 1);
        await fh.read(buf, 0, buf.length, start);
        return buf;
      } finally {
        await fh.close();
      }
    },
    async stream(start, end) {
      return Readable.toWeb(createReadStream(p, { start, end })) as ReadableStream<Uint8Array>;
    },
  };
}

async function build(src: ByteSource, name: string, size: number): Promise<Entry> {
  const ext = cadExt(name);
  if (!ext || size === 0) return { manifest: { count: 0, labels: [] }, images: [] };
  let images: Buffer[] = [];
  let labels: string[] = [];
  let entries: CadManifest["entries"];
  const read = (start: number, end: number) => src.read(start, end);
  const stream = (start: number, end: number) => src.stream(start, end);
  if (ext === "zip") {
    const r = await archivePreviews(size, read, stream);
    images = r.previews.map((x) => x.png);
    labels = r.previews.map((x) => x.name);
    entries = r.entries.filter((e) => !e.dir).slice(0, 2000).map((e) => ({ name: e.name, size: e.usize }));
  } else if (ext === "skp") {
    const png = firstPng(await read(0, Math.min(size, 4 * 1024 * 1024) - 1));
    images = png ? [png] : [];
  } else if (ext === "max") {
    const sc = new DibScanner();
    const reader = (await stream(0, Math.min(size, MAX_DIB_SCAN) - 1)).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sc.push(Buffer.from(value));
    }
    const png = sc.best();
    images = png ? [png] : [];
  } else if (size <= MAX_IN_MEMORY) {
    images = cadPreviews(name, await read(0, size - 1));
  }
  if (labels.length !== images.length) labels = images.map(() => name);
  return { manifest: { count: images.length, labels, ...(entries ? { entries } : {}) }, images };
}

/** A stored sample's bytes, wherever SAMPLE_STORE keeps them. */
function sampleSource(key: string): ByteSource {
  return env.sampleStore === "s3" ? s3ByteSource(sampleKey(key)) : pathSource(pathFor(key));
}

async function entryFor(key: string, name: string, size: number, src: ByteSource = sampleSource(key)): Promise<Entry> {
  const hit = cache.get(key);
  if (hit) return hit;
  const running = inflight.get(key);
  if (running) return running;
  const job = build(src, name, size).then((e) => {
    cache.set(key, e);
    if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    return e;
  });
  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

export async function catalogueCadManifest(key: string, name: string, size: number): Promise<CadManifest> {
  return (await entryFor(key, name, size)).manifest;
}

export async function catalogueCadImage(key: string, name: string, size: number, page: number): Promise<Buffer | null> {
  const e = await entryFor(key, name, size);
  if (!e.images.length) return null;
  return e.images[Math.max(0, Math.min(e.images.length - 1, page))] ?? null;
}

/** The same previews for any file; `cacheKey` must be unique per file version. */
export async function cadManifestFrom(cacheKey: string, src: ByteSource, name: string, size: number): Promise<CadManifest> {
  return (await entryFor(cacheKey, name, size, src)).manifest;
}

export async function cadImageFrom(cacheKey: string, src: ByteSource, name: string, size: number, page: number): Promise<Buffer | null> {
  const e = await entryFor(cacheKey, name, size, src);
  if (!e.images.length) return null;
  return e.images[Math.max(0, Math.min(e.images.length - 1, page))] ?? null;
}
