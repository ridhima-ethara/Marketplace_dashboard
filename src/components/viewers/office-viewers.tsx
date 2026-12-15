"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { GridTable } from "./grid-table";
import { PARSE_LIMIT, TEXT_LIMIT, TruncationNote, ViewerError, ViewerLoading, sanitizeHtml, useFileBytes, type ViewerProps } from "./common";
import { cn } from "@/components/ui/primitives";

const TOO_BIG = "This file is too large to render in the browser. Download it to open locally.";

// ---- CSV / TSV ---------------------------------------------------------------
export function CsvViewer({ src, file }: ViewerProps) {
  const { data, error, loading, truncated } = useFileBytes(src, { range: TEXT_LIMIT * 4 });
  const [parsed, setParsed] = useState<{ header: string[]; rows: string[][]; errors: number } | null>(null);
  const [hasHeader, setHasHeader] = useState(true);

  useEffect(() => {
    if (!data) return;
    (async () => {
      const Papa = (await import("papaparse")).default;
      let text = new TextDecoder().decode(data).replace(/^﻿/, "");
      if (truncated) text = text.slice(0, text.lastIndexOf("\n")); // drop the partial last line
      const res = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimiter: file.name.toLowerCase().endsWith(".tsv") ? "\t" : "" });
      const all = res.data;
      const width = all.reduce((m, r) => Math.max(m, r.length), 0);
      setParsed({
        header: hasHeader && all[0] ? Array.from({ length: width }, (_, i) => all[0][i] ?? "") : Array.from({ length: width }, (_, i) => `Column ${i + 1}`),
        rows: hasHeader ? all.slice(1) : all,
        errors: res.errors.length,
      });
    })().catch(() => setParsed(null));
  }, [data, truncated, hasHeader, file.name]);

  if (error) return <ViewerError message={error} />;
  if (loading || !parsed) return <ViewerLoading label="Parsing CSV…" />;
  return (
    <div className="flex h-full flex-col">
      {truncated && <TruncationNote shown={TEXT_LIMIT * 4} total={file.size} />}
      <div className="flex items-center gap-4 border-b border-ink-200 bg-ink-50 px-3 py-1.5 text-[12px] text-ink-600">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> First row is header
        </label>
        {parsed.errors > 0 && <span className="text-amber-700">{parsed.errors} malformed row(s) shown as parsed</span>}
      </div>
      <div className="min-h-0 flex-1">
        <GridTable header={parsed.header} rows={parsed.rows} />
      </div>
    </div>
  );
}

// ---- XLSX / XLS / ODS / Google Sheets export -------------------------------
export function SpreadsheetViewer({ src, file }: ViewerProps) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const [book, setBook] = useState<{ names: string[]; sheets: Record<string, { header: string[]; rows: string[][]; range: string }> } | null>(null);
  const [active, setActive] = useState(0);
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    (async () => {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(data, { type: "array", cellDates: true, dense: true });
      const sheets: Record<string, { header: string[]; rows: string[][]; range: string }> = {};
      for (const name of wb.SheetNames) {
        const ws = wb.Sheets[name];
        const ref = ws["!ref"];
        if (!ref) {
          sheets[name] = { header: [], rows: [], range: "empty" };
          continue;
        }
        const r = XLSX.utils.decode_range(ref);
        const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: false });
        const header = Array.from({ length: r.e.c - r.s.c + 1 }, (_, i) => XLSX.utils.encode_col(r.s.c + i));
        sheets[name] = { header, rows, range: ref };
      }
      setBook({ names: wb.SheetNames, sheets });
    })().catch((e: Error) => setParseError(`Could not read this workbook: ${e.message}`));
  }, [data]);

  if (tooBig) return <ViewerError message={TOO_BIG} />;
  if (error || parseError) return <ViewerError message={error ?? parseError!} />;
  if (loading || !book) return <ViewerLoading label="Reading workbook…" />;
  const name = book.names[active];
  const sheet = book.sheets[name];
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <GridTable header={sheet.header} rows={sheet.rows} emptyLabel="This sheet is empty" />
      </div>
      <div className="flex items-center gap-1 overflow-x-auto border-t border-ink-200 bg-ink-50 px-2 py-1.5">
        {book.names.map((n, i) => (
          <button
            key={n}
            onClick={() => setActive(i)}
            className={cn(
              "whitespace-nowrap rounded-md px-3 py-1 text-[12.5px] font-medium",
              i === active ? "bg-white text-brand-800 shadow-card ring-1 ring-brand-200" : "text-ink-600 hover:bg-white",
            )}
          >
            {n}
          </button>
        ))}
        <span className="tnum ml-auto whitespace-nowrap pl-3 text-[12px] text-ink-500">
          {book.names.length} sheet{book.names.length === 1 ? "" : "s"} · range {sheet.range}
        </span>
      </div>
    </div>
  );
}

// ---- DOCX -----------------------------------------------------------------
export function DocxViewer({ src, file }: ViewerProps) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const [html, setHtml] = useState<string | null>(null);
  const [warnings, setWarnings] = useState(0);
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    (async () => {
      const mammoth = (await import("mammoth")).default;
      const res = await mammoth.convertToHtml({ arrayBuffer: data });
      setHtml(sanitizeHtml(res.value));
      setWarnings(res.messages.filter((m) => m.type === "warning").length);
    })().catch((e: Error) => setParseError(`Could not read this document: ${e.message}`));
  }, [data]);

  if (tooBig) return <ViewerError message={TOO_BIG} />;
  if (error || parseError) return <ViewerError message={error ?? parseError!} />;
  if (loading || html === null) return <ViewerLoading label="Rendering document…" />;
  return (
    <div className="flex h-full flex-col bg-ink-100">
      {warnings > 0 && (
        <div className="border-b border-ink-200 bg-white px-4 py-1.5 text-[12px] text-ink-500">
          Rendered from document structure. Some layout (headers, text boxes, exact fonts) may differ from Word.
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-4 md:p-8">
        <article className="doc-prose mx-auto max-w-[820px] rounded-sm bg-white px-8 py-10 shadow-pop md:px-14" dangerouslySetInnerHTML={{ __html: html || "<p><em>This document has no text content.</em></p>" }} />
      </div>
    </div>
  );
}

// ---- PPTX -----------------------------------------------------------------
type Previewer = {
  preview: (b: ArrayBuffer) => Promise<unknown>;
  slideCount: number;
  currentIndex: number;
  renderNextSlide: () => void;
  renderPreSlide: () => void;
  renderSingleSlide: (i: number) => void;
  destroy: () => void;
};

export function PptxViewer({ src, file }: ViewerProps) {
  const tooBig = file.size !== null && file.size > PARSE_LIMIT;
  const { data, error, loading } = useFileBytes(tooBig ? "" : src);
  const hostRef = useRef<HTMLDivElement>(null);
  const prevRef = useRef<Previewer | null>(null);
  const [state, setState] = useState<{ count: number; index: number } | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [width, setWidth] = useState(960);

  useEffect(() => {
    const el = hostRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, Math.min(1280, el.clientWidth - 48))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = useMemo(() => Math.round((width * 9) / 16), [width]);

  useEffect(() => {
    if (!data || !hostRef.current) return;
    let cancelled = false;
    (async () => {
      const { init } = await import("pptx-preview");
      hostRef.current!.innerHTML = "";
      const p = init(hostRef.current!, { width, height, mode: "slide" }) as unknown as Previewer;
      prevRef.current = p;
      await p.preview(data.slice(0));
      if (!cancelled) setState({ count: p.slideCount, index: p.currentIndex });
    })().catch((e: Error) => !cancelled && setParseError(`Could not read this presentation: ${e.message}`));
    return () => {
      cancelled = true;
      prevRef.current?.destroy?.();
      prevRef.current = null;
    };
  }, [data, width, height]);

  const step = (d: 1 | -1) => {
    const p = prevRef.current;
    if (!p) return;
    const next = Math.min(p.slideCount - 1, Math.max(0, p.currentIndex + d));
    p.renderSingleSlide(next);
    p.currentIndex = next;
    setState({ count: p.slideCount, index: next });
  };

  if (tooBig) return <ViewerError message={TOO_BIG} />;
  if (error || parseError) return <ViewerError message={error ?? parseError!} />;
  return (
    <div className="flex h-full flex-col bg-ink-100">
      <div className="flex items-center justify-center gap-3 border-b border-ink-200 bg-white px-3 py-2 text-[13px]">
        <button onClick={() => step(-1)} disabled={!state || state.index === 0} className="rounded-md p-1.5 hover:bg-ink-100 disabled:opacity-40" aria-label="Previous slide">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="tnum text-ink-700">{state ? `Slide ${state.index + 1} of ${state.count}` : "Loading slides…"}</span>
        <button onClick={() => step(1)} disabled={!state || state.index >= state.count - 1} className="rounded-md p-1.5 hover:bg-ink-100 disabled:opacity-40" aria-label="Next slide">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-6">
        {(loading || !state) && <ViewerLoading label="Rendering slides…" />}
        <div ref={hostRef} className="pptx-host mx-auto [&_.pptx-preview-wrapper-next]:hidden [&_.pptx-preview-wrapper-pre]:hidden [&_.pptx-preview-wrapper-pagination]:hidden" style={{ width }} />
      </div>
    </div>
  );
}
