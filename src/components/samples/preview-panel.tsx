"use client";

import { useEffect } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { ViewerBody, contentUrl } from "@/components/viewers/file-viewer";
import type { ViewerFile } from "@/components/viewers/common";
import { KIND_LABEL, previewKind } from "@/lib/shared/file-types";
import { formatBytes, formatIST } from "@/lib/shared/format";
import { buttonClass } from "@/components/ui/primitives";

/**
 * Full-screen in-platform viewer. Switches between files in the same folder
 * (buttons or ← / →) without leaving the company page; Esc returns to the folder.
 */
export function PreviewPanel({
  leadId,
  company,
  file,
  siblings,
  crumbs,
  canDownload,
  onNavigate,
  onClose,
  onCrumb,
}: {
  leadId: string;
  company: string;
  file: ViewerFile;
  siblings: ViewerFile[];
  crumbs: { id: string; name: string }[];
  canDownload: boolean;
  onNavigate: (f: ViewerFile) => void;
  onClose: () => void;
  onCrumb: (folderId: string) => void;
}) {
  const idx = siblings.findIndex((s) => s.id === file.id);
  const prev = idx > 0 ? siblings[idx - 1] : null;
  const next = idx >= 0 && idx < siblings.length - 1 ? siblings[idx + 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.isContentEditable || t?.closest(".cm-editor")) return;
      if (e.key === "Escape" && !document.fullscreenElement) onClose();
      if (e.key === "ArrowLeft" && prev) onNavigate(prev);
      if (e.key === "ArrowRight" && next) onNavigate(next);
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [prev, next, onClose, onNavigate]);

  const kind = previewKind(file.name, file.mimeType);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-50" role="dialog" aria-modal="true" aria-label={`Preview ${file.name}`}>
      <header className="flex flex-col gap-2 border-b border-ink-200 bg-white px-3 py-2.5 md:flex-row md:items-center md:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button onClick={onClose} className={buttonClass("ghost", "sm")} title="Back to folder (Esc)">
            <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Back</span>
          </button>
          <div className="min-w-0">
            <nav className="flex min-w-0 flex-wrap items-center gap-0.5 text-[12px] text-ink-500" aria-label="Breadcrumb">
              <span className="truncate">{company}</span>
              {crumbs.map((c) => (
                <span key={c.id} className="flex items-center gap-0.5">
                  <ChevronRight className="h-3 w-3 text-ink-300" />
                  <button onClick={() => onCrumb(c.id)} className="truncate hover:text-ink-900 hover:underline">
                    {c.name}
                  </button>
                </span>
              ))}
            </nav>
            <h2 className="truncate text-[14.5px] font-semibold text-ink-950" title={file.name}>
              {file.name}
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="tnum hidden whitespace-nowrap text-[12px] text-ink-500 lg:inline">
            {KIND_LABEL[kind]} · {formatBytes(file.size)} · modified {formatIST(file.modifiedTime, false)}
          </span>
          {siblings.length > 1 && idx >= 0 && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => prev && onNavigate(prev)}
                disabled={!prev}
                className="rounded-md p-1.5 text-ink-600 hover:bg-ink-100 disabled:opacity-30"
                title={prev ? `Previous: ${prev.name} (←)` : "Previous"}
                aria-label="Previous file"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="tnum text-[12px] text-ink-500">
                {idx + 1} / {siblings.length}
              </span>
              <button
                onClick={() => next && onNavigate(next)}
                disabled={!next}
                className="rounded-md p-1.5 text-ink-600 hover:bg-ink-100 disabled:opacity-30"
                title={next ? `Next: ${next.name} (→)` : "Next"}
                aria-label="Next file"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
          {canDownload && (
            <a href={contentUrl(leadId, file.id, "download")} className={buttonClass("secondary", "sm")}>
              <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download</span>
            </a>
          )}
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-600 hover:bg-ink-100" aria-label="Close preview">
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>
      <div className="min-h-0 flex-1" key={file.id}>
        <ViewerBody leadId={leadId} file={file} canDownload={canDownload} />
      </div>
    </div>
  );
}
