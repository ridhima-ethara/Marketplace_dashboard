"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { Pagination } from "@/components/ui/pagination";

/** Spreadsheet-style grid: sticky header + row numbers, column sort, filter, pagination. */
export function GridTable({ header, rows, emptyLabel = "No rows" }: { header: string[]; rows: string[][]; emptyLabel?: string }) {
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(50);
  const [filter, setFilter] = useState("");

  const indexed = useMemo(() => rows.map((r, i) => ({ r, i })), [rows]);
  const filtered = useMemo(() => {
    const f = filter.trim().toLowerCase();
    if (!f) return indexed;
    return indexed.filter(({ r }) => r.some((c) => (c ?? "").toLowerCase().includes(f)));
  }, [indexed, filter]);
  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const { col, dir } = sort;
    const num = (v: string) => (v !== "" && !Number.isNaN(Number(v.replace(/,/g, ""))) ? Number(v.replace(/,/g, "")) : null);
    return [...filtered].sort((a, b) => {
      const x = a.r[col] ?? "";
      const y = b.r[col] ?? "";
      const nx = num(x);
      const ny = num(y);
      const c = nx !== null && ny !== null ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
      return dir === "asc" ? c : -c;
    });
  }, [filtered, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / size));
  const cur = Math.min(page, pageCount);
  const slice = sorted.slice((cur - 1) * size, cur * size);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-ink-200 bg-white px-3 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
          <input
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
            placeholder="Filter rows"
            className="h-8 w-56 rounded-md border border-ink-200 pl-7 pr-2 text-[13px]"
          />
        </div>
        <span className="tnum text-[12px] text-ink-500">
          {header.length} columns · {rows.length.toLocaleString()} rows{filter ? ` · ${filtered.length.toLocaleString()} match` : ""}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-white">
        {rows.length === 0 ? (
          <p className="p-6 text-center text-[13px] text-ink-500">{emptyLabel}</p>
        ) : (
          <table className="border-collapse text-[12.5px]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="sticky left-0 z-20 border border-ink-200 bg-ink-100 px-2 py-1.5 text-right font-medium text-ink-400">#</th>
                {header.map((h, i) => {
                  const s = sort?.col === i ? sort.dir : null;
                  return (
                    <th key={i} className="border border-ink-200 bg-ink-100 px-2 py-1.5 text-left font-semibold text-ink-800" aria-sort={s ? (s === "asc" ? "ascending" : "descending") : undefined}>
                      <button
                        className="inline-flex max-w-[280px] items-center gap-1 whitespace-nowrap"
                        onClick={() => setSort(s === "asc" ? { col: i, dir: "desc" } : s === "desc" ? null : { col: i, dir: "asc" })}
                        title={h}
                      >
                        <span className="truncate">{h || <span className="text-ink-400">(column {i + 1})</span>}</span>
                        {s === "asc" ? <ArrowUp className="h-3 w-3 text-brand-600" /> : s === "desc" ? <ArrowDown className="h-3 w-3 text-brand-600" /> : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {slice.map(({ r, i }) => (
                <tr key={i} className="hover:bg-brand-50/40">
                  <td className="tnum sticky left-0 border border-ink-200 bg-ink-50 px-2 py-1 text-right text-ink-400">{i + 1}</td>
                  {header.map((_, j) => (
                    <td key={j} className="max-w-[360px] truncate border border-ink-100 px-2 py-1 text-ink-800" title={r[j] ?? ""}>
                      {r[j] ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="bg-white">
        <Pagination
          page={cur}
          pageCount={pageCount}
          pageSize={size}
          total={sorted.length}
          pageSizes={[25, 50, 100, 250]}
          onPage={setPage}
          onPageSize={(s) => {
            setSize(s);
            setPage(1);
          }}
          noun="rows"
        />
      </div>
    </div>
  );
}
