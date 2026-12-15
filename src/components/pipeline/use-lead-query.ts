"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  FILTER_KEYS,
  leadQueryToParams,
  parseLeadQuery,
  type FilterKey,
  type LeadListResponse,
  type LeadQuery,
  type SortKey,
} from "@/lib/shared/lead-types";
import { useApi } from "@/lib/client/fetch";

const NO_FILTERS = Object.fromEntries(FILTER_KEYS.map((k) => [k, [] as string[]])) as unknown as LeadQuery["filters"];

/**
 * Pipeline query state lives in the URL, so filters + search survive paging,
 * reloads and shared links. Any filter/search/sort change resets to page 1;
 * paging keeps every other parameter.
 */
export function useLeadQuery(
  view: "overview" | "pipeline" | "companies" | "analytics" | "qc",
  defaults: { pageSize?: number } = {},
) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const spString = sp.toString();

  const query = parseLeadQuery(new URLSearchParams(spString));
  if (defaults.pageSize && !sp.get("pageSize")) query.pageSize = defaults.pageSize;

  const push = (next: LeadQuery) => {
    const p = leadQueryToParams(next);
    if (defaults.pageSize && next.pageSize === defaults.pageSize) p.delete("pageSize");
    const s = p.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  // The search box keeps a local draft; when the URL's q changes from
  // elsewhere (reset, back button) the draft follows it.
  const [draft, setDraft] = useState({ value: query.q, base: query.q });
  const searchDraft = draft.base === query.q ? draft.value : query.q;
  const setSearchDraft = (value: string) => setDraft({ value, base: query.q });

  const latest = useRef({ query, push });
  useEffect(() => {
    latest.current = { query, push };
  });
  useEffect(() => {
    if (searchDraft === query.q) return;
    const t = setTimeout(() => {
      const { query: q, push: p } = latest.current;
      p({ ...q, q: searchDraft, page: 1 });
    }, 300);
    return () => clearTimeout(t);
  }, [searchDraft, query.q]);

  const setFilter = (k: FilterKey, v: string[]) => push({ ...query, filters: { ...query.filters, [k]: v }, page: 1 });
  const toggleFilter = (k: FilterKey, v: string) => {
    const cur = query.filters[k];
    setFilter(k, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  };
  const clearAll = () => {
    setDraft({ value: "", base: "" });
    push({ ...query, q: "", filters: NO_FILTERS, page: 1 });
  };
  const setSort = (s: SortKey) => push({ ...query, sort: s, dir: query.sort === s && query.dir === "asc" ? "desc" : "asc", page: 1 });
  const setPage = (page: number) => push({ ...query, page });
  const setPageSize = (pageSize: number) => push({ ...query, pageSize, page: 1 });

  const params = leadQueryToParams(query);
  params.set("pageSize", String(query.pageSize));
  params.set("view", view);
  const api = useApi<LeadListResponse>(`/api/leads?${params.toString()}`);

  // If filters shrink the result set below the current page the server clamps
  // the page; mirror that in the URL.
  const servedPage = api.data?.page;
  useEffect(() => {
    if (servedPage !== undefined && servedPage !== latest.current.query.page) {
      const { query: q, push: p } = latest.current;
      p({ ...q, page: servedPage });
    }
  }, [servedPage]);

  const exportParams = leadQueryToParams({ ...query, page: 1, pageSize: 10 });
  return { query, searchDraft, setSearchDraft, setFilter, toggleFilter, clearAll, setSort, setPage, setPageSize, ...api, exportParams };
}

export type LeadQueryState = ReturnType<typeof useLeadQuery>;
