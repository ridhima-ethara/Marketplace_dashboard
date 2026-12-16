"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, type ReactNode } from "react";
import { ChevronLeft, Lock } from "lucide-react";
import { Badge, cn } from "@/components/ui/primitives";
import { KIND_LABEL, previewKind } from "@/lib/shared/file-types";
import { formatBytes } from "@/lib/shared/format";
import { datasetFilesHref, datasetHref, sampleLocked, type CatalogueDataset, type CatalogueSample, type FileTotals } from "@/lib/shared/catalogue";
import { catalogueBeacon } from "./beacon";

/** True when a key press belongs to a form field, a media player or an open dialog, not to the page. */
export function typingTarget(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "VIDEO", "AUDIO"].includes(t.tagName) || !!t.closest("[role=dialog]");
}

type Item = { href: string; label: string; meta: string | null; n: string; locked: boolean };

/**
 * A dataset's pages: a column listing its overview and every sample, and the
 * open item beside it. J and K move between items, as on the marketplace site.
 */
export function DatasetFrame({
  dataset,
  samples,
  files,
  signedIn,
  children,
}: {
  dataset: CatalogueDataset;
  samples: CatalogueSample[];
  files: FileTotals | null;
  signedIn: boolean;
  children: ReactNode;
}) {
  const path = usePathname();
  const router = useRouter();
  const items: Item[] = useMemo(
    () => [
      { href: datasetHref(dataset.slug), label: "Dataset overview", meta: null, n: "00", locked: false },
      ...samples.map((s, i) => ({
        href: datasetHref(dataset.slug, s.id),
        label: s.title,
        meta: `${KIND_LABEL[previewKind(s.file_name, s.mime_type)] ?? "File"} · ${formatBytes(s.size_bytes)}`,
        n: String(i + 1).padStart(2, "0"),
        locked: sampleLocked(i, signedIn),
      })),
      ...(files
        ? [
            {
              href: datasetFilesHref(dataset.slug),
              label: "All files",
              meta: `${files.count.toLocaleString("en-US")} files · ${formatBytes(files.bytes)}`,
              n: "··",
              locked: false,
            },
          ]
        : []),
    ],
    [dataset.slug, samples, files, signedIn],
  );
  const filesBase = datasetFilesHref(dataset.slug);
  const inFiles = path === filesBase || path.startsWith(`${filesBase}/`);
  const current = inFiles
    ? items.length - 1
    : Math.max(
        0,
        items.findIndex((i) => decodeURIComponent(i.href) === decodeURIComponent(path)),
      );

  useEffect(() => {
    if (signedIn) catalogueBeacon("dataset.viewed", { dataset: dataset.slug });
  }, [dataset.slug, signedIn]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A file page moves between files in its folder instead (see FileView).
      if (e.altKey || e.ctrlKey || e.metaKey || typingTarget(e) || document.fullscreenElement || path.startsWith(`${filesBase}/`)) return;
      const k = e.key.toLowerCase();
      if (k !== "j" && k !== "k") return;
      const next = current + (k === "j" ? 1 : -1);
      if (next < 0 || next >= items.length) return;
      e.preventDefault();
      router.push(items[next].href);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, items, router, path, filesBase]);

  return (
    <div className="-mx-4 -my-6 flex min-h-[calc(100vh-3.5rem)] md:-mx-8 md:-my-8">
      <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-[300px] shrink-0 flex-col border-r border-ink-200/80 bg-ink-50/50 lg:flex">
        <div className="border-b border-ink-200/80 px-5 pb-4 pt-5">
          <Link href="/catalogue" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-500 hover:text-ink-900">
            <ChevronLeft className="h-3.5 w-3.5" /> Catalogue
          </Link>
          <div className="mt-2 text-[15px] font-semibold leading-snug text-ink-950">{dataset.title}</div>
          <div className="mt-1 flex items-center gap-2 text-[12.5px] text-ink-500">
            {dataset.category}
            {dataset.status === "draft" && <Badge tone="warning">Draft</Badge>}
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto p-2.5" aria-label="Dataset items">
          {items.map((it, i) => {
            const on = i === current;
            return (
              <Link
                key={it.href}
                href={it.href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "flex gap-3 rounded-lg px-3 py-2.5 transition-colors",
                  on ? "bg-white shadow-card ring-1 ring-ink-200/80" : "hover:bg-white/70",
                )}
              >
                <span className={cn("tnum pt-0.5 text-[12px]", on ? "font-semibold text-brand-600" : "text-ink-400")}>{it.n}</span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-[13.5px] leading-snug", on ? "font-semibold text-ink-950" : "font-medium text-ink-800")}>{it.label}</span>
                  {it.meta && <span className="mt-0.5 block text-[12px] text-ink-500">{it.meta}</span>}
                </span>
                {it.locked && <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400" aria-label="Sign in to view" />}
              </Link>
            );
          })}
        </nav>
        <div className="flex items-center gap-1.5 border-t border-ink-200/80 px-5 py-3 text-[12px] text-ink-500">
          <kbd className="rounded border border-ink-200 bg-white px-1.5 py-0.5 font-sans text-[11px]">J</kbd>
          <kbd className="rounded border border-ink-200 bg-white px-1.5 py-0.5 font-sans text-[11px]">K</kbd>
          to move between items
        </div>
      </aside>

      <div className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-7">
        {/* Small screens: the item list becomes a picker above the content. */}
        <div className="mb-5 lg:hidden">
          <Link href="/catalogue" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-500">
            <ChevronLeft className="h-3.5 w-3.5" /> Catalogue
          </Link>
          <select
            value={items[current]?.href}
            onChange={(e) => router.push(e.target.value)}
            aria-label="Dataset items"
            className="mt-2 h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-[13.5px] text-ink-900"
          >
            {items.map((it) => (
              <option key={it.href} value={it.href}>
                {it.n} {it.label}
                {it.locked ? " (sign in)" : ""}
              </option>
            ))}
          </select>
        </div>
        {children}
      </div>
    </div>
  );
}
