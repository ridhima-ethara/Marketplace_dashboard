"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

/** Export links carry the current search + filters so exports match what's on screen. */
export function ExportMenu({ params }: { params: URLSearchParams }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const qs = (format: string) => {
    const p = new URLSearchParams(params);
    p.set("format", format);
    return p.toString();
  };
  const item = "flex items-start gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-ink-800 hover:bg-ink-50";
  return (
    <div className="relative" ref={ref}>
      <button className={buttonClass("secondary", "md")} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Download className="h-4 w-4" /> Export
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-ink-200 bg-white p-1.5 shadow-pop">
          <a className={item} href={`/api/export/pipeline?${qs("csv")}`} onClick={() => setOpen(false)}>
            <FileText className="mt-0.5 h-4 w-4 text-ink-500" />
            <span>
              Active Pipeline CSV
              <span className="block text-[12px] text-ink-500">All source fields, current filters</span>
            </span>
          </a>
          <a className={item} href={`/api/export/pipeline?${qs("xlsx")}`} onClick={() => setOpen(false)}>
            <FileSpreadsheet className="mt-0.5 h-4 w-4 text-emerald-700" />
            <span>
              Active Pipeline Excel
              <span className="block text-[12px] text-ink-500">Includes a provenance sheet</span>
            </span>
          </a>
          <p className="border-t border-ink-100 px-2.5 pt-2 pb-1 text-[11.5px] text-ink-500">Dropped leads are always excluded.</p>
        </div>
      )}
    </div>
  );
}
