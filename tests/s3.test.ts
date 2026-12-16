import { describe, expect, it } from "vitest";
import { planRange, RANGE_CHUNK } from "@/lib/server/byte-range";
import { datasetFileKey, sampleKey } from "@/lib/server/s3";

describe("planRange", () => {
  const size = 20 * 1024 * 1024;

  it("sends the whole file when there is no range", () => {
    expect(planRange(null, size)).toEqual({ status: 200, start: 0, end: size - 1 });
    expect(planRange("items=0-1", size)).toEqual({ status: 200, start: 0, end: size - 1 });
  });

  it("cuts an open range to one chunk, as media players expect", () => {
    expect(planRange("bytes=0-", size)).toEqual({ status: 206, start: 0, end: RANGE_CHUNK - 1 });
    expect(planRange("bytes=100-199", size)).toEqual({ status: 206, start: 100, end: 199 });
  });

  it("serves a suffix range from the end", () => {
    expect(planRange("bytes=-500", size)).toEqual({ status: 206, start: size - 500, end: size - 1 });
  });

  it("clamps the end and refuses ranges past the file", () => {
    expect(planRange(`bytes=${size - 10}-${size + 999}`, size)).toEqual({ status: 206, start: size - 10, end: size - 1 });
    expect(planRange(`bytes=${size}-`, size).status).toBe(416);
    expect(planRange("bytes=50-10", size).status).toBe(416);
  });
});

describe("S3 keys", () => {
  it("puts a dataset file under its source folder", () => {
    expect(datasetFileKey("catalogue/CAD", "Automotive/I_Section/3W_I_Section.SLDPRT")).toBe("catalogue/CAD/Automotive/I_Section/3W_I_Section.SLDPRT");
    expect(datasetFileKey("catalogue/Call-centre Audio/", "a b.mp3")).toBe("catalogue/Call-centre Audio/a b.mp3");
  });

  it("refuses paths that could step outside the folder", () => {
    for (const bad of ["", "/etc/passwd", "../other/x", "a/../../b", "a//b", "a/./b"]) {
      expect(() => datasetFileKey("catalogue/CAD", bad)).toThrow();
    }
  });

  it("stores samples by content hash", () => {
    const sha = "ab".repeat(32);
    expect(sampleKey(sha)).toBe(`samples/ab/ab/${sha}`);
    expect(() => sampleKey("../x")).toThrow();
  });
});
