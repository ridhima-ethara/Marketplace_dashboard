"use client";

import { displayCompany, scrubBrand } from "@/lib/shared/company-name";
import Link from "next/link";
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight, FolderOpen, Info } from "lucide-react";
import type { DriveSummary, Lead, LeadQuery, SortKey } from "@/lib/shared/lead-types";
import { isShowcaseStage, referenceTitle, splitReferences } from "@/lib/shared/source-schema";
import { DomainLabel, StageBadge, VolumeText } from "@/components/ui/status";
import { NotProvided, Skeleton, cn } from "@/components/ui/primitives";

const features = tableFeatures({});
type Row = Lead & { drive?: DriveSummary };
const helper = createColumnHelper<typeof features, Row>();

/** Linked-Drive summary under the sheet text: what the samples actually contain. */
function DriveLine({ d }: { d?: DriveSummary }) {
  if (!d || !d.refs) return null;
  if (!d.linked)
    return <span className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-amber-700">Not linked to Drive yet</span>;
  return (
    <span className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="tnum rounded-md bg-emerald-50 px-1.5 py-px text-[11.5px] font-medium text-emerald-800">
        {d.linked}/{d.refs} linked
      </span>
      {d.files > 0 && (
        <span className="tnum rounded-md bg-ink-100 px-1.5 py-px text-[11.5px] text-ink-700">
          {d.folders.toLocaleString()} folders · {d.files.toLocaleString()} files
        </span>
      )}
      {d.types.slice(0, 2).map((t) => (
        <span key={t.label} className="rounded-md border border-ink-200 px-1.5 py-px text-[11px] text-ink-500">
          {t.label}
        </span>
      ))}
    </span>
  );
}

/** Sheet references for display: one per line, without pasted URLs or the broker's brand. */
function refsText(v: string | null): string {
  return splitReferences(v).map((l) => scrubBrand(referenceTitle(l))).join("\n");
}
const rowName = (l: Lead) => l.dashboard_name ?? displayCompany(l.company);

type ColMeta = { sort?: SortKey; className?: string; hint?: string };

// The dashboard tables show only: Name for dashboard, Domain, Stage, Samples
// link and Total volume (plus a link to the company's details).
const columns = helper.columns([
  helper.accessor("dashboard_name", {
    id: "dashboard_name",
    header: "Name for dashboard",
    meta: { sort: "name", className: "min-w-[180px] w-[20%]", hint: "From the sheet's “Name for dashboard” column." } as ColMeta,
    cell: (c) =>
      c.getValue() ? (
        <Link href={`/companies/${c.row.original.id}`} className="text-[14px] font-semibold text-ink-950 hover:text-brand-700">
          {c.getValue()}
        </Link>
      ) : (
        <NotProvided label="Not set" />
      ),
  }),
  helper.accessor("domain", {
    id: "domain",
    header: "Domain",
    meta: { sort: "domain", className: "w-[11%]" } as ColMeta,
    cell: (c) => <DomainLabel value={c.getValue()} />,
  }),
  helper.accessor("stage", {
    id: "stage",
    header: "Stage",
    meta: { sort: "stage", className: "w-[11%]" } as ColMeta,
    cell: (c) => <StageBadge value={c.getValue()} />,
  }),
  helper.accessor("samples_link", {
    id: "samples_link",
    header: "Samples link",
    meta: {
      className: "min-w-[210px] w-[21%]",
      hint: "Exactly as written in the pipeline sheet. Opening the samples needs a Google sign-in.",
    } as ColMeta,
    cell: (c) =>
      c.getValue() && !isShowcaseStage(c.row.original.stage) ? (
        // Samples are showcased only once the stage is "Sample QC done".
        <span className="inline-flex items-start gap-1.5 text-[13px] text-ink-500">
          <FolderOpen className="mt-[2px] h-3.5 w-3.5 shrink-0 text-ink-300" />
          <span className="min-w-0">
            <span className="line-clamp-3 whitespace-pre-line">{refsText(c.getValue())}</span>
            <span className="mt-1 block text-[11.5px] text-ink-400">Showcased after sample QC</span>
          </span>
        </span>
      ) : c.getValue() ? (
        <Link
          href={`/companies/${c.row.original.id}?item=first`}
          className="group inline-flex items-start gap-1.5 text-[13px] text-ink-800 hover:text-brand-700"
          aria-label={`View samples for ${rowName(c.row.original)}`}
        >
          <FolderOpen className="mt-[2px] h-3.5 w-3.5 shrink-0 text-ink-400 group-hover:text-brand-600" />
          <span className="min-w-0">
            <span className="line-clamp-3 whitespace-pre-line">{refsText(c.getValue())}</span>
            <DriveLine d={c.row.original.drive} />
          </span>
        </Link>
      ) : (
        <NotProvided />
      ),
  }),
  helper.accessor("total_volume", {
    id: "volume",
    header: "Total Volume",
    meta: {
      sort: "volume",
      className: "min-w-[200px] w-[24%]",
      hint: "Claimed volume, shown exactly as recorded. Sorting uses the first quantity stated; units differ between companies and are never added together.",
    } as ColMeta,
    cell: (c) => <VolumeText value={c.getValue()} />,
  }),
  helper.display({
    id: "actions",
    header: () => <span className="sr-only">Actions</span>,
    meta: { className: "w-[1%]" } as ColMeta,
    cell: (c) => (
      <Link
        href={`/companies/${c.row.original.id}`}
        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-brand-700 hover:bg-brand-50"
        aria-label={`View details for ${rowName(c.row.original)}`}
        title="View details"
      >
        <ChevronRight className="h-4 w-4" />
      </Link>
    ),
  }),
]);

const EMPTY: Row[] = [];

export function LeadTable({
  rows,
  loading,
  query,
  onSort,
  skeletonRows = 6,
}: {
  rows: Row[] | undefined;
  loading: boolean;
  query: LeadQuery;
  onSort: (s: SortKey) => void;
  skeletonRows?: number;
}) {
  const table = useTable({ features, columns, data: rows ?? EMPTY, getRowId: (r) => r.id });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1020px] border-collapse text-left">
        <thead>
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id} className="border-b border-ink-200 bg-ink-50/70">
              {g.headers.map((h) => {
                const meta = (h.column.columnDef.meta ?? {}) as ColMeta;
                const sorted = meta.sort && query.sort === meta.sort ? query.dir : null;
                return (
                  <th
                    key={h.id}
                    scope="col"
                    className={cn("px-3 py-2.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-500", meta.className)}
                    aria-sort={sorted ? (sorted === "asc" ? "ascending" : "descending") : undefined}
                  >
                    <span className="inline-flex items-center gap-1">
                      {meta.sort ? (
                        <button className="inline-flex items-center gap-1 hover:text-ink-900" onClick={() => onSort(meta.sort!)}>
                          <table.FlexRender header={h} />
                          {sorted === "asc" ? (
                            <ArrowUp className="h-3.5 w-3.5 text-brand-600" />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="h-3.5 w-3.5 text-brand-600" />
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />
                          )}
                        </button>
                      ) : (
                        <table.FlexRender header={h} />
                      )}
                      {meta.hint && (
                        <span title={meta.hint} className="cursor-help normal-case">
                          <Info className="h-3.5 w-3.5 opacity-50" />
                        </span>
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {loading && !rows
            ? Array.from({ length: skeletonRows }).map((_, i) => (
                <tr key={i} className="border-b border-ink-100">
                  {columns.map((_, j) => (
                    <td key={j} className="px-4 py-4">
                      <Skeleton className={cn("h-4", j === 0 ? "w-40" : j === 4 ? "w-full" : "w-20")} />
                    </td>
                  ))}
                </tr>
              ))
            : table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn("border-b border-ink-100 align-top transition-colors hover:bg-ink-50/60", loading && "opacity-60")}
                >
                  {row.getAllCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-3.5">
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
    </div>
  );
}
