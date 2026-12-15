"use client";

import { Select } from "./select";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "./primitives";

function pageList(page: number, count: number): (number | "…")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(count - 1, page + 1);
  if (start > 2) out.push("…");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < count - 1) out.push("…");
  out.push(count);
  return out;
}

export function Pagination({
  page,
  pageCount,
  pageSize,
  total,
  pageSizes = [10, 25, 50, 100],
  onPage,
  onPageSize,
  noun = "records",
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  pageSizes?: readonly number[];
  onPage: (p: number) => void;
  onPageSize: (s: number) => void;
  noun?: string;
}) {
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn =
    "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] font-medium transition-colors disabled:opacity-40 disabled:pointer-events-none";
  return (
    <div className="flex flex-col gap-3 border-t border-ink-100 px-4 py-3 text-[13px] text-ink-600 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        <span className="tnum">
          Showing <strong className="text-ink-900">{from}</strong>–<strong className="text-ink-900">{to}</strong> of{" "}
          <strong className="text-ink-900">{total}</strong> {noun}
        </span>
        <label className="flex items-center gap-1.5">
          <span className="text-ink-500">Rows</span>
          <Select
            value={String(pageSize)}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className="h-8 w-[72px] text-[13px]"
            aria-label="Rows per page"
          >
            {pageSizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <nav className="flex items-center gap-1" aria-label="Pagination">
        <span className="mr-2 tnum text-ink-500">
          Page {page} of {pageCount}
        </span>
        <button className={cn(btn, "hover:bg-ink-100")} onClick={() => onPage(page - 1)} disabled={page <= 1}>
          <ChevronLeft className="h-4 w-4" /> <span className="hidden sm:inline">Previous</span>
        </button>
        {pageList(page, pageCount).map((p, i) =>
          p === "…" ? (
            <span key={`e${i}`} className="px-1 text-ink-400">
              …
            </span>
          ) : (
            <button
              key={p}
              onClick={() => onPage(p)}
              aria-current={p === page ? "page" : undefined}
              className={cn(btn, "tnum", p === page ? "bg-ink-950 text-white" : "hover:bg-ink-100")}
            >
              {p}
            </button>
          ),
        )}
        <button className={cn(btn, "hover:bg-ink-100")} onClick={() => onPage(page + 1)} disabled={page >= pageCount}>
          <span className="hidden sm:inline">Next</span> <ChevronRight className="h-4 w-4" />
        </button>
      </nav>
    </div>
  );
}
