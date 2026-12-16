"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronRight, ChevronUp, Link2, Lock, LogIn, Send } from "lucide-react";
import { Badge, buttonClass, cn } from "@/components/ui/primitives";
import { ViewerBody, KIND_LABEL } from "@/components/viewers/file-viewer";
import { KindIcon } from "@/components/samples/file-table";
import { extOf, previewKind } from "@/lib/shared/file-types";
import { formatBytes, formatDateIST } from "@/lib/shared/format";
import { signInHref } from "@/lib/shared/auth-links";
import { datasetFileHref, datasetFilesHref, datasetHref, fileContentUrl, sampleContentUrl, sampleLocked, type CatalogueDataset, type DatasetFile, type FileTotals, type CatalogueSample, type EnquiryInterest } from "@/lib/shared/catalogue";
import { CategoryIcon } from "./category-icon";
import { EnquiryDialog } from "./enquiry-dialog";
import { typingTarget } from "./dataset-frame";

function CopyLink() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard
          ?.writeText(window.location.href)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          })
          .catch(() => {}); // Clipboard blocked: nothing to show.
      }}
      className={buttonClass("secondary", "sm")}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

/** Sign-in that comes back to the page currently open. */
function useSignInHref() {
  return signInHref(usePathname());
}

function RequestButton({ dataset, label, interest, signedIn }: { dataset: CatalogueDataset; label: string; interest?: EnquiryInterest; signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const signIn = useSignInHref();
  if (!signedIn)
    return (
      <a href={signIn} className={buttonClass("primary", "sm", "bg-brand-600 hover:bg-brand-700")}>
        <Send className="h-3.5 w-3.5" /> {label}
      </a>
    );
  return (
    <>
      <button onClick={() => setOpen(true)} className={buttonClass("primary", "sm", "bg-brand-600 hover:bg-brand-700")}>
        <Send className="h-3.5 w-3.5" /> {label}
      </button>
      {open && <EnquiryDialog datasets={[{ slug: dataset.slug, title: dataset.title }]} initialSlug={dataset.slug} initialInterest={interest} onClose={() => setOpen(false)} />}
    </>
  );
}

function Crumbs({ parts }: { parts: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] text-ink-500">
      {parts.map((p, i) => (
        <span key={i} className="flex min-w-0 items-center gap-1.5">
          {i > 0 && <span className="text-ink-300">/</span>}
          {p.href ? (
            <Link href={p.href} className="truncate hover:text-ink-900">
              {p.label}
            </Link>
          ) : (
            <span className="truncate text-ink-700">{p.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

function StatsRow({ stats }: { stats: [string, string | null | undefined][] }) {
  const shown = stats.filter(([, v]) => v);
  if (!shown.length) return null;
  return (
    <dl className="mt-6 grid border-y border-ink-200/80 sm:grid-cols-2 lg:grid-cols-4">
      {shown.map(([k, v], i) => (
        <div key={k} className={cn("px-0 py-4 sm:px-5", i > 0 && "sm:border-l sm:border-ink-200/80", i === 0 && "sm:pl-0")}>
          <dt className="text-[12.5px] text-ink-500">{k}</dt>
          <dd className="mt-1 text-[16px] font-semibold leading-snug text-ink-950">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---- Dataset overview -------------------------------------------------------------

export function DatasetOverview({
  dataset,
  samples,
  files,
  signedIn,
}: {
  dataset: CatalogueDataset;
  samples: CatalogueSample[];
  files: FileTotals | null;
  signedIn: boolean;
}) {
  const [tab, setTab] = useState<"overview" | "samples">("overview");
  const [asking, setAsking] = useState(false);
  const signIn = useSignInHref();
  const first = samples[0];
  const meta = [dataset.category, dataset.modality, dataset.languages, dataset.regions].filter(Boolean);

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Crumbs parts={[{ label: "Catalogue", href: "/catalogue" }, { label: dataset.category }]} />
        <div className="flex items-center gap-2">
          <RequestButton dataset={dataset} label="Request full dataset" signedIn={signedIn} />
          <CopyLink />
        </div>
      </div>

      <h1 className="mt-4 text-[26px] font-semibold leading-tight tracking-tight text-ink-950 md:text-[30px]">{dataset.title}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] text-ink-600">
        <CategoryIcon category={dataset.category} className="h-4 w-4 text-ink-400" />
        {meta.map((m, i) => (
          <span key={i} className="flex items-center gap-2">
            {i > 0 && <span className="text-ink-300">·</span>}
            {m}
          </span>
        ))}
        {dataset.status === "draft" && <Badge tone="warning">Draft: staff only</Badge>}
      </div>

      <StatsRow
        stats={[
          ["Volume", dataset.volume],
          ["Formats", dataset.formats.join(", ") || null],
          ["Samples", `${samples.length} file${samples.length === 1 ? "" : "s"}`],
          ["Files to browse", files ? `${files.count.toLocaleString("en-US")} · ${formatBytes(files.bytes)}` : null],
        ]}
      />

      <div className="mt-6 flex gap-1" role="tablist">
        {(
          [
            ["overview", "Overview", null],
            ["samples", "Samples", samples.length],
          ] as const
        ).map(([k, label, n]) => (
          <button
            key={k}
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13.5px] font-medium transition-colors",
              tab === k ? "bg-ink-100 text-ink-950" : "text-ink-600 hover:text-ink-950",
            )}
          >
            {label}
            {n !== null && <span className="tnum text-[12px] text-ink-400">{n}</span>}
          </button>
        ))}
      </div>

      {tab === "overview" ? (
        <div className="mt-4 space-y-4">
          <section className="rounded-xl border border-ink-200/80 bg-white p-6 shadow-card">
            <h2 className="border-b border-ink-100 pb-3 text-[16px] font-semibold text-ink-950">About this dataset</h2>
            <div className="mt-4 space-y-3 text-[14.5px] leading-relaxed text-ink-700">
              {dataset.summary && <p>{dataset.summary}</p>}
              {dataset.description.split(/\n{2,}/).filter(Boolean).map((p, i) => (
                <p key={i} className="whitespace-pre-line">
                  {p}
                </p>
              ))}
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              {first && (
                <Link
                  href={datasetHref(dataset.slug, first.id)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800"
                >
                  Open the first sample <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              {files && (
                <Link
                  href={datasetFilesHref(dataset.slug)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-ink-200 bg-white px-4 text-[13.5px] font-medium text-ink-900 hover:bg-ink-50"
                >
                  Browse all {files.count.toLocaleString("en-US")} files
                </Link>
              )}
              {signedIn ? (
                <button onClick={() => setAsking(true)} className="inline-flex items-center gap-1 text-[13.5px] font-medium text-brand-700 hover:underline">
                  Ask about this dataset <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <a href={signIn} className="inline-flex items-center gap-1 text-[13.5px] font-medium text-brand-700 hover:underline">
                  Sign in to see every sample <ArrowRight className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-ink-200/80 bg-white p-6 shadow-card">
            <h2 className="border-b border-ink-100 pb-3 text-[16px] font-semibold text-ink-950">Details</h2>
            <dl className="mt-4 grid gap-x-8 gap-y-3 text-[14px] sm:grid-cols-[180px_1fr]">
              {(
                [
                  ["Category", dataset.category],
                  ["Modality", dataset.modality],
                  ["Formats", dataset.formats.join(", ") || null],
                  ["Volume", dataset.volume],
                  ["Languages", dataset.languages],
                  ["Regions", dataset.regions],
                ] as const
              )
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-ink-500">{k}</dt>
                    <dd className="text-ink-900">{v}</dd>
                  </div>
                ))}
            </dl>
          </section>
        </div>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {samples.length === 0 && (
            <li className="rounded-xl border border-dashed border-ink-300 bg-white px-6 py-8 text-center text-[13.5px] text-ink-600">
              Samples on request.
            </li>
          )}
          {samples.map((s, i) => {
            const kind = previewKind(s.file_name, s.mime_type);
            const locked = sampleLocked(i, signedIn);
            return (
              <li key={s.id}>
                <Link
                  href={datasetHref(dataset.slug, s.id)}
                  className="flex items-start gap-4 rounded-xl border border-ink-200/80 bg-white p-4 shadow-card transition hover:border-brand-300"
                >
                  <span className="tnum pt-1 text-[12.5px] text-ink-400">{String(i + 1).padStart(2, "0")}</span>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                    <KindIcon kind={kind} className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14.5px] font-medium text-ink-950">{s.title}</span>
                    {s.description && <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-600">{s.description}</span>}
                    <span className="mt-1 block text-[12px] text-ink-400">
                      {KIND_LABEL[kind] ?? "File"} · {formatBytes(s.size_bytes)}
                    </span>
                  </span>
                  {locked ? (
                    <Lock className="mt-2 h-4 w-4 shrink-0 text-ink-400" aria-label="Sign in to view" />
                  ) : (
                    <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-ink-300" />
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {asking && (
        <EnquiryDialog datasets={[{ slug: dataset.slug, title: dataset.title }]} initialSlug={dataset.slug} initialInterest="other" onClose={() => setAsking(false)} />
      )}
    </div>
  );
}

// ---- One sample -------------------------------------------------------------------

function FileDetails({ sample, index, total }: { sample: CatalogueSample; index: number; total: number }) {
  const kind = previewKind(sample.file_name, sample.mime_type);
  const rows: [string, string][] = [
    ["File name", sample.file_name],
    ["Type", `${KIND_LABEL[kind] ?? "File"} (${sample.mime_type})`],
    ["Size", `${formatBytes(sample.size_bytes)} (${sample.size_bytes.toLocaleString("en-US")} bytes)`],
    ["SHA-256", sample.sha256],
    ["Added", formatDateIST(sample.created_at)],
    ["Position", `Sample ${index + 1} of ${total}`],
  ];
  return (
    <details className="group rounded-xl border border-ink-200/80 bg-white shadow-card">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-5 py-3.5 text-[13.5px] font-medium text-ink-800 hover:text-ink-950">
        <ChevronRight className="h-4 w-4 text-ink-400 transition-transform group-open:rotate-90" /> File details
      </summary>
      <dl className="grid gap-x-6 gap-y-2 px-5 pb-5 text-[13px] sm:grid-cols-[130px_1fr]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-400">{k}</dt>
            <dd className={cn("min-w-0 break-all text-ink-800", k === "SHA-256" && "font-mono text-[12px]")}>{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export function SampleView({
  dataset,
  samples,
  index,
  signedIn,
}: {
  dataset: CatalogueDataset;
  samples: CatalogueSample[];
  index: number;
  signedIn: boolean;
}) {
  const sample = samples[index];
  const locked = sampleLocked(index, signedIn);
  const signIn = useSignInHref();
  const prev = samples[index - 1];
  const next = samples[index + 1];
  const kind = previewKind(sample.file_name, sample.mime_type);
  const ext = extOf(sample.file_name).toUpperCase();
  const navBtn = "flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 hover:bg-ink-50 hover:text-ink-950";
  const navOff = "flex h-8 w-8 items-center justify-center rounded-lg border border-ink-100 text-ink-300";

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Crumbs
          parts={[
            { label: "Catalogue", href: "/catalogue" },
            { label: dataset.title, href: datasetHref(dataset.slug) },
            { label: `Sample ${index + 1} of ${samples.length}` },
          ]}
        />
        <div className="flex items-center gap-2">
          {prev ? (
            <Link href={datasetHref(dataset.slug, prev.id)} className={navBtn} aria-label="Previous sample" title="Previous (K)">
              <ChevronUp className="h-4 w-4" />
            </Link>
          ) : (
            <span className={navOff} aria-hidden>
              <ChevronUp className="h-4 w-4" />
            </span>
          )}
          {next ? (
            <Link href={datasetHref(dataset.slug, next.id)} className={navBtn} aria-label="Next sample" title="Next (J)">
              <ChevronDown className="h-4 w-4" />
            </Link>
          ) : (
            <span className={navOff} aria-hidden>
              <ChevronDown className="h-4 w-4" />
            </span>
          )}
          <RequestButton dataset={dataset} label="Request larger set" signedIn={signedIn} />
          <CopyLink />
        </div>
      </div>

      <h1 className="mt-4 text-[24px] font-semibold leading-tight tracking-tight text-ink-950 md:text-[27px]">{sample.title}</h1>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px]">
        <span className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">
          <CategoryIcon category={dataset.category} className="h-3.5 w-3.5" />
          {dataset.category}
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">
          <KindIcon kind={kind} className="h-3.5 w-3.5" />
          {KIND_LABEL[kind] ?? "File"}
        </span>
        {ext && <span className="rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">{ext}</span>}
        <span className="rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">{formatBytes(sample.size_bytes)}</span>
        {dataset.status === "draft" && <Badge tone="warning">Draft: staff only</Badge>}
      </div>
      {sample.description && <p className="mt-3 max-w-4xl text-[14px] leading-relaxed text-ink-600">{sample.description}</p>}

      <div className="mt-5 h-[72vh] min-h-[520px] overflow-hidden rounded-xl border border-ink-200/80 bg-white shadow-card">
        {locked ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 bg-ink-50/60 px-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-ink-600 shadow-card ring-1 ring-ink-200/80">
              <Lock className="h-5 w-5" />
            </span>
            <div className="text-[16px] font-semibold text-ink-950">Sign in to view this sample</div>
            <a
              href={signIn}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800"
            >
              <LogIn className="h-4 w-4" /> Sign in with Google
            </a>
          </div>
        ) : (
          <ViewerBody
            key={sample.id}
            file={{ id: sample.id, name: sample.file_name, mimeType: sample.mime_type, size: sample.size_bytes, modifiedTime: sample.created_at }}
            canDownload={false}
            hrefFor={() => sampleContentUrl(sample.id, "preview")}
          />
        )}
      </div>

      <div className="mt-4">
        <FileDetails sample={sample} index={index} total={samples.length} />
      </div>
    </div>
  );
}

// ---- One file of the full set ----------------------------------------------------

function LockedPanel({ signIn, what }: { signIn: string; what: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 bg-ink-50/60 px-6 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-ink-600 shadow-card ring-1 ring-ink-200/80">
        <Lock className="h-5 w-5" />
      </span>
      <div className="text-[16px] font-semibold text-ink-950">Sign in to view this {what}</div>
      <a href={signIn} className="inline-flex h-10 items-center gap-2 rounded-lg bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800">
        <LogIn className="h-4 w-4" /> Sign in with Google
      </a>
    </div>
  );
}

export function FileView({
  dataset,
  file,
  nav,
  signedIn,
}: {
  dataset: CatalogueDataset;
  file: DatasetFile;
  nav: { position: number; total: number; prev: string | null; next: string | null };
  signedIn: boolean;
}) {
  const signIn = useSignInHref();
  const router = useRouter();
  const kind = previewKind(file.name, file.mime_type);
  const ext = extOf(file.name).toUpperCase();

  // J and K move between files in this folder.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || typingTarget(e) || document.fullscreenElement) return;
      const k = e.key.toLowerCase();
      const to = k === "j" ? nav.next : k === "k" ? nav.prev : null;
      if (!to) return;
      e.preventDefault();
      router.push(datasetFileHref(dataset.slug, to));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav.next, nav.prev, dataset.slug, router]);
  const parts = file.folder ? file.folder.split("/") : [];
  const navBtn = "flex h-8 w-8 items-center justify-center rounded-lg border border-ink-200 bg-white text-ink-600 hover:bg-ink-50 hover:text-ink-950";
  const navOff = "flex h-8 w-8 items-center justify-center rounded-lg border border-ink-100 text-ink-300";

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Crumbs
          parts={[
            { label: "Catalogue", href: "/catalogue" },
            { label: dataset.title, href: datasetHref(dataset.slug) },
            { label: "All files", href: datasetFilesHref(dataset.slug) },
            ...parts.map((p, i) => ({ label: p, href: datasetFilesHref(dataset.slug, { folder: parts.slice(0, i + 1).join("/") }) })),
          ]}
        />
        <div className="flex items-center gap-2">
          <span className="tnum text-[12.5px] text-ink-500">
            {nav.position} of {nav.total}
          </span>
          {nav.prev ? (
            <Link href={datasetFileHref(dataset.slug, nav.prev)} className={navBtn} aria-label="Previous file in this folder" title="Previous (K)">
              <ChevronUp className="h-4 w-4" />
            </Link>
          ) : (
            <span className={navOff} aria-hidden>
              <ChevronUp className="h-4 w-4" />
            </span>
          )}
          {nav.next ? (
            <Link href={datasetFileHref(dataset.slug, nav.next)} className={navBtn} aria-label="Next file in this folder" title="Next (J)">
              <ChevronDown className="h-4 w-4" />
            </Link>
          ) : (
            <span className={navOff} aria-hidden>
              <ChevronDown className="h-4 w-4" />
            </span>
          )}
          <RequestButton dataset={dataset} label="Request larger set" signedIn={signedIn} />
          <CopyLink />
        </div>
      </div>

      <h1 className="mt-4 break-all text-[22px] font-semibold leading-tight tracking-tight text-ink-950 md:text-[25px]">{file.name}</h1>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px]">
        <span className="inline-flex items-center gap-1 rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">
          <KindIcon kind={kind} className="h-3.5 w-3.5" />
          {KIND_LABEL[kind] ?? "File"}
        </span>
        {ext && <span className="rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">{ext}</span>}
        <span className="rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-700">{formatBytes(file.size_bytes)}</span>
        {file.folder && <span className="truncate rounded-md border border-ink-200 bg-white px-2 py-0.5 text-ink-500">{file.folder}</span>}
      </div>

      <div className="mt-5 h-[72vh] min-h-[520px] overflow-hidden rounded-xl border border-ink-200/80 bg-white shadow-card">
        {signedIn ? (
          <ViewerBody
            key={file.id}
            file={{ id: file.id, name: file.name, mimeType: file.mime_type, size: file.size_bytes, modifiedTime: file.modified_at ?? "" }}
            canDownload={false}
            hrefFor={() => fileContentUrl(file.id)}
          />
        ) : (
          <LockedPanel signIn={signIn} what="file" />
        )}
      </div>
    </div>
  );
}
