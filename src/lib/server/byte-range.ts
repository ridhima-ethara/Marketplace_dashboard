/** Answering HTTP Range requests the same way for every place files live. */

export type RangeResult = { status: 200 | 206 | 416; start: number; end: number; size: number; body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null };

/**
 * Largest chunk answered to an open-ended Range request (e.g. a video's
 * `bytes=0-`). Answering with a sized buffer keeps Content-Length on the
 * response, which browsers' media players need; they ask for the next chunk.
 */
export const RANGE_CHUNK = 8 * 1024 * 1024;

/**
 * Which bytes to send for a single `bytes=` Range on a file of `size` bytes.
 * Open-ended and large ranges are cut to RANGE_CHUNK; an unsatisfiable one is 416.
 */
export function planRange(rangeHeader: string | null, size: number): { status: 200 | 206 | 416; start: number; end: number } {
  let start = 0;
  let end = size - 1;
  const m = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return { status: 200, start, end };
  if (m[1]) {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  } else {
    start = Math.max(0, size - Number(m[2]));
  }
  if (start > end || start >= size) return { status: 416, start: 0, end: 0 };
  return { status: 206, start, end: Math.min(end, start + RANGE_CHUNK - 1) };
}
