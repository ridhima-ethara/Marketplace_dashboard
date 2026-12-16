"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChevronLeft, ChevronRight, Maximize2, Search, ZoomIn, ZoomOut, X } from "lucide-react";
type PDFDocumentProxy = Awaited<ReturnType<typeof import("pdfjs-dist").getDocument>["promise"]>;
import { Toolbar, ToolButton, ViewerError, ViewerLoading, requestFullscreen, type ViewerProps } from "./common";

type Hit = { page: number; snippet: string };

export default function PdfViewer({ src }: ViewerProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [pageInput, setPageInput] = useState("1");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textCache = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
      // Range requests let large PDFs open before they fully download.
      const t = pdfjs.getDocument({ url: src, withCredentials: true, disableAutoFetch: true, rangeChunkSize: 1 << 20 });
      task = t;
      const loaded = await t.promise;
      if (cancelled) return;
      textCache.current.clear();
      setDoc(loaded);
      setPage(1);
    })().catch((e: Error) => !cancelled && setError(e?.message?.includes("Unexpected server response") ? "The file could not be fetched from Google Drive." : (e?.message ?? "Could not open PDF")));
    return () => {
      cancelled = true;
      task?.destroy();
    };
  }, [src]);

  useEffect(() => {
    if (!doc || !canvasRef.current) return;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let cancelled = false;
    (async () => {
      const p = await doc.getPage(page);
      if (cancelled) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = p.getViewport({ scale: scale * dpr });
      const canvas = canvasRef.current!;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = `${viewport.width / dpr}px`;
      canvas.style.height = `${viewport.height / dpr}px`;
      task = p.render({ canvas, viewport });
      await task.promise;
    })().catch((e: Error) => {
      if (e?.name !== "RenderingCancelledException" && !cancelled) setError(e.message);
    });
    setPageInput(String(page));
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, page, scale]);

  // Open at the width of the panel so wide drawings are not cropped.
  const fitWidth = useCallback(async () => {
    if (!doc || !scrollRef.current) return;
    const p = await doc.getPage(page);
    const natural = p.getViewport({ scale: 1 }).width;
    const avail = scrollRef.current.clientWidth - 32;
    if (natural > 0 && avail > 0) setScale(Math.min(3, Math.max(0.4, +(avail / natural).toFixed(2))));
  }, [doc, page]);

  useEffect(() => {
    // Only on open: later page turns keep the zoom the viewer chose.
    if (doc) fitWidth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const go = useCallback((p: number) => doc && setPage(Math.min(doc.numPages, Math.max(1, p))), [doc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "PageDown") go(page + 1);
      if (e.key === "PageUp") go(page - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, page]);

  async function runSearch() {
    if (!doc || !query.trim()) return setHits(null);
    setSearching(true);
    const q = query.trim().toLowerCase();
    const out: Hit[] = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        let text = textCache.current.get(i);
        if (text === undefined) {
          const tc = await (await doc.getPage(i)).getTextContent();
          text = tc.items.map((it) => ("str" in it ? it.str : "")).join(" ");
          textCache.current.set(i, text);
        }
        const idx = text.toLowerCase().indexOf(q);
        if (idx !== -1) out.push({ page: i, snippet: text.slice(Math.max(0, idx - 40), idx + q.length + 60) });
      }
    } catch {
      // A page that can't be read just ends the search with what was found.
    } finally {
      setSearching(false);
    }
    setHits(out);
    if (out[0]) go(out[0].page);
  }

  if (error) return <ViewerError message={error} />;
  if (!doc) return <ViewerLoading label="Opening PDF…" />;

  return (
    <div ref={hostRef} className="flex h-full flex-col bg-ink-100">
      <Toolbar>
        <ToolButton title="Previous page" onClick={() => go(page - 1)} disabled={page <= 1}>
          <ChevronLeft className="h-4 w-4" />
        </ToolButton>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(Number(pageInput) || 1);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
            className="tnum h-8 w-12 rounded-md border border-ink-200 text-center text-[13px]"
            aria-label="Page number"
          />
          <span className="tnum text-ink-500">of {doc.numPages}</span>
        </form>
        <ToolButton title="Next page" onClick={() => go(page + 1)} disabled={page >= doc.numPages}>
          <ChevronRight className="h-4 w-4" />
        </ToolButton>
        <span className="mx-1 h-5 w-px bg-ink-200" />
        <ToolButton title="Zoom out" onClick={() => setScale((s) => Math.max(0.4, +(s - 0.2).toFixed(2)))}>
          <ZoomOut className="h-4 w-4" />
        </ToolButton>
        <span className="tnum w-12 text-center text-ink-600">{Math.round(scale * 100)}%</span>
        <ToolButton title="Zoom in" onClick={() => setScale((s) => Math.min(4, +(s + 0.2).toFixed(2)))}>
          <ZoomIn className="h-4 w-4" />
        </ToolButton>
        <ToolButton title="Fit to width" onClick={() => fitWidth()}>
          <ArrowLeftRight className="h-4 w-4" />
        </ToolButton>
        <ToolButton title="Full screen" onClick={() => requestFullscreen(hostRef.current)}>
          <Maximize2 className="h-4 w-4" />
        </ToolButton>
        <form
          className="ml-auto flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            runSearch();
          }}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search in document"
              className="h-8 w-48 rounded-md border border-ink-200 pl-7 pr-2 text-[13px]"
            />
          </div>
          {hits && (
            <ToolButton title="Clear search" onClick={() => (setHits(null), setQuery(""))}>
              <X className="h-4 w-4" />
            </ToolButton>
          )}
        </form>
      </Toolbar>
      {(hits || searching) && (
        <div className="max-h-36 overflow-auto border-b border-ink-200 bg-white px-3 py-2 text-[12.5px]">
          {searching ? (
            <span className="text-ink-500">Searching {doc.numPages} pages…</span>
          ) : hits!.length === 0 ? (
            <span className="text-ink-500">No matches for “{query}”.</span>
          ) : (
            <>
              <div className="mb-1 text-ink-500">
                {hits!.length} page{hits!.length === 1 ? "" : "s"} match
              </div>
              <ul className="space-y-0.5">
                {hits!.map((h) => (
                  <li key={h.page}>
                    <button onClick={() => go(h.page)} className={`w-full truncate rounded px-1.5 py-0.5 text-left hover:bg-ink-50 ${h.page === page ? "bg-brand-50" : ""}`}>
                      <span className="tnum mr-2 font-semibold text-ink-900">p. {h.page}</span>
                      <span className="text-ink-600">…{h.snippet}…</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <div ref={scrollRef} className="flex-1 overflow-auto p-4">
        <canvas ref={canvasRef} className="mx-auto block bg-white shadow-pop" />
      </div>
    </div>
  );
}
