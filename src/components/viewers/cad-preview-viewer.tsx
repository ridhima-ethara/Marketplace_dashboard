"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, FileArchive, Maximize2 } from "lucide-react";
import { Toolbar, ToolButton, ViewerLoading, requestFullscreen, type ViewerProps } from "./common";
import { extOf } from "@/lib/shared/file-types";
import { formatBytes } from "@/lib/shared/format";

const KIND: Record<string, string> = {
  sldprt: "SolidWorks part",
  sldasm: "SolidWorks assembly",
  slddrw: "SolidWorks drawing",
  fcstd: "FreeCAD model",
  dwg: "AutoCAD drawing",
  skp: "SketchUp model",
  max: "3ds Max scene",
  zip: "Archive",
};

type Manifest = { count: number; labels?: string[]; entries?: { name: string; size: number }[] };

function baseName(p: string) {
  return p.split("/").filter(Boolean).pop() ?? p;
}

/**
 * Shows the preview images a CAD tool saved inside the file (model view, and
 * each sheet for drawings). The geometry itself isn't re-rendered.
 */
export default function CadPreviewViewer({ src, file, fallback }: ViewerProps & { fallback: React.ReactNode }) {
  const base = src.includes("?") ? `${src}&` : `${src}?`;
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [page, setPage] = useState(0);
  const [host, setHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${base}mode=cad&count=1`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { count: 0 }))
      .then((j: Manifest) => !cancelled && setManifest(j))
      .catch(() => !cancelled && setManifest({ count: 0 }));
    return () => {
      cancelled = true;
    };
  }, [base]);

  const ext = extOf(file.name);
  if (manifest === null)
    return <ViewerLoading label={ext === "zip" || ext === "max" ? "Reading the archive and the previews saved in it… (large files take a moment the first time)" : "Reading the preview saved in this file…"} />;
  const { count, labels = [], entries } = manifest;
  if (count === 0 && !entries?.length) return <>{fallback}</>;
  const kind = KIND[ext] ?? "CAD file";
  const label = labels[page] && labels[page] !== file.name ? baseName(labels[page]) : null;

  return (
    <div ref={setHost} className="flex h-full flex-col bg-ink-50">
      <Toolbar>
        <span className="text-[12.5px] font-medium text-ink-700">{kind}</span>
        <span className="truncate text-[12px] text-ink-500">
          {count === 0
            ? `${entries?.length ?? 0} file${entries?.length === 1 ? "" : "s"} · no previews inside`
            : `${ext === "zip" ? "Preview from inside the archive" : "Preview saved in the file"}${label ? ` · ${label}` : ""}${count > 1 ? ` · ${page + 1} of ${count}` : ""}`}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {count > 1 && (
            <>
              <ToolButton title="Previous sheet" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>
                <ChevronLeft className="h-4 w-4" />
              </ToolButton>
              <ToolButton title="Next sheet" onClick={() => setPage((p) => Math.min(count - 1, p + 1))} disabled={page >= count - 1}>
                <ChevronRight className="h-4 w-4" />
              </ToolButton>
            </>
          )}
          <ToolButton title="Full screen" onClick={() => requestFullscreen(host)}>
            <Maximize2 className="h-4 w-4" />
          </ToolButton>
        </div>
      </Toolbar>
      <div className="flex min-h-0 flex-1">
        {count > 0 && (
          <div className="flex min-w-0 flex-1 items-center justify-center overflow-auto p-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={page}
              src={`${base}mode=cad&page=${page}`}
              alt={`${file.name}${count > 1 ? `, ${page + 1} of ${count}` : ""}`}
              className="max-h-full max-w-full rounded-lg border border-ink-200 bg-white object-contain shadow-card [image-rendering:auto]"
              style={{ minWidth: "min(100%, 640px)" }}
            />
          </div>
        )}
        {entries && entries.length > 0 && (
          <aside className={`${count > 0 ? "w-72 border-l" : "flex-1"} shrink-0 overflow-auto border-ink-200 bg-white`}>
            <div className="sticky top-0 border-b border-ink-200 bg-white px-3 py-2 text-[12px] font-medium text-ink-600">
              Inside this archive · {entries.length} file{entries.length === 1 ? "" : "s"}
            </div>
            <ul className="divide-y divide-ink-100">
              {entries.map((e) => (
                <li key={e.name} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                  <FileArchive className="h-3.5 w-3.5 shrink-0 text-ink-400" />
                  <span className="min-w-0 flex-1 truncate text-ink-800" title={e.name}>{e.name}</span>
                  <span className="tnum shrink-0 text-ink-500">{formatBytes(e.size)}</span>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
      {count > 1 && (
        <div className="flex gap-2 overflow-x-auto border-t border-ink-200 bg-white p-2">
          {Array.from({ length: count }).map((_, i) => (
            <button
              key={i}
              onClick={() => setPage(i)}
              className={`h-16 w-24 shrink-0 overflow-hidden rounded-md border ${i === page ? "border-brand-500 ring-2 ring-brand-200" : "border-ink-200"}`}
              aria-label={labels[i] ? `${baseName(labels[i])} (${i + 1})` : `Sheet ${i + 1}`}
              title={labels[i] ? baseName(labels[i]) : undefined}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`${base}mode=cad&page=${i}`} alt="" loading="lazy" className="h-full w-full bg-white object-contain" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
