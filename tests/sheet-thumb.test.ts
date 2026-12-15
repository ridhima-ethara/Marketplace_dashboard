import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { sheetThumbnail } from "@/lib/server/sheet-thumb";

function xlsx(rows: unknown[][]) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Data");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

describe("spreadsheet card thumbnail", () => {
  it("renders the first rows as an SVG grid", async () => {
    const svg = (await sheetThumbnail("book.xlsx", xlsx([["Name", "Count"], ["alpha", 12], ["beta", 7]])))!.toString();
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(">Name<");
    expect(svg).toContain(">12<");
  });

  it("escapes cell text so it can't inject markup", async () => {
    const svg = (await sheetThumbnail("x.xlsx", xlsx([['<script>alert(1)</script>', '"><image href=x>']])))!.toString();
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<image");
    expect(svg).toContain("&lt;script&gt;");
  });

  it("ignores non-spreadsheets and empty sheets", async () => {
    expect(await sheetThumbnail("a.pdf", Buffer.from("x"))).toBeNull();
    expect(await sheetThumbnail("e.xlsx", xlsx([]))).toBeNull();
  });
});
