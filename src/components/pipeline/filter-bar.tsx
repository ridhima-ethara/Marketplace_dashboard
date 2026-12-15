"use client";

import { Search, X } from "lucide-react";
import { MultiSelect } from "@/components/ui/multi-select";
import { FILTER_KEYS, FILTER_LABELS, hasActiveFilters, type FacetOptions } from "@/lib/shared/lead-types";

// The QC status filter isn't offered on the dashboard (URLs with ?qc= still work).
const SHOWN_FILTERS = FILTER_KEYS.filter((k) => k !== "qc");
import type { LeadQueryState } from "./use-lead-query";

const SAMPLE_LABEL: Record<string, string> = { Yes: "Yes (received)", No: "No (pending)", "(blank)": "Not provided" };

export function FilterBar({ state, facets, children }: { state: LeadQueryState; facets: FacetOptions | undefined; children?: React.ReactNode }) {
  const { query } = state;
  const active = hasActiveFilters(query);
  return (
    <div className="mb-5 space-y-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative min-w-0 flex-1 md:max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            value={state.searchDraft}
            onChange={(e) => state.setSearchDraft(e.target.value)}
            placeholder="Search company, domain, stage, seller, data offered, volume, QC…"
            className="h-9 w-full rounded-lg border border-ink-200 bg-white pl-9 pr-8 text-sm shadow-card placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100"
            aria-label="Search active pipeline"
          />
          {state.searchDraft && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-400 hover:text-ink-700"
              onClick={() => state.setSearchDraft("")}
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {SHOWN_FILTERS.map((k) => (
            <MultiSelect
              key={k}
              label={FILTER_LABELS[k]}
              options={facets?.[k] ?? []}
              value={query.filters[k]}
              onChange={(v) => state.setFilter(k, v)}
              format={k === "samples" ? (v) => SAMPLE_LABEL[v] ?? v : (v) => (v === "(blank)" ? "Not provided" : v)}
            />
          ))}
          {active && (
            <button onClick={state.clearAll} className="h-8 rounded-lg px-2.5 text-[13px] font-medium text-ink-500 hover:bg-ink-100 hover:text-ink-900">
              Reset all
            </button>
          )}
        </div>
        {children && <div className="flex items-center gap-2 md:ml-auto">{children}</div>}
      </div>
      {active && (
        <div className="flex flex-wrap items-center gap-1.5">
          {query.q && <Chip label={`Search: “${query.q}”`} onRemove={() => state.setSearchDraft("")} />}
          {FILTER_KEYS.flatMap((k) =>
            query.filters[k].map((v) => (
              <Chip
                key={`${k}:${v}`}
                label={`${FILTER_LABELS[k]}: ${k === "samples" ? (SAMPLE_LABEL[v] ?? v) : v === "(blank)" ? "Not provided" : v}`}
                onRemove={() => state.toggleFilter(k, v)}
              />
            )),
          )}
        </div>
      )}
    </div>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-brand-200 bg-brand-50 py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-brand-800">
      {label}
      <button onClick={onRemove} className="rounded-full p-0.5 hover:bg-brand-100" aria-label={`Remove ${label}`}>
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
