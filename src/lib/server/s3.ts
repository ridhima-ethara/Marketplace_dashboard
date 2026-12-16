import "server-only";
import { createReadStream } from "node:fs";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type GetObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { env } from "./env";
import { HttpError } from "./http-error";
import { planRange, RANGE_CHUNK, type RangeResult } from "./byte-range";
import type { ByteSource } from "./catalogue-previews";

/**
 * The private S3 bucket that holds the catalogue's files, laid out like the
 * Drive folder (scripts/catalogue-s3-publish.sh):
 *   <S3_PREFIX>/<Drive folder>/<path>   every indexed dataset file
 *   samples/<aa>/<bb>/<sha256>          showcase samples, by content hash
 * The bucket is never public: buyers get bytes streamed through the app,
 * after the same access checks and audit as any other file.
 * Credentials come from the standard AWS environment variables, or the
 * server's IAM role when there are none.
 */

let client: S3Client | null = null;

export function s3Configured(): boolean {
  return Boolean(env.s3Bucket && env.s3Region);
}

function s3(): S3Client {
  if (!s3Configured()) throw new HttpError(503, "File storage isn't configured on this server (S3_BUCKET, S3_REGION).", "storage_not_configured");
  client ??= new S3Client({ region: env.s3Region, maxAttempts: 3 });
  return client;
}

/** Key of a showcase sample stored by its sha256. */
export function sampleKey(sha256: string): string {
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("bad storage key");
  return `samples/${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}`;
}

/** Key of a dataset file: its source's folder in the bucket + its path inside it. */
export function datasetFileKey(sourcePrefix: string, ref: string): string {
  const parts = ref.split("/");
  if (!ref || ref.startsWith("/") || parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new HttpError(404, "File not found", "not_found");
  }
  return `${sourcePrefix.replace(/\/+$/, "")}/${ref}`;
}

const missing = (e: unknown) =>
  e instanceof S3ServiceException && (e.name === "NoSuchKey" || e.name === "NotFound" || e.$metadata?.httpStatusCode === 404);

/** Errors from S3 as the app reports them: 404 for a missing file, 502 for the rest (no details leak). */
function storageError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (missing(e)) return new HttpError(404, "File is missing from storage", "missing_file");
  return new HttpError(502, "File storage is unavailable. Try again shortly.", "storage_unavailable");
}

async function getObject(key: string, range?: string): Promise<GetObjectCommandOutput> {
  try {
    return await s3().send(new GetObjectCommand({ Bucket: env.s3Bucket, Key: key, Range: range }));
  } catch (e) {
    throw storageError(e);
  }
}

/** Size in bytes, or null if there is no such object. */
export async function s3Size(key: string): Promise<number | null> {
  try {
    const h = await s3().send(new HeadObjectCommand({ Bucket: env.s3Bucket, Key: key }));
    return h.ContentLength ?? 0;
  } catch (e) {
    if (missing(e)) return null;
    throw storageError(e);
  }
}

/**
 * An object for an HTTP response, honouring a single `bytes=` Range exactly
 * like local files do (open-ended ranges are cut to RANGE_CHUNK). `knownSize`
 * (from the index) saves a lookup; the real size is taken from S3's reply.
 */
export async function s3Range(key: string, rangeHeader: string | null, knownSize?: number): Promise<RangeResult> {
  let size = knownSize;
  if (size === undefined) {
    const s = await s3Size(key);
    if (s === null) throw new HttpError(404, "File is missing from storage", "missing_file");
    size = s;
  }
  const plan = planRange(rangeHeader, size);
  if (plan.status === 416) return { status: 416, start: 0, end: 0, size, body: null };
  if (size === 0) return { status: 200, start: 0, end: -1, size: 0, body: new Uint8Array(0) };
  const res = await getObject(key, `bytes=${plan.start}-${plan.end}`);
  // Trust S3 over the index for where the bytes start and end.
  const cr = res.ContentRange?.match(/bytes (\d+)-(\d+)\/(\d+)/);
  const start = cr ? Number(cr[1]) : plan.start;
  const end = cr ? Number(cr[2]) : plan.end;
  const total = cr ? Number(cr[3]) : size;
  const status = plan.status === 206 || (cr && (start > 0 || end < total - 1)) ? 206 : 200;
  if (!res.Body) throw new HttpError(502, "File storage returned no data", "storage_unavailable");
  // A sized buffer keeps Content-Length on the response, which media players need.
  const body = end - start + 1 <= RANGE_CHUNK ? new Uint8Array(await res.Body.transformToByteArray()) : res.Body.transformToWebStream();
  return { status, start, end, size: total, body };
}

/** Random access to an object, for the CAD and archive previews. */
export function s3ByteSource(key: string): ByteSource {
  return {
    async read(start, end) {
      const res = await getObject(key, `bytes=${start}-${end}`);
      return Buffer.from(await res.Body!.transformToByteArray());
    },
    async stream(start, end) {
      const res = await getObject(key, `bytes=${start}-${end}`);
      if (!res.Body) throw new HttpError(502, "File storage returned no data", "storage_unavailable");
      return res.Body.transformToWebStream();
    },
  };
}

/** Uploads a file from this server's disk. */
export async function s3PutFile(key: string, path: string, size: number, contentType = "application/octet-stream"): Promise<void> {
  try {
    await s3().send(
      new PutObjectCommand({ Bucket: env.s3Bucket, Key: key, Body: createReadStream(path), ContentLength: size, ContentType: contentType }),
    );
  } catch (e) {
    throw storageError(e);
  }
}

export async function s3Delete(key: string): Promise<void> {
  try {
    await s3().send(new DeleteObjectCommand({ Bucket: env.s3Bucket, Key: key }));
  } catch (e) {
    if (!missing(e)) throw storageError(e);
  }
}

export type S3Object = { key: string; size: number; modified: Date | null };

/** Every object under a prefix (a "folder" in the bucket), in pages of 1,000. */
export async function* s3List(prefix: string): AsyncGenerator<S3Object> {
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: env.s3Bucket, Prefix: prefix, ContinuationToken: token }));
    for (const o of page.Contents ?? []) {
      if (o.Key && !o.Key.endsWith("/")) yield { key: o.Key, size: o.Size ?? 0, modified: o.LastModified ?? null };
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}
