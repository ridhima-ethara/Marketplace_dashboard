// Repair of Office files that were saved as text (bytes above 0x7F re-encoded as UTF-8).
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { isOfficeFile, repairTextMangledZip } from "@/lib/server/office-repair";

/** A minimal one-entry zip with a deflated (so high-byte) body. */
function zip(): Uint8Array {
  const name = Buffer.from("word/document.xml");
  const data = deflateRawSync(Buffer.from("<w:t>héllo wörld ".repeat(40)));
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, name, data, central, name, end]));
}

/** What the seller's redaction tool did: read bytes as Latin-1, write UTF-8. */
const mangle = (b: Uint8Array) => new Uint8Array(Buffer.from(Buffer.from(b).toString("latin1"), "utf8"));

describe("office repair", () => {
  it("restores a zip whose bytes were re-encoded as UTF-8", () => {
    const good = zip();
    const bad = mangle(good);
    expect(bad.length).toBeGreaterThan(good.length);
    expect(Buffer.from(repairTextMangledZip(bad)!)).toEqual(Buffer.from(good));
  });

  it("leaves intact zips and other files alone", () => {
    expect(repairTextMangledZip(zip())).toBeNull();
    expect(repairTextMangledZip(new Uint8Array(Buffer.from("plain text, not a zip at all........")))).toBeNull();
    expect(repairTextMangledZip(new Uint8Array(0))).toBeNull();
  });

  it("refuses when the result still is not a zip", () => {
    const bad = mangle(zip());
    const truncated = bad.slice(0, bad.length - 30); // end record cut off
    expect(repairTextMangledZip(truncated)).toBeNull();
  });

  it("knows which names are Office files", () => {
    expect(isOfficeFile("Cash Burn Report.xlsx")).toBe(true);
    expect(isOfficeFile("deck.PPTX")).toBe(true);
    expect(isOfficeFile("old.doc")).toBe(false);
    expect(isOfficeFile("notes.pdf")).toBe(false);
  });
});
