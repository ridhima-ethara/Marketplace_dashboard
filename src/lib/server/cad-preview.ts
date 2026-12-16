import "server-only";
import { crc32, deflateSync, inflateRawSync, unzipSync } from "node:zlib";

/**
 * Preview images that CAD tools save inside their own files, so a drawing or
 * model can be shown without the authoring software:
 *  - SolidWorks (.sldprt / .sldasm / .slddrw, 2015+): a "PreviewPNG" stream,
 *    plus one image per drawing sheet. Sections are raw-deflate compressed.
 *  - FreeCAD (.fcstd): a zip with thumbnails/Thumbnail.png.
 *  - SketchUp (.skp): a PNG thumbnail near the start of the file.
 *  - 3ds Max (.max): a viewport DIB in the file's summary information.
 *  - AutoCAD (.dwg): the thumbnail in the file's image section, a BMP (R2000–2010)
 *    converted to PNG here, or a PNG (2013+).
 * Nothing is rendered or invented; if the file has no saved preview, there is none.
 */

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IEND = Buffer.from("IEND");

export const CAD_PREVIEW_EXT = new Set(["sldprt", "sldasm", "slddrw", "fcstd", "dwg", "skp", "max", "zip"]);

/** Largest uncompressed 3ds Max scene we'll stream through to find its thumbnail. */
/** Embedded preview images are small; anything inflating past this is refused. */
const PREVIEW_INFLATE_MAX = 32 * 1024 * 1024;

export const MAX_DIB_SCAN = 2 * 1024 * 1024 * 1024;

/** Content type of a preview image by its magic bytes. */
export function imageType(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "image/gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  return "image/png";
}

/** First complete PNG in a buffer (SketchUp stores its thumbnail near the start). */
export function firstPng(buf: Buffer): Buffer | null {
  return plainPngs(buf)[0] ?? null;
}

export function cadExt(name: string): string | null {
  const m = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return m && CAD_PREVIEW_EXT.has(m[1]) ? m[1] : null;
}

/** Plain PNGs stored inside the file (e.g. DWG thumbnails). */
function plainPngs(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let i = buf.indexOf(PNG);
  while (i >= 0 && out.length < 8) {
    const end = buf.indexOf(IEND, i);
    if (end < 0) break;
    out.push(buf.subarray(i, end + 8));
    i = buf.indexOf(PNG, end);
  }
  return out;
}

function pngChunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

/** Encodes RGB pixels (top-down rows) as a PNG. */
export function encodePng(w: number, h: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([PNG, pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}

/** Converts an uncompressed DIB (BITMAPINFOHEADER + palette + pixels, no file header) to PNG. */
export function dibToPng(dib: Buffer): Buffer | null {
  if (dib.length < 40) return null;
  const hdr = dib.readUInt32LE(0);
  if (hdr < 40 || hdr > 124) return null;
  const w = dib.readInt32LE(4);
  const rawH = dib.readInt32LE(8);
  const bpp = dib.readUInt16LE(14);
  const compression = dib.readUInt32LE(16);
  const h = Math.abs(rawH);
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || compression !== 0 || ![1, 4, 8, 24, 32].includes(bpp)) return null;
  const colors = bpp <= 8 ? dib.readUInt32LE(32) || 1 << bpp : 0;
  const palOff = hdr;
  const pxOff = palOff + colors * 4;
  const stride = Math.floor((w * bpp + 31) / 32) * 4;
  if (pxOff + stride * h > dib.length) return null;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const row = pxOff + (rawH > 0 ? h - 1 - y : y) * stride; // positive height = bottom-up
    for (let x = 0; x < w; x++) {
      let r: number, g: number, b: number;
      if (bpp >= 24) {
        const o = row + x * (bpp / 8);
        [b, g, r] = [dib[o], dib[o + 1], dib[o + 2]];
      } else {
        const bit = x * bpp;
        const idx = (dib[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1);
        const p = palOff + idx * 4;
        [b, g, r] = [dib[p], dib[p + 1], dib[p + 2]];
      }
      rgb.set([r, g, b], (y * w + x) * 3);
    }
  }
  return encodePng(w, h, rgb);
}

/** DWG image section: sentinel, then entries of (code, start, size). Code 2 = BMP, 6 = PNG. */
const DWG_IMAGE_SENTINEL = Buffer.from("1F256D07D43628289D57CA3F9D44102B", "hex");
function dwgThumbnails(buf: Buffer): Buffer[] {
  if (buf.length < 0x20 || !/^AC10\d\d/.test(buf.toString("latin1", 0, 6))) return plainPngs(buf);
  let i = buf.readUInt32LE(0x0d);
  if (!(i > 0 && i + 16 < buf.length && buf.subarray(i, i + 16).equals(DWG_IMAGE_SENTINEL))) i = buf.indexOf(DWG_IMAGE_SENTINEL);
  if (i < 0) return plainPngs(buf);
  const out: Buffer[] = [];
  const count = buf[i + 20];
  let o = i + 21;
  for (let k = 0; k < count && o + 9 <= buf.length; k++, o += 9) {
    const code = buf[o];
    const start = buf.readInt32LE(o + 1);
    const size = buf.readInt32LE(o + 5);
    if (start <= 0 || size <= 0 || start + size > buf.length) continue;
    const data = buf.subarray(start, start + size);
    if (code === 6 && data.subarray(0, 8).equals(PNG)) out.push(Buffer.from(data));
    else if (code === 2) {
      const png = dibToPng(data);
      if (png) out.push(png);
    }
  }
  return out.length ? out : plainPngs(buf);
}

/**
 * SolidWorks section headers start with 14 00 06 00 08 00; the compressed
 * data follows the header and the (byte-rotated) section name.
 */
function solidworksPngs(buf: Buffer): Buffer[] {
  const marker = Buffer.from([0x14, 0x00, 0x06, 0x00, 0x08, 0x00]);
  const out: Buffer[] = [];
  let i = buf.indexOf(marker);
  while (i >= 0) {
    const nameLen = buf.readUInt32LE(i + 22);
    const start = i + 26 + nameLen;
    if (nameLen > 0 && nameLen < 512 && start < buf.length) {
      const name = Buffer.from(buf.subarray(i + 26, start).map((c) => ((c << 4) | (c >> 4)) & 0xff)).toString("latin1");
      if (/preview|sheet|png/i.test(name)) {
        try {
          const data = inflateRawSync(buf.subarray(start), { finishFlush: 2, maxOutputLength: PREVIEW_INFLATE_MAX });
          if (data.subarray(0, 8).equals(PNG)) out.push(data);
        } catch {
          // Not a compressed image section.
        }
      }
    }
    i = buf.indexOf(marker, i + 6);
  }
  return out;
}

/** Minimal zip reader for the FreeCAD thumbnail. */
function fcstdThumbnail(buf: Buffer): Buffer[] {
  const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  let i = buf.indexOf(sig);
  while (i >= 0) {
    const method = buf.readUInt16LE(i + 8);
    const csize = buf.readUInt32LE(i + 18);
    const nlen = buf.readUInt16LE(i + 26);
    const xlen = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nlen).toString("utf8");
    const dataStart = i + 30 + nlen + xlen;
    if (/thumbnail\.png$/i.test(name) && csize > 0) {
      const raw = buf.subarray(dataStart, dataStart + csize);
      try {
        const opts = { maxOutputLength: PREVIEW_INFLATE_MAX };
        return [method === 8 ? inflateRawSync(raw, opts) : method === 0 ? Buffer.from(raw) : unzipSync(raw, opts)];
      } catch {
        return [];
      }
    }
    i = buf.indexOf(sig, dataStart + Math.max(csize, 0));
  }
  return [];
}

/** All preview images saved in a CAD file, best first (drawing sheets before the small model preview). */
export function cadPreviews(name: string, buf: Buffer): Buffer[] {
  const ext = cadExt(name);
  if (!ext) return [];
  // FreeCAD saved headless writes a blank, single-colour thumbnail (well under 2 KB): skip it.
  if (ext === "fcstd") return fcstdThumbnail(buf).filter((b) => b.length > 2048);
  if (ext === "dwg") return dwgThumbnails(buf);
  if (ext === "skp") return plainPngs(buf).slice(0, 1);
  if (ext === "max") {
    const sc = new DibScanner();
    sc.push(buf);
    const png = sc.best();
    return png ? [png] : [];
  }
  if (ext === "zip") return []; // handled by archive-preview (range reads)
  const imgs = solidworksPngs(buf);
  // Largest first: sheets are usually bigger than the generic preview.
  return imgs.sort((a, b) => b.length - a.length).slice(0, 12);
}

/**
 * Finds uncompressed 24/32-bit DIBs (BITMAPINFOHEADER + pixels) in a byte
 * stream of any length, keeping only a small window in memory.
 */
export class DibScanner {
  private carry = Buffer.alloc(0);
  private pending: { need: number; parts: Buffer[]; got: number; area: number } | null = null;
  private found: { area: number; dib: Buffer } | null = null;

  push(chunk: Buffer) {
    let buf = chunk;
    if (this.pending) {
      const p = this.pending;
      const take = buf.subarray(0, p.need - p.got);
      p.parts.push(take);
      p.got += take.length;
      if (p.got < p.need) return;
      this.keep(Buffer.concat(p.parts), p.area);
      this.pending = null;
      buf = buf.subarray(take.length);
    }
    const data = this.carry.length ? Buffer.concat([this.carry, buf]) : buf;
    let i = data.indexOf(HDR);
    while (i >= 0 && i + 40 <= data.length) {
      const c = candidate(data, i);
      if (c) {
        const need = 40 + c.bytes;
        if (i + need <= data.length) this.keep(Buffer.from(data.subarray(i, i + need)), c.area);
        else {
          const first = Buffer.from(data.subarray(i));
          this.pending = { need, parts: [first], got: first.length, area: c.area };
          this.carry = Buffer.alloc(0);
          return;
        }
      }
      i = data.indexOf(HDR, i + 4);
    }
    this.carry = Buffer.from(data.subarray(Math.max(0, data.length - 39)));
  }

  private keep(dib: Buffer, area: number) {
    if (!this.found || area >= this.found.area) this.found = { area, dib };
  }

  best(): Buffer | null {
    return this.found ? dibToPng(this.found.dib) : null;
  }
}

const HDR = Buffer.from([0x28, 0, 0, 0]);
function candidate(b: Buffer, i: number): { bytes: number; area: number } | null {
  const w = b.readInt32LE(i + 4);
  const h = Math.abs(b.readInt32LE(i + 8));
  const planes = b.readUInt16LE(i + 12);
  const bpp = b.readUInt16LE(i + 14);
  const comp = b.readUInt32LE(i + 16);
  const isz = b.readUInt32LE(i + 20);
  if (planes !== 1 || comp !== 0 || (bpp !== 24 && bpp !== 32)) return null;
  if (w < 64 || h < 48 || w > 2048 || h > 2048) return null;
  const bytes = Math.floor((w * bpp + 31) / 32) * 4 * h;
  if (isz !== 0 && isz !== bytes) return null;
  if (b.readUInt32LE(i + 32) !== 0) return null; // no palette for true-colour
  return { bytes, area: w * h };
}
