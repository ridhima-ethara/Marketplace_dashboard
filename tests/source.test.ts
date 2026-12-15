import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { parseCsv } from "@/lib/server/source";
import { isDropped, splitReferences, isNonReference } from "@/lib/shared/source-schema";
import { extractDriveId } from "@/lib/server/google/drive";
import { linksPerLine } from "@/lib/server/google/sheet-sync";
import { previewKind } from "@/lib/shared/file-types";

const CSV_PATH = "data/source/Ethara Data Sourcing Pipeline Tracker - Pipeline.csv";
const text = readFileSync(CSV_PATH, "utf8");

describe("source CSV", () => {
  const { records, report } = parseCsv(text);

  it("loads all 14 records with unique Lead IDs and no errors", () => {
    expect(report.ok).toBe(true);
    expect(report.recordCount).toBe(14);
    expect(report.uniqueIds).toBe(14);
    expect(report.issues.filter((i) => i.level === "error")).toEqual([]);
  });

  it("finds exactly 5 Dropped and 9 active records", () => {
    expect(report.droppedCount).toBe(5);
    expect(report.activeCount).toBe(9);
    expect(records.filter((r) => isDropped(r.stage)).map((r) => r.id)).toEqual(["L-005", "L-006", "L-007", "L-012", "L-013"]);
  });

  it("preserves every field value verbatim (compared with an independent parse)", () => {
    const raw = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true }).data;
    for (const [i, row] of raw.entries()) {
      expect(records[i].id).toBe(row["ID"]);
      expect(records[i].company).toBe(row["Lead / company"]);
      expect(records[i].total_volume).toBe(row["Total volume"] || null);
      expect(records[i].qc_status).toBe(row["QC status"] || null);
      expect(records[i].remarks).toBe(row["Remarks"] || null);
      expect(records[i].risks_notes).toBe(row["Risks / notes"] || null);
    }
  });

  it("treats empty cells as not provided (null), never as zero", () => {
    const l002 = records.find((r) => r.id === "L-002")!;
    expect(l002.sample_qc_report).toBeNull();
  });

  it("keeps multi-line sample references and splits them only on line breaks", () => {
    const l003 = records.find((r) => r.id === "L-003")!;
    expect(splitReferences(l003.samples_link)).toEqual(["CD_02_03_04", "Infra_Consulting_01", "Logistics_63", "Fintech_49", "Manu_ERP_20", "Fintech_60"]);
    const l006 = records.find((r) => r.id === "L-006")!;
    expect(splitReferences(l006.samples_link)).toEqual(["Radiology Samples (CT, MRI, X-Ray)"]);
  });

  it("rejects duplicate Lead IDs and missing columns", () => {
    const dup = parseCsv(text.replace("L-002,", "L-001,"));
    expect(dup.report.ok).toBe(false);
    expect(dup.report.issues.some((i) => i.message.includes("Duplicate Lead ID L-001"))).toBe(true);
    const missing = parseCsv(text.replace("QC status,", "QC grade,"));
    expect(missing.report.ok).toBe(false);
    expect(missing.report.issues.some((i) => i.message.includes('Missing column "QC status"'))).toBe(true);
  });

  it("recognises descriptions that say no resource exists", () => {
    expect(isNonReference("None yet (broker sent catalogue PDFs only)")).toBe(true);
    expect(isNonReference("Not proceeding")).toBe(true);
    expect(isNonReference("Data NA")).toBe(true);
    expect(isNonReference("Prysm samples folder")).toBe(false);
  });
});

describe("Drive reference resolution", () => {
  it("extracts IDs only from genuine Drive URLs", () => {
    expect(extractDriveId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345?usp=sharing")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz012345");
    expect(extractDriveId("https://drive.google.com/file/d/1ZYXwvuTSRqpoNMLkjihgFEdcba987654/view")).toBe("1ZYXwvuTSRqpoNMLkjihgFEdcba987654");
    expect(extractDriveId("https://docs.google.com/document/d/1Q2w3E4r5T6y7U8i9O0pAsDfGhJkLzXcV/edit")).toBe("1Q2w3E4r5T6y7U8i9O0pAsDfGhJkLzXcV");
    expect(extractDriveId("https://drive.google.com/open?id=1abcdefghijklmnopqrstuv")).toBe("1abcdefghijklmnopqrstuv");
    // Folder descriptions are not IDs.
    expect(extractDriveId("Prysm samples folder")).toBeNull();
    expect(extractDriveId("CD_02_03_04")).toBeNull();
    expect(extractDriveId("https://example.com/folders/abc")).toBeNull();
  });

  it("assigns rich-text hyperlinks to the right line of a multi-line cell", () => {
    const cell = {
      formattedValue: "Arabic\nBengali\nHindi",
      textFormatRuns: [
        { startIndex: 0, format: { link: { uri: "https://drive.google.com/drive/folders/AAA" } } },
        { startIndex: 6, format: {} },
        { startIndex: 15, format: { link: { uri: "https://drive.google.com/drive/folders/CCC" } } },
      ],
    };
    expect(linksPerLine(cell)).toEqual([
      { label: "Arabic", url: "https://drive.google.com/drive/folders/AAA" },
      { label: "Hindi", url: "https://drive.google.com/drive/folders/CCC" },
    ]);
  });
});

describe("preview routing", () => {
  it.each([
    ["scan.JPG", "image/jpeg", "image"],
    ["page.tif", "image/tiff", "tiff"],
    ["report.pdf", "application/pdf", "pdf"],
    ["data.csv", "text/csv", "csv"],
    ["calls.jsonl", "application/octet-stream", "json"],
    ["notes.md", "text/markdown", "markdown"],
    ["server.log", "text/plain", "text"],
    ["brief.docx", "application/octet-stream", "docx"],
    ["book.xlsx", "application/octet-stream", "spreadsheet"],
    ["deck.pptx", "application/octet-stream", "pptx"],
    ["call.wav", "audio/wav", "audio"],
    ["clip.mov", "video/quicktime", "video"],
    ["part.STEP", "application/octet-stream", "step"],
    ["mesh.stl", "model/stl", "stl"],
    ["scene.glb", "model/gltf-binary", "gltf"],
    ["IM0001.dcm", "application/dicom", "dicom"],
    ["Doc", "application/vnd.google-apps.document", "pdf"],
    ["asm.SLDASM", "application/octet-stream", "cad"],
    ["sheet.SLDDRW", "application/octet-stream", "cad"],
    ["bracket.FCStd", "application/octet-stream", "cad"],
    ["plan.dwg", "image/vnd.dwg", "cad"],
    ["thread.eml", "message/rfc822", "email"],
    ["model.skp", "application/octet-stream", "cad"],
    ["scene.max", "application/octet-stream", "cad"],
    ["Living Room.zip", "application/zip", "archive"],
    ["head_cam_depth.mkv", "video/matroska", "video"],
    ["archive.rar", "application/octet-stream", "unsupported"],
  ])("%s → %s", (name, mime, kind) => {
    expect(previewKind(name, mime)).toBe(kind);
  });
});
