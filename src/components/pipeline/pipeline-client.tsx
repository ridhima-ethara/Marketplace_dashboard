"use client";

import { useState } from "react";
import { LayoutGrid, Rows3 } from "lucide-react";

import { Card, ErrorState, EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/pagination";
import { useLeadQuery } from "./use-lead-query";
import { FilterBar } from "./filter-bar";
import { LeadTable } from "./lead-table";
import { ExportMenu } from "./export-menu";
import { DatasetCards, OverviewHero } from "./pipeline-overview";
import { cn } from "@/components/ui/primitives";

export function PipelineClient({ canExport, sourceNote }: { canExport: boolean; sourceNote: string }) {
  const st = useLeadQuery("pipeline");
  const { data, error, loading, query } = st;
  const [view, setView] = useState<"cards" | "table">("cards");
  return (
    <div>
      <PageHeader
        eyebrow="Data Sourcing Pipeline"
        title="Company pipeline"
        description={sourceNote}
        actions={canExport ? <ExportMenu params={st.exportParams} /> : null}
      />
      <OverviewHero rows={data?.rows} summary={data?.summary} loading={loading} />
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <FilterBar state={st} facets={data?.facets} />
        </div>
        <div className="mb-4 inline-flex shrink-0 self-start rounded-lg border border-ink-200 bg-white p-0.5" role="tablist" aria-label="View">
          {([
            ["cards", "Cards", LayoutGrid],
            ["table", "Table", Rows3],
          ] as const).map(([v, label, Icon]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors",
                view === v ? "bg-ink-950 text-white" : "text-ink-600 hover:bg-ink-50",
              )}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>
      <Card>
        {error ? (
          <ErrorState message={error.message} onRetry={st.reload} />
        ) : data && data.total === 0 ? (
          <EmptyState
            title={query.q || Object.values(query.filters).some((v) => v.length) ? "No companies match" : "No active leads"}
            description="Adjust the search or filters. Dropped leads are never listed here."
            action={
              <button onClick={st.clearAll} className="text-[13px] font-medium text-brand-700 hover:underline">
                Reset all filters
              </button>
            }
          />
        ) : (
          <>
            {view === "cards" ? (
              <DatasetCards rows={data?.rows} loading={loading} />
            ) : (
              <LeadTable rows={data?.rows} loading={loading} query={query} onSort={st.setSort} skeletonRows={10} />
            )}
            {data && (
              <Pagination
                page={data.page}
                pageCount={data.pageCount}
                pageSize={data.pageSize}
                total={data.total}
                onPage={st.setPage}
                onPageSize={st.setPageSize}
                noun="companies"
              />
            )}
          </>
        )}
      </Card>
    </div>
  );
}
