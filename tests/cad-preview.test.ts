import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { cadPreviews, dibToPng, DibScanner, imageType } from "@/lib/server/cad-preview";
import { zipEntries, archivePreviews } from "@/lib/server/archive-preview";

const PNG_SIG = "89504e470d0a1a0a";

/** 24-bit bottom-up DIB, w×h, every pixel the same colour. */
function dib(w: number, h: number, [r, g, b]: number[]) {
  const stride = Math.floor((w * 24 + 31) / 32) * 4;
  const buf = Buffer.alloc(40 + stride * h);
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(w, 4);
  buf.writeInt32LE(h, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(24, 14);
  buf.writeUInt32LE(stride * h, 20);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) buf.set([b, g, r], 40 + y * stride + x * 3);
  return buf;
}

/** Minimal R2000-style DWG: header with image seeker at 0x0D, then the image section with one BMP. */
function dwgWithBmp(bmp: Buffer) {
  const sentinel = Buffer.from("1F256D07D43628289D57CA3F9D44102B", "hex");
  const at = 0x40;
  const dataStart = at + 16 + 5 + 9;
  const buf = Buffer.alloc(dataStart + bmp.length + 16);
  buf.write("AC1015", 0, "latin1");
  buf.writeUInt32LE(at, 0x0d);
  sentinel.copy(buf, at);
  buf.writeInt32LE(bmp.length + 14, at + 16);
  buf[at + 20] = 1; // one entry
  buf[at + 21] = 2; // BMP
  buf.writeInt32LE(dataStart, at + 22);
  buf.writeInt32LE(bmp.length, at + 26);
  bmp.copy(buf, dataStart);
  return buf;
}

/** Builds a zip in memory (deflate) and returns it with a range reader. */
function zip(files: Record<string, Buffer>) {
  const locals: Buffer[] = [];
  const cds: Buffer[] = [];
  let off = 0;
  for (const [name, data] of Object.entries(files)) {
    const comp = deflateRawSync(data);
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(n.length, 28);
    cd.writeUInt32LE(off, 42);
    locals.push(lh, n, comp);
    cds.push(cd, n);
    off += 30 + n.length + comp.length;
  }
  const cdBuf = Buffer.concat(cds);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(off, 16);
  const all = Buffer.concat([...locals, cdBuf, eocd]);
  const reads: [number, number][] = [];
  const read = async (s: number, e: number) => {
    reads.push([s, e]);
    return all.subarray(s, e + 1);
  };
  const stream = async (s: number, e: number) => new Blob([all.subarray(s, e + 1)]).stream() as ReadableStream<Uint8Array>;
  return { all, read, stream, reads };
}

describe("CAD previews", () => {
  it("converts a DIB to PNG", () => {
    const png = dibToPng(dib(80, 60, [10, 200, 30]))!;
    expect(png.subarray(0, 8).toString("hex")).toBe(PNG_SIG);
    expect(png.readUInt32BE(16)).toBe(80);
    expect(png.readUInt32BE(20)).toBe(60);
    expect(imageType(png)).toBe("image/png");
  });

  it("rejects malformed DIBs", () => {
    expect(dibToPng(Buffer.alloc(10))).toBeNull();
    const bad = dib(80, 60, [0, 0, 0]);
    bad.writeInt32LE(99999, 4); // width larger than data
    expect(dibToPng(bad)).toBeNull();
  });

  it("reads the BMP thumbnail of an older DWG", () => {
    const imgs = cadPreviews("plan.dwg", dwgWithBmp(dib(180, 84, [255, 255, 255])));
    expect(imgs).toHaveLength(1);
    expect(imgs[0].readUInt32BE(16)).toBe(180);
  });

  it("finds the largest embedded DIB across chunk boundaries", () => {
    const small = dib(64, 48, [1, 1, 1]);
    const big = dib(200, 120, [2, 2, 2]);
    const stream = Buffer.concat([Buffer.alloc(1000, 7), small, Buffer.alloc(333, 9), big, Buffer.alloc(50)]);
    const sc = new DibScanner();
    for (let i = 0; i < stream.length; i += 777) sc.push(stream.subarray(i, i + 777));
    expect(sc.best()!.readUInt32BE(16)).toBe(200);
  });
});

describe("archive previews", () => {
  it("lists a zip from its central directory without reading every entry", async () => {
    const z = zip({ "a/model.skp": Buffer.alloc(5000, 1), "notes.txt": Buffer.from("hi") });
    const entries = await zipEntries(z.all.length, z.read);
    expect(entries.map((e) => e.name)).toEqual(["a/model.skp", "notes.txt"]);
    expect(entries[0].usize).toBe(5000);
  });

  it("pulls previews out of entries (SketchUp PNG, 3ds Max DIB, images)", async () => {
    const png = dibToPng(dib(64, 48, [9, 9, 9]))!;
    const z = zip({
      "cabin.skp": Buffer.concat([Buffer.alloc(148, 0xff), png, Buffer.alloc(2000)]),
      "room.max": Buffer.concat([Buffer.alloc(4096, 3), dib(320, 200, [5, 5, 5]), Buffer.alloc(100)]),
      "render.png": png,
      "readme.txt": Buffer.from("x"),
    });
    const r = await archivePreviews(z.all.length, z.read, z.stream);
    expect(r.previews.map((p) => p.name)).toEqual(["cabin.skp", "room.max", "render.png"]);
    expect(r.previews[1].png.readUInt32BE(16)).toBe(320);
  });

  it("refuses entries that inflate past their declared size (zip bomb)", async () => {
    const z = zip({ "bomb.png": Buffer.alloc(80 * 1024 * 1024), "big.skp": Buffer.alloc(80 * 1024 * 1024) });
    // Make the central directory lie: both entries claim to be 100 bytes.
    const cdAt = z.all.readUInt32LE(z.all.length - 22 + 16);
    z.all.writeUInt32LE(100, cdAt + 24);
    z.all.writeUInt32LE(100, cdAt + 46 + "bomb.png".length + 24);
    const before = process.memoryUsage().arrayBuffers;
    const r = await archivePreviews(z.all.length, z.read, z.stream);
    expect(r.previews).toEqual([]);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(40 * 1024 * 1024);
  });

  it("rejects non-zip data", async () => {
    const buf = Buffer.alloc(100);
    await expect(zipEntries(buf.length, async (s, e) => buf.subarray(s, e + 1))).rejects.toThrow(/zip/);
  });
});
