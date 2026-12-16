"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, Code2, Lock, Search, Send, X } from "lucide-react";
import { Badge, EmptyState, cn } from "@/components/ui/primitives";
import { KIND_LABEL, previewKind } from "@/lib/shared/file-types";
import { formatBytes } from "@/lib/shared/format";
import { signInHref } from "@/lib/shared/auth-links";
import { CODING_MARKETPLACE, datasetHref, groupByCategory, sampleLocked, type CatalogueDataset, type CatalogueSample } from "@/lib/shared/catalogue";
import { CategoryIcon } from "./category-icon";
import { catalogueBeacon } from "./beacon";
import { EnquiryDialog } from "./enquiry-dialog";

function matches(d: CatalogueDataset, samples: CatalogueSample[], q: string) {
  const hay = [d.title, d.category, d.summary, d.description, d.modality, d.formats.join(" "), d.languages, d.regions, ...samples.map((s) => s.title)]
    .join(" ")
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function Stat({ label, value, wide }: { label: string; value: string | null | undefined; wide?: boolean }) {
  if (!value) return null;
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <div className="line-clamp-2 text-[15px] font-semibold leading-snug text-ink-950">{value}</div>
      <div className="mt-0.5 text-[12px] text-ink-500">{label}</div>
    </div>
  );
}

function sampleMeta(s: CatalogueSample) {
  return `${KIND_LABEL[previewKind(s.file_name, s.mime_type)] ?? "File"} · ${formatBytes(s.size_bytes)}`;
}

function DatasetSection({ d, samples, signedIn }: { d: CatalogueDataset; samples: CatalogueSample[]; signedIn: boolean }) {
  const first = samples[0];
  return (
    <section className="grid gap-6 border-t border-ink-200/80 py-8 first:border-t-0 first:pt-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
      <div className="min-w-0">
        <Link href={datasetHref(d.slug)} className="group flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100">
            <CategoryIcon category={d.category} className="h-5 w-5" />
          </span>
          <h2 className="pt-1 text-[21px] font-semibold leading-tight tracking-tight text-ink-950 group-hover:text-brand-800">{d.title}</h2>
        </Link>
        {d.summary && <p className="mt-3 max-w-2xl text-[14px] leading-relaxed text-ink-600">{d.summary}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-0.5 text-[12px] font-medium text-brand-800">
            <CategoryIcon category={d.category} className="h-3.5 w-3.5" />
            {d.category}
          </span>
          {d.modality && <span className="rounded-md border border-ink-200 px-2 py-0.5 text-[12px] text-ink-600">{d.modality}</span>}
          {d.status === "draft" && <Badge tone="warning">Draft: staff only</Badge>}
        </div>
        <div className="mt-5 grid max-w-3xl grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-5">
          <Stat label="Volume" value={d.volume} wide />
          <Stat label="Formats" value={d.formats.join(", ") || null} />
          <Stat label="Samples" value={String(d.sample_count)} />
          <Stat label="Languages" value={d.languages} />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Link
            href={first ? datasetHref(d.slug, first.id) : datasetHref(d.slug)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800"
          >
            View samples <ArrowRight className="h-4 w-4" />
          </Link>
          <Link href={datasetHref(d.slug)} className="inline-flex items-center gap-1 text-[13.5px] font-medium text-brand-700 hover:underline">
            Read overview <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {samples.length > 0 ? (
        <div className="self-start overflow-hidden rounded-xl border border-ink-200/80 bg-white shadow-card">
          <ul>
            {samples.map((s, i) => (
              <li key={s.id} className="border-b border-ink-100 last:border-b-0">
                <Link href={datasetHref(d.slug, s.id)} className="flex gap-4 px-4 py-3.5 hover:bg-ink-50">
                  <span className="tnum pt-0.5 text-[12.5px] text-ink-400">{String(i + 1).padStart(2, "0")}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium leading-snug text-ink-900">{s.title}</span>
                    <span className="mt-0.5 block text-[12.5px] text-ink-500">{sampleMeta(s)}</span>
                  </span>
                  {sampleLocked(i, signedIn) && <Lock className="mt-1 h-3.5 w-3.5 shrink-0 text-ink-400" aria-label="Sign in to view" />}
                </Link>
              </li>
            ))}
          </ul>
          <Link
            href={datasetHref(d.slug)}
            className="flex items-center justify-center gap-1 border-t border-ink-100 py-3 text-[13px] font-medium text-ink-700 hover:bg-ink-50"
          >
            See all {d.sample_count} sample{d.sample_count === 1 ? "" : "s"} <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : (
        <div className="self-start rounded-xl border border-dashed border-ink-300 bg-white px-5 py-6 text-[13px] text-ink-600">
          Samples on request.
        </div>
      )}
    </section>
  );
}

export function CatalogueOverview({
  datasets,
  samples,
  signedIn,
}: {
  datasets: CatalogueDataset[];
  samples: Record<string, CatalogueSample[]>;
  signedIn: boolean;
}) {
  const path = usePathname();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [enquiring, setEnquiring] = useState(false);
  const categories = useMemo(
    () => groupByCategory(datasets).map((g) => g.category),
    [datasets],
  );
  const shown = useMemo(
    () => datasets.filter((d) => (!category || d.category === category) && (!q.trim() || matches(d, samples[d.id] ?? [], q))),
    [datasets, samples, q, category],
  );

  useEffect(() => {
    if (signedIn) catalogueBeacon("catalogue.viewed");
  }, [signedIn]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!signedIn || q.trim().length < 3) return;
    timer.current = setTimeout(() => catalogueBeacon("catalogue.searched", { query: q.trim(), category: category || undefined }), 1200);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [q, category, signedIn]);

  return (
    <div>
      <section className="relative overflow-hidden rounded-2xl border border-ink-200/80 bg-white px-6 py-8 shadow-card md:px-10 md:py-10">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-32 -top-32 h-[420px] w-[420px] rounded-full opacity-[0.12]"
          style={{ background: "radial-gradient(circle, #ee00ee 0%, transparent 65%)" }}
        />
        <h1 className="relative text-[28px] font-semibold leading-tight tracking-tight text-ink-950 md:text-[34px]">Enterprise data</h1>
        <p className="relative mt-2 max-w-2xl text-[15px] text-ink-600">Off-the-shelf datasets with sample files you can open here.</p>
        <div className="relative mt-6 flex flex-wrap gap-2.5">
          {signedIn ? (
            <button
              onClick={() => setEnquiring(true)}
              disabled={!datasets.length}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-[13.5px] font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Request specific data
            </button>
          ) : (
            <a
              href={signInHref(path)}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-[13.5px] font-medium text-white hover:bg-brand-700"
            >
              <Send className="h-4 w-4" /> Request specific data
            </a>
          )}
          <a
            href={CODING_MARKETPLACE.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => signedIn && catalogueBeacon("catalogue.coding_opened", { category: "overview" })}
            title={CODING_MARKETPLACE.blurb}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-brand-300 bg-white px-4 text-[13.5px] font-medium text-brand-800 hover:border-brand-500"
          >
            <Code2 className="h-4 w-4" /> {CODING_MARKETPLACE.label} <ArrowUpRight className="h-4 w-4" />
          </a>
        </div>
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-3 border-b border-ink-200/80 pb-5">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search datasets and samples"
            aria-label="Search datasets and samples"
            className="h-10 w-full rounded-lg border border-ink-200 bg-white pl-9 pr-8 text-[13.5px] text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100"
          />
          {q && (
            <button onClick={() => setQ("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-400 hover:text-ink-700" aria-label="Clear search">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <label className="flex h-10 items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 text-[13px] text-ink-500">
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="bg-transparent font-medium text-ink-900 focus:outline-none">
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <span className="ml-auto text-[13px] text-ink-500">
          Showing <span className="font-medium text-ink-800">{shown.length}</span> of {datasets.length} dataset{datasets.length === 1 ? "" : "s"}
        </span>
      </div>

      {datasets.length === 0 ? (
        <EmptyState className="mt-8" title="No datasets yet" />
      ) : shown.length === 0 ? (
        <EmptyState className="mt-8" title="No datasets match" />
      ) : (
        <div className="mt-2">
          {shown.map((d) => (
            <DatasetSection key={d.id} d={d} samples={samples[d.id] ?? []} signedIn={signedIn} />
          ))}
        </div>
      )}

      {enquiring && <EnquiryDialog datasets={datasets.map((d) => ({ slug: d.slug, title: d.title }))} onClose={() => setEnquiring(false)} />}
    </div>
  );
}
