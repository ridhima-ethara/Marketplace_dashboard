import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { env } from "./env";
import { HttpError } from "./http-error";
import { planRange, RANGE_CHUNK, type RangeResult } from "./byte-range";
import { s3Delete, s3PutFile, s3Range, s3Size, sampleKey } from "./s3";

export { planRange, RANGE_CHUNK, type RangeResult };

/**
 * Ethara's own store for catalogue sample files. Files are content-addressed
 * (sha256): on local disk under SAMPLE_STORAGE_DIR (a persistent volume), or
 * with SAMPLE_STORE=s3 in the private bucket under samples/. Buyers only ever
 * receive bytes streamed through the app, never a vendor, Drive or S3 link.
 */

const inS3 = () => env.sampleStore === "s3";

function root(): string {
  return resolve(env.sampleStorageDir);
}

function pathFor(key: string): string {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("bad storage key");
  return join(root(), key.slice(0, 2), key.slice(2, 4), key);
}

export type Stored = { key: string; sha256: string; size: number };

/** Streams a body into storage, enforcing the size limit while hashing. Same bytes = same key. */
export async function putStream(body: ReadableStream<Uint8Array> | Readable, maxBytes = env.maxSampleBytes): Promise<Stored> {
  const tmpDir = join(root(), "tmp");
  await mkdir(tmpDir, { recursive: true });
  const tmp = join(tmpDir, randomBytes(12).toString("hex"));
  const hash = createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > maxBytes) return cb(new HttpError(413, `File is larger than the ${Math.round(maxBytes / 1048576)} MB limit`, "too_large"));
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  const src = body instanceof Readable ? body : Readable.fromWeb(body as never);
  try {
    await pipeline(src, meter, createWriteStream(tmp));
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  if (size === 0) {
    await rm(tmp, { force: true });
    throw new HttpError(400, "The file is empty", "empty");
  }
  const sha256 = hash.digest("hex");
  if (inS3()) {
    try {
      // Same bytes are already stored under the same key.
      if ((await s3Size(sampleKey(sha256))) !== size) await s3PutFile(sampleKey(sha256), tmp, size);
    } finally {
      await rm(tmp, { force: true });
    }
    return { key: sha256, sha256, size };
  }
  const dest = pathFor(sha256);
  await mkdir(dirname(dest), { recursive: true });
  await rename(tmp, dest);
  return { key: sha256, sha256, size };
}

export async function exists(key: string): Promise<boolean> {
  if (inS3()) return (await s3Size(sampleKey(key))) !== null;
  try {
    await stat(pathFor(key));
    return true;
  } catch {
    return false;
  }
}

/** Whole file in memory (for server-side preview extraction of small files only). */
export async function readAll(key: string, limit: number): Promise<Buffer> {
  if (inS3()) {
    const size = await s3Size(sampleKey(key));
    if (size === null) throw new HttpError(404, "Sample file is missing from storage", "missing_file");
    if (size > limit) throw new HttpError(413, "File too large to preview on the server", "too_large");
    const r = await s3Range(sampleKey(key), null, size);
    if (r.body instanceof Uint8Array) return Buffer.from(r.body);
    return Buffer.from(await new Response(r.body).arrayBuffer());
  }
  const p = pathFor(key);
  const s = await stat(p);
  if (s.size > limit) throw new HttpError(413, "File too large to preview on the server", "too_large");
  return readFile(p);
}



/** Opens a file for an HTTP response, honouring a single `bytes=` Range. */
export async function openRange(key: string, rangeHeader: string | null): Promise<RangeResult> {
  if (inS3()) return s3Range(sampleKey(key), rangeHeader);
  return rangeFromPath(pathFor(key), rangeHeader);
}

/** Same as openRange, for a file at an absolute path (dataset files on a server folder). */
export async function rangeFromPath(p: string, rangeHeader: string | null): Promise<RangeResult> {
  let size: number;
  try {
    size = (await stat(p)).size;
  } catch {
    throw new HttpError(404, "Sample file is missing from storage", "missing_file");
  }
  const { status, start, end } = planRange(rangeHeader, size);
  if (status === 416) return { status, start, end, size, body: null };
  if (end - start + 1 <= RANGE_CHUNK) {
    const fh = await open(p, "r");
    try {
      const buf = Buffer.alloc(end - start + 1);
      await fh.read(buf, 0, buf.length, start);
      return { status, start, end, size, body: new Uint8Array(buf) };
    } finally {
      await fh.close();
    }
  }
  const stream = createReadStream(p, { start, end });
  return { status, start, end, size, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> };
}

/** Removes a file if no sample references it any more (caller checks references). */
export async function removeFile(key: string): Promise<void> {
  if (inS3()) return s3Delete(sampleKey(key));
  await rm(pathFor(key), { force: true });
}
