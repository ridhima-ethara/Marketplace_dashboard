import "server-only";

// Renders the top-left corner of a spreadsheet's first sheet as a small SVG
// "card" thumbnail. All cell text is XML-escaped; the SVG has no scripts or
// external references and is served with a sandbox CSP.

export const SHEET_THUMB_EXT = /\.(xlsx|xlsm|xls|ods|csv|tsv)$/i;

const ROWS = 11;
const COLS = 5;
const W = 480;
const H = 360;

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function clip(s: string, max: number) {
  const t = s.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

export async function sheetThumbnail(name: string, buf: Buffer): Promise<Buffer | null> {
  if (!SHEET_THUMB_EXT.test(name)) return null;
  const XLSX = await import("xlsx");
  let rows: unknown[][];
  let sheetName = "";
  try {
    const wb = XLSX.read(buf, { type: "buffer", sheetRows: ROWS + 1, cellDates: true, dense: true });
    sheetName = wb.SheetNames[0] ?? "";
    const ws = wb.Sheets[sheetName];
    if (!ws) return null;
    rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: "", raw: false });
  } catch {
    return null;
  }
  rows = rows.slice(0, ROWS);
  if (!rows.length) return null;
  const cols = Math.min(COLS, Math.max(...rows.map((r) => r.length)));
  if (!cols) return null;

  const gutter = 28;
  const top = 26;
  const rowH = (H - top) / ROWS;
  const colW = (W - gutter) / cols;
  const maxChars = Math.max(4, Math.floor(colW / 6.6));
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="ui-sans-serif,system-ui,Arial,sans-serif" font-size="11">`);
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  // Column letters header + row-number gutter
  out.push(`<rect width="${W}" height="${top}" fill="#f1f5f9"/><rect y="${top}" width="${gutter}" height="${H - top}" fill="#f8fafc"/>`);
  for (let c = 0; c < cols; c++) {
    const x = gutter + c * colW;
    out.push(`<text x="${x + colW / 2}" y="17" text-anchor="middle" fill="#64748b" font-size="10">${String.fromCharCode(65 + c)}</text>`);
  }
  // First data row styled as a header band
  out.push(`<rect x="${gutter}" y="${top}" width="${W - gutter}" height="${rowH}" fill="#ecfdf5"/>`);
  for (let r = 0; r < ROWS; r++) {
    const y = top + r * rowH;
    out.push(`<text x="${gutter / 2}" y="${y + rowH / 2 + 4}" text-anchor="middle" fill="#94a3b8" font-size="10">${r + 1}</text>`);
    const row = rows[r];
    if (!row) continue;
    for (let c = 0; c < cols; c++) {
      const v = row[c];
      const s = v == null ? "" : clip(String(v), maxChars);
      if (!s) continue;
      const numeric = /^-?[\d,.]+%?$/.test(s);
      const x = gutter + c * colW + (numeric ? colW - 6 : 6);
      const weight = r === 0 ? ` font-weight="600"` : "";
      const fill = r === 0 ? "#065f46" : "#1e293b";
      out.push(`<text x="${x}" y="${y + rowH / 2 + 4}"${numeric ? ` text-anchor="end"` : ""} fill="${fill}"${weight}>${esc(s)}</text>`);
    }
  }
  // Grid lines
  for (let r = 0; r <= ROWS; r++) out.push(`<line x1="0" x2="${W}" y1="${top + r * rowH}" y2="${top + r * rowH}" stroke="#e2e8f0"/>`);
  for (let c = 0; c <= cols; c++) out.push(`<line x1="${gutter + c * colW}" x2="${gutter + c * colW}" y1="0" y2="${H}" stroke="#e2e8f0"/>`);
  out.push(`<line x1="0" x2="${W}" y1="${top}" y2="${top}" stroke="#cbd5e1"/>`);
  if (sheetName) out.push(`<title>${esc(clip(sheetName, 60))}</title>`);
  out.push(`</svg>`);
  return Buffer.from(out.join(""), "utf8");
}
