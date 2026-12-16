import Link from "next/link";
import { ChevronRight, Folder, Lock, Search, X } from "lucide-react";
import { cn } from "@/components/ui/primitives";
import { KindIcon } from "@/components/samples/file-table";
import { KIND_LABEL, previewKind } from "@/lib/shared/file-types";
import { formatBytes } from "@/lib/shared/format";
import { datasetFileHref, datasetFilesHref, datasetHref, type CatalogueDataset, type DatasetFile, type FileTotals, type FolderEntry } from "@/lib/shared/catalogue";

const n = (v: number) => v.toLocaleString("en-US");

function FileRow({ slug, f, signedIn, showFolder }: { slug: string; f: DatasetFile; signedIn: boolean; showFolder?: boolean }) {
  const kind = previewKind(f.name, f.mime_type);
  return (
    <li>
      <Link href={datasetFileHref(slug, f.id)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50">
        <KindIcon kind={kind} className="h-4 w-4 shrink-0 text-ink-400" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] text-ink-900">{f.name}</span>
          {showFolder && f.folder && <span className="block truncate text-[12px] text-ink-500">{f.folder}</span>}
        </span>
        <span className="hidden w-32 shrink-0 text-[12.5px] text-ink-500 sm:block">{KIND_LABEL[kind] ?? "File"}</span>
        <span className="tnum w-20 shrink-0 text-right text-[12.5px] text-ink-500">{formatBytes(f.size_bytes)}</span>
        {!signedIn && <Lock className="h-3.5 w-3.5 shrink-0 text-ink-400" aria-label="Sign in to view" />}
      </Link>
    </li>
  );
}

/**
 * Every file of a dataset, a folder at a time (or a search across all of
 * them). Server-rendered from the file index; nothing is fetched from where
 * the files are kept until one is opened.
 */
export function FileBrowser({
  dataset,
  totals,
  folder,
  q,
  page,
  perPage,
  listing,
  results,
  signedIn,
}: {
  dataset: CatalogueDataset;
  totals: FileTotals;
  folder: string;
  q: string;
  page: number;
  perPage: number;
  listing: { folders: FolderEntry[]; files: DatasetFile[]; total: number } | null;
  results: DatasetFile[] | null;
  signedIn: boolean;
}) {
  const parts = folder ? folder.split("/") : [];
  const pages = listing ? Math.max(1, Math.ceil(listing.total / perPage)) : 1;

  return (
    <div className="max-w-5xl">
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] text-ink-500">
        <Link href="/catalogue" className="hover:text-ink-900">
          Catalogue
        </Link>
        <span className="text-ink-300">/</span>
        <Link href={datasetHref(dataset.slug)} className="truncate hover:text-ink-900">
          {dataset.title}
        </Link>
        <span className="text-ink-300">/</span>
        <span className="text-ink-700">All files</span>
      </nav>

      <h1 className="mt-4 text-[24px] font-semibold leading-tight tracking-tight text-ink-950">All files</h1>
      <p className="mt-1.5 text-[13.5px] text-ink-600">
        {n(totals.count)} files · {formatBytes(totals.bytes)}
        {!signedIn && " · Sign in to open them"}
      </p>

      <form method="get" className="relative mt-5 max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input
          name="q"
          defaultValue={q}
          placeholder="Search file and folder names"
          aria-label="Search file and folder names"
          className="h-10 w-full rounded-lg border border-ink-200 bg-white pl-9 pr-9 text-[13.5px] text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100"
        />
        {q && (
          <Link
            href={datasetFilesHref(dataset.slug)}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-400 hover:text-ink-700"
          >
            <X className="h-3.5 w-3.5" />
          </Link>
        )}
      </form>

      {results ? (
        <section className="mt-5 overflow-hidden rounded-xl border border-ink-200/80 bg-white shadow-card">
          <div className="border-b border-ink-100 px-4 py-2.5 text-[12.5px] text-ink-500">
            {results.length === 200 ? "First 200 matches" : `${n(results.length)} match${results.length === 1 ? "" : "es"}`} for “{q}”
          </div>
          {results.length ? (
            <ul className="divide-y divide-ink-100">
              {results.map((f) => (
                <FileRow key={f.id} slug={dataset.slug} f={f} signedIn={signedIn} showFolder />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-[13.5px] text-ink-500">No files match.</p>
          )}
        </section>
      ) : (
        listing && (
          <>
            <nav aria-label="Folder" className="mt-5 flex flex-wrap items-center gap-1 text-[13px]">
              <Link href={datasetFilesHref(dataset.slug)} className={cn("rounded px-1.5 py-0.5", parts.length ? "text-brand-700 hover:bg-brand-50" : "font-medium text-ink-900")}>
                All folders
              </Link>
              {parts.map((p, i) => {
                const path = parts.slice(0, i + 1).join("/");
                const last = i === parts.length - 1;
                return (
                  <span key={path} className="flex items-center gap-1">
                    <ChevronRight className="h-3.5 w-3.5 text-ink-300" />
                    {last ? (
                      <span className="px-1.5 py-0.5 font-medium text-ink-900">{p}</span>
                    ) : (
                      <Link href={datasetFilesHref(dataset.slug, { folder: path })} className="rounded px-1.5 py-0.5 text-brand-700 hover:bg-brand-50">
                        {p}
                      </Link>
                    )}
                  </span>
                );
              })}
            </nav>

            <section className="mt-3 overflow-hidden rounded-xl border border-ink-200/80 bg-white shadow-card">
              {listing.folders.length > 0 && (
                <ul className="divide-y divide-ink-100 border-b border-ink-100">
                  {listing.folders.map((d) => (
                    <li key={d.path}>
                      <Link href={datasetFilesHref(dataset.slug, { folder: d.path })} className="flex items-center gap-3 px-4 py-2.5 hover:bg-ink-50">
                        <Folder className="h-4 w-4 shrink-0 text-brand-600" />
                        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink-900">{d.name}</span>
                        <span className="tnum hidden w-32 shrink-0 text-[12.5px] text-ink-500 sm:block">
                          {n(d.files)} file{d.files === 1 ? "" : "s"}
                        </span>
                        <span className="tnum w-20 shrink-0 text-right text-[12.5px] text-ink-500">{formatBytes(d.bytes)}</span>
                        {!signedIn && <span className="w-3.5 shrink-0" />}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {listing.files.length > 0 && (
                <ul className="divide-y divide-ink-100">
                  {listing.files.map((f) => (
                    <FileRow key={f.id} slug={dataset.slug} f={f} signedIn={signedIn} />
                  ))}
                </ul>
              )}
              {listing.folders.length === 0 && listing.files.length === 0 && <p className="px-4 py-8 text-center text-[13.5px] text-ink-500">This folder is empty.</p>}
            </section>

            {pages > 1 && (
              <div className="mt-4 flex items-center justify-between text-[13px] text-ink-600">
                <span>
                  Files {n((page - 1) * perPage + 1)} to {n(Math.min(page * perPage, listing.total))} of {n(listing.total)}
                </span>
                <span className="flex gap-2">
                  {page > 1 && (
                    <Link href={datasetFilesHref(dataset.slug, { folder, page: page - 1 })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                      Previous
                    </Link>
                  )}
                  {page < pages && (
                    <Link href={datasetFilesHref(dataset.slug, { folder, page: page + 1 })} className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 hover:bg-ink-50">
                      Next
                    </Link>
                  )}
                </span>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
