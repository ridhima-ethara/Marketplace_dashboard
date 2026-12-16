import "server-only";
import { constants as zlibConstants, createInflateRaw, inflateRawSync } from "node:zlib";
import { Readable } from "node:stream";
import { cadPreviews, DibScanner, firstPng, MAX_DIB_SCAN } from "./cad-preview";

/**
 * Previews for .zip archives without downloading them whole: the central
 * directory (file list) is read with HTTP range requests, then only the entries
 * that carry a saved preview are fetched (SketchUp: a PNG at the start of the
 * file; 3ds Max: a viewport DIB near the end; images; SolidWorks/DWG/FreeCAD).
 * Nothing is rendered or invented.
 */

export type ZipEntry = { name: string; method: number; csize: number; usize: number; offset: number; dir: boolean };
export type RangeRead = (start: number, end: number) => Promise<Buffer>;
export type RangeStream = (start: number, end: number) => Promise<ReadableStream<Uint8Array>>;

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

export async function zipEntries(size: number, read: RangeRead): Promise<ZipEntry[]> {
  const tailLen = Math.min(size, 65_557);
  const tail = await read(size - tailLen, size - 1);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD) { e = i; break; }
  if (e < 0) throw new Error("Not a zip archive");
  let count = tail.readUInt16LE(e + 10);
  let cdSize = tail.readUInt32LE(e + 12);
  let cdOff = tail.readUInt32LE(e + 16);
  if (cdOff === 0xffffffff || cdSize === 0xffffffff || count === 0xffff) {
    // ZIP64: the locator sits just before the EOCD record.
    const loc = e - 20;
    if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error("Unsupported ZIP64 layout");
    const z64Off = Number(tail.readBigUInt64LE(loc + 8));
    const z = await read(z64Off, z64Off + 55);
    count = Number(z.readBigUInt64LE(32));
    cdSize = Number(z.readBigUInt64LE(40));
    cdOff = Number(z.readBigUInt64LE(48));
  }
  if (cdSize > 32 * 1024 * 1024) throw new Error("Archive index is too large");
  const cd = await read(cdOff, cdOff + cdSize - 1);
  const out: ZipEntry[] = [];
  let o = 0;
  while (o + 46 <= cd.length && cd.readUInt32LE(o) === CEN && out.length < 20_000) {
    const flags = cd.readUInt16LE(o + 8);
    const method = cd.readUInt16LE(o + 10);
    let csize = cd.readUInt32LE(o + 20);
    let usize = cd.readUInt32LE(o + 24);
    const nl = cd.readUInt16LE(o + 28);
    const xl = cd.readUInt16LE(o + 30);
    const cl = cd.readUInt16LE(o + 32);
    let offset = cd.readUInt32LE(o + 42);
    const name = cd.toString(flags & 0x800 ? "utf8" : "latin1", o + 46, o + 46 + nl);
    // ZIP64 extra field carries the real 64-bit values.
    let x = o + 46 + nl;
    const xEnd = x + xl;
    while (x + 4 <= xEnd) {
      const id = cd.readUInt16LE(x);
      const len = cd.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let p = x + 4;
        if (usize === 0xffffffff) { usize = Number(cd.readBigUInt64LE(p)); p += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(p)); p += 8; }
        if (offset === 0xffffffff) offset = Number(cd.readBigUInt64LE(p));
      }
      x += 4 + len;
    }
    out.push({ name, method, csize, usize, offset, dir: name.endsWith("/") });
    o += 46 + nl + xl + cl;
  }
  return out;
}

async function dataStart(e: ZipEntry, read: RangeRead): Promise<number> {
  const h = await read(e.offset, e.offset + 29);
  if (h.readUInt32LE(0) !== LOC) throw new Error("Bad local header");
  return e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
}

function extOf(name: string) {
  return (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "");
}

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);
const SMALL_CAD = new Set(["sldprt", "sldasm", "slddrw", "dwg", "fcstd"]);

/** Largest entry inflated into memory in one go (zip bombs claim small sizes and inflate huge). */
const WHOLE_MAX = 64 * 1024 * 1024;

/** Inflates until `want` bytes are out, then stops, however much the data would expand. */
function inflateHead(raw: Buffer, want: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const inf = createInflateRaw({ finishFlush: zlibConstants.Z_SYNC_FLUSH });
    const chunks: Buffer[] = [];
    let got = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      inf.destroy();
      resolve(Buffer.concat(chunks));
    };
    inf.on("data", (c: Buffer) => {
      chunks.push(c);
      got += c.length;
      if (got >= want) finish();
    });
    inf.on("end", finish);
    inf.on("error", (err) => (got > 0 ? finish() : done || reject(err)));
    inf.end(raw);
  });
}

/** Inflates the first `want` bytes of an entry (only enough compressed data is fetched). */
async function entryHead(e: ZipEntry, read: RangeRead, want: number): Promise<Buffer> {
  const start = await dataStart(e, read);
  if (e.method === 0) return read(start, start + Math.min(want, e.csize) - 1);
  if (e.method !== 8) throw new Error("Unsupported compression");
  const take = Math.min(e.csize, Math.max(want * 2, 1 << 20));
  return inflateHead(await read(start, start + take - 1), want);
}

/** A whole entry, refused if it claims or turns out to be over `max` bytes. */
async function entryWhole(e: ZipEntry, read: RangeRead, max = WHOLE_MAX): Promise<Buffer> {
  if (e.usize > max || (e.method === 0 && e.csize > max)) throw new Error("Entry too large to preview");
  const start = await dataStart(e, read);
  const raw = await read(start, start + e.csize - 1);
  // Never trust the declared size: stop at the cap whatever the data says.
  return e.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.min(max, Math.max(e.usize, 1)) });
}

/** Streams an entry through inflate and keeps the best embedded DIB (3ds Max thumbnail). */
async function entryDibScan(e: ZipEntry, read: RangeRead, stream: RangeStream): Promise<Buffer | null> {
  const start = await dataStart(e, read);
  const body = await stream(start, start + e.csize - 1);
  const src = Readable.fromWeb(body as never);
  const scanner = new DibScanner();
  const it = e.method === 0 ? src : src.pipe(createInflateRaw());
  let seen = 0;
  for await (const chunk of it) {
    seen += (chunk as Buffer).length;
    // The declared size was checked; this stops data that inflates past it.
    if (seen > MAX_DIB_SCAN) {
      src.destroy();
      break;
    }
    scanner.push(chunk as Buffer);
  }
  return scanner.best();
}

export type ArchivePreview = { name: string; png: Buffer };

export async function archivePreviews(size: number, read: RangeRead, stream: RangeStream, limit = 12): Promise<{ entries: ZipEntry[]; previews: ArchivePreview[] }> {
  const entries = await zipEntries(size, read);
  const previews: ArchivePreview[] = [];
  const files = entries.filter((e) => !e.dir && !/(^|\/)(__MACOSX|\.)/.test(e.name));
  for (const e of files) {
    if (previews.length >= limit) break;
    const ext = extOf(e.name);
    try {
      if (IMAGE_EXT.has(ext)) {
        previews.push({ name: e.name, png: await entryWhole(e, read, 25 * 1024 * 1024) });
      } else if (ext === "skp") {
        const png = firstPng(await entryHead(e, read, 2 * 1024 * 1024));
        if (png) previews.push({ name: e.name, png });
      } else if (ext === "max" && e.usize <= MAX_DIB_SCAN) {
        const png = await entryDibScan(e, read, stream);
        if (png) previews.push({ name: e.name, png });
      } else if (SMALL_CAD.has(ext) && e.usize <= 60 * 1024 * 1024) {
        for (const png of cadPreviews(e.name, await entryWhole(e, read)).slice(0, 4)) previews.push({ name: e.name, png });
      }
    } catch {
      // An unreadable entry just has no preview.
    }
  }
  return { entries, previews };
}
