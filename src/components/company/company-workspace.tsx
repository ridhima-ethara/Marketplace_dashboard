"use client";

import { displayCompany } from "@/lib/shared/company-name";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  FolderOpen,
  Info,
  Link2,
  Link2Off,
  Lock,
  ShieldAlert,
} from "lucide-react";
import type { Lead } from "@/lib/shared/lead-types";
import { buttonClass, cn } from "@/components/ui/primitives";
import { SampleExplorer } from "@/components/samples/sample-explorer";
import { signInHref } from "@/lib/shared/auth-links";
import { isShowcaseStage } from "@/lib/shared/source-schema";

export type WorkspaceItem = {
  id: string;
  kind: "sample" | "qc_report";
  label: string;
  status: "unresolved" | "resolved" | "not_a_link" | "inaccessible";
  /** For linked items: what the Drive link points to, and its indexed contents. */
  kindLabel?: string | null;
  files?: number | null;
  folders?: number | null;
};

type Neighbour = { id: string; company: string } | null;

const STATUS_TEXT: Record<WorkspaceItem["status"], string> = {
  resolved: "Linked to Drive",
  unresolved: "Not linked yet",
  inaccessible: "No access",
  not_a_link: "No file",
};

function itemMeta(it: WorkspaceItem) {
  if (it.status === "resolved" && it.kindLabel) {
    const parts = [it.kindLabel];
    // Counts only: folders and files, no data sizes.
    if (it.folders) parts.push(`${it.folders.toLocaleString()} ${it.folders === 1 ? "folder" : "folders"}`);
    if (it.files) parts.push(`${it.files.toLocaleString()} ${it.files === 1 ? "file" : "files"}`);
    return parts.join(" · ");
  }
  return `Sample · ${STATUS_TEXT[it.status]}`;
}

/** Hatched, centred panel used for locked / not-yet-available items. */
function GatePanel({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div
      className="flex min-h-[380px] flex-col items-center justify-center rounded-2xl border border-dashed border-ink-200 px-6 py-14 text-center"
      style={{
        backgroundImage:
          "repeating-linear-gradient(135deg, transparent 0 10px, color-mix(in oklab, var(--color-ink-200) 45%, transparent) 10px 11px)",
      }}
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-ink-200 bg-white text-ink-600 shadow-card">{icon}</div>
      <h3 className="mt-4 text-[17px] font-semibold text-ink-950">{title}</h3>
      <div className="mx-auto mt-2 max-w-md text-[13.5px] leading-relaxed text-ink-500">{children}</div>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function CompanyWorkspace({
  lead,
  items,
  selected,
  signedIn,
  canPreview,
  canQc,
  initialFile,
  initialFolder,
  prevCompany,
  nextCompany,
}: {
  lead: Lead;
  items: WorkspaceItem[];
  /** Selected sample item id (null only when the company has no samples). */
  selected: string | null;
  signedIn: boolean;
  canPreview: boolean;
  canQc: boolean;
  initialFile: string | null;
  initialFolder: string | null;
  prevCompany: Neighbour;
  nextCompany: Neighbour;
}) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);

  const order = items.map((i) => i.id);
  const idx = Math.max(0, selected ? order.indexOf(selected) : 0);
  const item = items[idx] ?? null;
  const hrefFor = useCallback(
    (id: string | null) => `/companies/${lead.id}${id ? `?item=${encodeURIComponent(id)}` : ""}`,
    [lead.id],
  );
  const prevHref = idx > 0 ? hrefFor(order[idx - 1]) : prevCompany ? `/companies/${prevCompany.id}` : null;
  const nextHref = idx < order.length - 1 ? hrefFor(order[idx + 1]) : nextCompany ? `/companies/${nextCompany.id}` : null;
  const prevLabel = idx > 0 ? items[idx - 1].label : prevCompany?.company;
  const nextLabel = idx < order.length - 1 ? items[idx + 1].label : nextCompany?.company;

  // J / K (and ↑ / ↓) move between items; at the ends they continue to the neighbouring company.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable || t.closest(".cm-editor")) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return; // file preview open
      if ((e.key === "j" || e.key === "ArrowDown") && nextHref) {
        e.preventDefault();
        router.push(nextHref, { scroll: false });
      }
      if ((e.key === "k" || e.key === "ArrowUp") && prevHref) {
        e.preventDefault();
        router.push(prevHref, { scroll: false });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nextHref, prevHref, router]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard unavailable: nothing to do */
    }
  };

  const here = hrefFor(item?.id ?? null);
  const name = lead.dashboard_name ?? displayCompany(lead.company);
  const title = item ? item.label : name;
  const counter = items.length ? `Sample ${idx + 1} of ${items.length}` : "No samples";

  // ---- Right-hand content --------------------------------------------------
  let content: ReactNode;
  if (!item) {
    content = (
      <GatePanel icon={<FolderOpen className="h-5 w-5" />} title="No samples to show">
        {isShowcaseStage(lead.stage)
          ? "The pipeline sheet has no sample links for this company yet."
          : `Samples are showcased once the stage is “Sample QC done”. Current stage: ${lead.stage ?? "not provided"}.`}
      </GatePanel>
    );
  } else if (!signedIn) {
    content = (
      <GatePanel
        icon={<Lock className="h-5 w-5" />}
        title="Sign in to view this sample"
        action={
          <a href={signInHref(here)} className={buttonClass("primary", "md", "bg-brand-600 hover:bg-brand-700 text-white")}>
            <Lock className="h-4 w-4" /> Continue with Google
          </a>
        }
      >
        <p>
          <strong className="font-semibold text-ink-800">What you get:</strong> {itemMeta(item)}
        </p>
        <p className="mt-2">
          The pipeline and company details are open to everyone. Sample folders, previews and downloads need your Ethara Google
          Workspace account. You&apos;ll come straight back here after signing in.
        </p>
      </GatePanel>
    );
  } else if (!(item.kind === "qc_report" ? canQc : canPreview)) {
    content = (
      <GatePanel icon={<ShieldAlert className="h-5 w-5" />} title="Samples restricted">
        Your account isn&apos;t assigned to this company, so its sample files aren&apos;t available to you. Ask an Ethara admin to
        grant access in User Management.
      </GatePanel>
    );
  } else if (item.status !== "resolved") {
    content = (
      <GatePanel icon={<Link2Off className="h-5 w-5" />} title={item.status === "inaccessible" ? "No access to this Drive item" : "Not linked to Drive yet"}>
        {item.status === "not_a_link"
          ? "The pipeline sheet describes this reference but doesn't point to a file."
          : item.status === "inaccessible"
            ? "The linked Drive item couldn't be opened with the account that verified it. Ask the owner to share it with your Ethara account."
            : "The sheet doesn't hold a verified Drive link for this reference yet. Syncing the sheet's hyperlinks, or an admin mapping it in Integrations & Settings, makes it previewable. Nothing is guessed."}
      </GatePanel>
    );
  } else {
    content = (
      <SampleExplorer
        key={item.id}
        leadId={lead.id}
        company={name}
        mappings={[]}
        canPreview={canPreview}
        canQc={canQc}
        initialFile={initialFile}
        initialFolder={initialFolder}
        focusMappingId={item.id}
      />
    );
  }

  return (
    <div className="-mx-4 -my-6 flex min-h-[calc(100vh-3.5rem)] md:-mx-8 md:-my-8">
      {/* ---- Item list ---- */}
      <aside className="hidden w-[320px] shrink-0 flex-col border-r border-ink-200 bg-ink-50/60 lg:flex">
        <div className="sticky top-14 flex max-h-[calc(100vh-3.5rem)] flex-col">
          <div className="border-b border-ink-200 px-5 pb-4 pt-5">
            <Link href="/pipeline" className="inline-flex items-center gap-1 text-[12.5px] text-ink-500 hover:text-ink-900">
              <ChevronLeft className="h-3.5 w-3.5" /> {lead.domain ?? "Pipeline"}
            </Link>
            <h2 className="mt-1.5 text-[17px] font-semibold leading-snug text-ink-950">{name}</h2>
            <p className="mt-0.5 text-[12.5px] text-ink-500">
              {lead.id}
              {lead.seller_type ? ` · ${lead.seller_type}` : ""}
            </p>
          </div>
          <ol className="flex-1 space-y-1 overflow-y-auto p-3">
            {items.map((it, i) => {
              const id = it.id;
              const active = id === item?.id;
              const locked = !signedIn;
              return (
                <li key={id}>
                  <Link
                    href={hrefFor(id)}
                    scroll={false}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex gap-3 rounded-xl border px-3 py-2.5 transition-colors",
                      active ? "border-brand-500 bg-white shadow-card ring-2 ring-brand-100" : "border-transparent hover:bg-white/70",
                    )}
                  >
                    <span className={cn("tnum w-5 shrink-0 pt-px font-mono text-[11.5px]", active ? "text-brand-600" : "text-ink-400")}>
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold leading-snug text-ink-900">{it.label}</span>
                      <span className="mt-0.5 flex items-center gap-1 text-[12px] text-ink-500">
                        {locked && <Lock className="h-3 w-3 shrink-0" />}
                        {itemMeta(it)}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
            {items.length === 0 && (
              <li className="mx-1 mt-2 rounded-xl border border-dashed border-ink-200 px-3 py-3 text-[12.5px] leading-relaxed text-ink-500">
                {isShowcaseStage(lead.stage)
                  ? "No sample links in the pipeline sheet for this company."
                  : `Samples are showcased once the stage is “Sample QC done”. Current stage: ${lead.stage ?? "not provided"}.`}
              </li>
            )}
          </ol>
        </div>
      </aside>

      {/* ---- Viewer ---- */}
      <section className="relative min-w-0 flex-1">
        <div className="tokens-light sticky top-14 z-10 flex h-11 items-center gap-3 border-b border-white/10 bg-ink-950 px-5 text-[13px] md:px-8">
          <span className="min-w-0 truncate font-semibold text-white">{title}</span>
          <span className="hidden truncate text-ink-400 sm:inline">
            {item ? (signedIn ? itemMeta(item) : "sign-in required") : "no samples"}
          </span>
          <div className="flex-1" />
          {!signedIn && (
            <a href={signInHref(here)} className="hidden items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1 text-[12px] font-medium text-ink-200 hover:bg-white/10 sm:inline-flex">
              <Lock className="h-3.5 w-3.5" /> Sign in for samples
            </a>
          )}
        </div>

        <div className="mx-auto max-w-[1180px] px-5 pb-24 pt-6 md:px-10">
          {/* Breadcrumb + actions */}
          <div className="flex flex-wrap items-center gap-3">
            <nav className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[12.5px] text-ink-500" aria-label="Breadcrumb">
              <Link href="/pipeline" className="hover:text-ink-900">
                Pipeline
              </Link>
              <span className="text-ink-300">/</span>
              <Link href={hrefFor(null)} className="truncate hover:text-ink-900">
                {name}
              </Link>
              <span className="text-ink-300">/</span>
              <span>{counter}</span>
              <span className="tnum rounded-md border border-ink-200 px-1.5 py-px font-mono text-[11px] text-ink-500">{lead.id}</span>
            </nav>
            <div className="flex items-center gap-2">
              <div className="flex">
                <button
                  onClick={() => prevHref && router.push(prevHref, { scroll: false })}
                  disabled={!prevHref}
                  className="rounded-l-lg border border-ink-200 bg-white p-1.5 text-ink-600 hover:bg-ink-50 disabled:opacity-40"
                  aria-label="Previous item (K)"
                  title="Previous (K)"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  onClick={() => nextHref && router.push(nextHref, { scroll: false })}
                  disabled={!nextHref}
                  className="-ml-px rounded-r-lg border border-ink-200 bg-white p-1.5 text-ink-600 hover:bg-ink-50 disabled:opacity-40"
                  aria-label="Next item (J)"
                  title="Next (J)"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </div>
              {item && !signedIn && (
                <a href={signInHref(here)} className={buttonClass("primary", "sm", "bg-brand-600 text-white hover:bg-brand-700")}>
                  <Lock className="h-3.5 w-3.5" /> Sign in to view
                </a>
              )}
              <button onClick={copyLink} className={buttonClass("secondary", "sm")}>
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>

          {/* Title + chips */}
          <h1 className="mt-4 text-[26px] font-semibold leading-tight tracking-tight text-ink-950">{title}</h1>
          {(item ? lead.data_offered : lead.total_volume) && (
            <p className="mt-3 max-w-3xl text-[14px] leading-relaxed text-ink-600">{item ? lead.data_offered : lead.total_volume}</p>
          )}

          <div className="mt-6">{content}</div>

          <p className="mt-8 flex items-center gap-1.5 text-[12px] text-ink-400">
            <Info className="h-3.5 w-3.5" />
            Claimed figures are shown exactly as recorded in the pipeline tracker and are not verified volumes.
          </p>
        </div>

        {/* Large prev / next arrows */}
        {prevHref && (
          <button
            onClick={() => router.push(prevHref, { scroll: false })}
            className="fixed bottom-6 left-4 z-20 hidden h-14 w-14 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-800 shadow-pop transition-transform hover:scale-105 lg:left-[600px] xl:flex"
            aria-label={`Previous: ${prevLabel}`}
            title={`Previous: ${prevLabel} (K)`}
          >
            <ArrowLeft className="h-6 w-6" />
          </button>
        )}
        {nextHref && (
          <button
            onClick={() => router.push(nextHref, { scroll: false })}
            className="fixed bottom-6 right-6 z-20 flex h-14 w-14 items-center justify-center rounded-full border border-ink-200 bg-white text-ink-800 shadow-pop transition-transform hover:scale-105"
            aria-label={`Next: ${nextLabel}`}
            title={`Next: ${nextLabel} (J)`}
          >
            <ArrowRight className="h-6 w-6" />
          </button>
        )}
      </section>
    </div>
  );
}
