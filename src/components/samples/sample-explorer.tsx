"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronRight,
  File as FileIcon,
  Folder,
  FolderOpen,
  HardDrive,
  Link2Off,
  RefreshCw,
  Search,
  ShieldCheck,
  ScanSearch,
} from "lucide-react";
import { apiFetch, useApi, type ApiError } from "@/lib/client/fetch";
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton, buttonClass, cn } from "@/components/ui/primitives";
import { PreviewPanel } from "./preview-panel";
import type { ViewerFile } from "@/components/viewers/common";

export type MappingSummary = { id: number; kind: "sample" | "qc_report"; label: string; status: string };

type SamplesResponse = {
  mappings: {
    id: number;
    kind: "sample" | "qc_report";
    label: string;
    status: "unresolved" | "resolved" | "not_a_link" | "inaccessible";
    driveId: string | null;
    driveMime: string | null;
    driveName: string | null;
    note: string | null;
  }[];
  index: { files: number; folders: number; bytes: number };
  driveConnected: boolean;
  canDownload: boolean;
};

import { FileTable, FolderSections, ViewToggle, useFileView, type Crumb, type Item } from "./file-table";
type FolderResponse = { folder: { id: string; name: string }; crumbs: Crumb[]; items: Item[]; fromCache: boolean };
type SearchHit = Item & { crumbs: Crumb[]; parentId: string };

const FOLDER_MIME = "application/vnd.google-apps.folder";

function syncUrl(folder: string | null, file: string | null) {
  const u = new URL(window.location.href);
  if (folder) u.searchParams.set("folder", folder);
  else u.searchParams.delete("folder");
  if (file) u.searchParams.set("file", file);
  else u.searchParams.delete("file");
  window.history.replaceState(window.history.state, "", u.toString());
}

function StatusBadge({ status }: { status: SamplesResponse["mappings"][number]["status"] }) {
  if (status === "resolved") return <Badge tone="success">Linked</Badge>;
  if (status === "inaccessible") return <Badge tone="danger">No access</Badge>;
  if (status === "not_a_link") return <Badge tone="muted">No resource</Badge>;
  return <Badge tone="warning">Unmapped</Badge>;
}

function DriveErrorState({ error, onRetry, returnTo }: { error: ApiError; onRetry: () => void; returnTo: string }) {
  if (error.code === "google_reauth_required")
    return (
      <EmptyState
        icon={<HardDrive className="h-5 w-5" />}
        title="Reconnect Google Drive"
        description="Your Google Drive authorisation has expired or wasn't granted. Reconnect with read-only Drive access to load samples."
        action={
          <a className={buttonClass("primary")} href={`/api/auth/drive?consent=1&returnTo=${encodeURIComponent(returnTo)}`}>
            Reconnect Google Drive
          </a>
        }
      />
    );
  const title =
    error.code === "drive_forbidden"
      ? "Your Google account can't open this item"
      : error.code === "drive_not_found"
        ? "This item no longer exists in Drive"
        : error.code === "drive_rate_limited"
          ? "Google Drive is rate limiting requests"
          : "Couldn't load from Google Drive";
  const desc =
    error.code === "drive_forbidden"
      ? "It hasn't been shared with you, or your Workspace restricts access. Ask the owner to share it with your Ethara account."
      : error.code === "drive_not_found"
        ? "It may have been deleted, moved to trash, or un-shared. An admin can re-map this reference."
        : error.message;
  return <ErrorState title={title} message={desc} onRetry={onRetry} />;
}

export function SampleExplorer({
  leadId,
  company,
  canPreview,
  canQc,
  initialFile,
  initialFolder,
  focusMappingId,
}: {
  leadId: string;
  company: string;
  mappings: MappingSummary[];
  canPreview: boolean;
  canQc: boolean;
  initialFile: string | null;
  initialFolder: string | null;
  /** Show only this reference (the company workspace's selected item), without the reference list. */
  focusMappingId?: string;
}) {
  const samples = useApi<SamplesResponse>(canPreview || canQc ? `/api/companies/${leadId}/samples` : null);
  const [chosenRoot, setRootId] = useState<number | null>(null);
  const [chosenFolder, setFolderId] = useState<string | null>(initialFolder);
  const [refreshKey, setRefreshKey] = useState(0);
  const [filter, setFilter] = useState("");
  const [deep, setDeep] = useState(false);
  const [hitState, setHitState] = useState<{ q: string; results: SearchHit[] } | null>(null);
  const [indexing, setIndexing] = useState(false);
  const [indexMsg, setIndexMsg] = useState<string | null>(null);
  const [view] = useFileView();
  const [preview, setPreview] = useState<{ file: ViewerFile; siblings: ViewerFile[]; crumbs: Crumb[] } | null>(null);

  const mappings = samples.data?.mappings ?? [];
  const roots = mappings.filter((m) => m.status === "resolved");
  // Default to the first linked folder until the user picks a reference.
  const defaultRoot = roots.find((m) => m.driveMime === FOLDER_MIME) ?? null;
  const focused = focusMappingId ? (mappings.find((m) => String(m.id) === focusMappingId) ?? null) : null;
  const rootId = focusMappingId ? (focused?.id ?? null) : (chosenRoot ?? defaultRoot?.id ?? null);
  const root = mappings.find((m) => m.id === rootId) ?? null;
  const folderId = focusMappingId
    ? (chosenFolder ?? (focused?.status === "resolved" && focused.driveMime === FOLDER_MIME ? focused.driveId : null))
    : (chosenFolder ?? (chosenRoot === null ? (defaultRoot?.driveId ?? null) : null));

  // Search across all indexed folders shows results only for the current query.
  const searchQ = deep && filter.trim().length >= 2 ? filter.trim() : "";
  const hits = searchQ && hitState?.q === searchQ ? hitState.results : null;

  const folderUrl =
    folderId && samples.data?.driveConnected
      ? `/api/companies/${leadId}/drive/folders/${encodeURIComponent(folderId)}${refreshKey ? `?refresh=1&k=${refreshKey}` : ""}`
      : null;
  const folder = useApi<FolderResponse>(folderUrl);

  // Deep link to a file (?file=…): look up its metadata then open the viewer.
  useEffect(() => {
    if (!initialFile || !samples.data?.driveConnected) return;
    apiFetch<{ id: string; name: string; mimeType: string; size: number | null; modifiedTime: string | null; crumbs: Crumb[] }>(
      `/api/companies/${leadId}/drive/files/${encodeURIComponent(initialFile)}/meta`,
    )
      .then((m) => setPreview({ file: m, siblings: [m], crumbs: m.crumbs }))
      .catch(() => {});
  }, [initialFile, leadId, samples.data?.driveConnected]);

  const openRoot = (m: SamplesResponse["mappings"][number]) => {
    setRootId(m.id);
    setFilter("");
    if (m.driveMime === FOLDER_MIME) {
      setFolderId(m.driveId);
      syncUrl(m.driveId, null);
    } else if (m.driveId) {
      setFolderId(null);
      apiFetch<ViewerFile & { crumbs: Crumb[] }>(`/api/companies/${leadId}/drive/files/${encodeURIComponent(m.driveId)}/meta`)
        .then((meta) => openFile(meta, [meta], []))
        .catch((e: ApiError) => setIndexMsg(e.message));
    }
  };

  const openFolder = (id: string) => {
    setFolderId(id);
    setFilter("");
    syncUrl(id, null);
  };

  const openFile = useCallback((file: ViewerFile, siblings: ViewerFile[], crumbs: Crumb[]) => {
    setPreview({ file, siblings, crumbs });
    syncUrl(new URL(window.location.href).searchParams.get("folder"), file.id);
  }, []);

  const closePreview = () => {
    setPreview(null);
    syncUrl(folderId, null);
  };

  // Search across all indexed folders for this company.
  useEffect(() => {
    if (!searchQ) return;
    const t = setTimeout(() => {
      apiFetch<{ results: SearchHit[] }>(`/api/companies/${leadId}/drive/search?q=${encodeURIComponent(searchQ)}`)
        .then((r) => setHitState({ q: searchQ, results: r.results }))
        .catch(() => setHitState({ q: searchQ, results: [] }));
    }, 300);
    return () => clearTimeout(t);
  }, [searchQ, leadId]);

  const runIndex = async () => {
    setIndexing(true);
    setIndexMsg(null);
    try {
      const r = await apiFetch<{ folders: number; items: number; truncated: boolean }>(`/api/companies/${leadId}/drive/index`, { method: "POST" });
      setIndexMsg(`Indexed ${r.items.toLocaleString()} items across ${r.folders} folders${r.truncated ? " (stopped at the 5,000-item limit)" : ""}.`);
      samples.reload();
    } catch (e) {
      setIndexMsg((e as Error).message);
    } finally {
      setIndexing(false);
    }
  };

  if (!canPreview && !canQc) return null;

  const items = folder.data?.items ?? [];
  const visible = filter && !deep ? items.filter((i) => i.name.toLowerCase().includes(filter.toLowerCase())) : items;
  const files = items.filter((i) => !i.isFolder);
  const folders = items.filter((i) => i.isFolder);
  const returnTo = typeof window === "undefined" ? `/companies/${leadId}` : window.location.pathname + window.location.search;

  return (
    <Card className="overflow-hidden">
      <div
        className={cn(
          "flex flex-col gap-3 border-b border-ink-100 px-5 py-4 md:flex-row md:items-center md:justify-between",
          focusMappingId && "hidden",
        )}
      >
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold text-ink-950">
            <FolderOpen className="h-5 w-5 text-brand-600" /> Samples &amp; Files
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-500">
            Seller samples and QC reports, fetched from Google Drive with your own account and previewed here.
          </p>
        </div>
        {samples.data && (
          <div className="tnum flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-500">
            <span>
              <strong className="text-ink-900">{roots.length}</strong> of {mappings.filter((m) => m.status !== "not_a_link").length} references linked
            </span>
            {samples.data.index.files > 0 && (
              <span>
                <strong className="text-ink-900">{samples.data.index.files.toLocaleString()}</strong> files indexed ·{" "}
                {samples.data.index.folders.toLocaleString()} folders
              </span>
            )}
            {canPreview && roots.some((r) => r.driveMime === FOLDER_MIME) && samples.data.driveConnected && (
              <Button size="sm" onClick={runIndex} disabled={indexing}>
                <ScanSearch className={cn("h-3.5 w-3.5", indexing && "animate-pulse")} />
                {indexing ? "Indexing…" : "Index all folders"}
              </Button>
            )}
          </div>
        )}
      </div>
      {indexMsg && <div className="border-b border-ink-100 bg-ink-50 px-5 py-2 text-[12.5px] text-ink-600">{indexMsg}</div>}

      {samples.loading && !samples.data ? (
        <div className="grid gap-4 p-5 md:grid-cols-[260px_1fr]">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : samples.error ? (
        <ErrorState message={samples.error.message} onRetry={samples.reload} />
      ) : (
        <>
          {!samples.data!.driveConnected && (
            <div className="flex flex-col gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 text-[13px] text-amber-900 md:flex-row md:items-center md:justify-between">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" /> Google Drive isn&apos;t connected for your account, so files can&apos;t be loaded yet.
              </span>
              <a className={buttonClass("primary", "sm")} href={`/api/auth/drive?consent=1&returnTo=${encodeURIComponent(returnTo)}`}>
                Connect Google Drive (read-only)
              </a>
            </div>
          )}
          <div className={cn("grid min-h-[420px]", !focusMappingId && "md:grid-cols-[280px_minmax(0,1fr)]")}>
            {/* References from the sheet */}
            <nav className={cn("border-b border-ink-100 p-3 md:border-b-0 md:border-r", focusMappingId && "hidden")} aria-label="Sample references">
              <div className="px-2 pb-2 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-400">From the pipeline sheet</div>
              {mappings.length === 0 && <p className="px-2 py-4 text-[13px] text-ink-500">No sample or QC report references in the source.</p>}
              <ul className="space-y-0.5">
                {mappings.map((m) => {
                  const resolved = m.status === "resolved";
                  const Icon = m.kind === "qc_report" ? ShieldCheck : m.driveMime === FOLDER_MIME ? Folder : resolved ? FileIcon : Link2Off;
                  return (
                    <li key={m.id}>
                      <button
                        disabled={!resolved || !samples.data!.driveConnected}
                        onClick={() => openRoot(m)}
                        className={cn(
                          "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                          rootId === m.id ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-ink-50",
                          !resolved && "cursor-default hover:bg-transparent",
                        )}
                        title={m.note ?? undefined}
                      >
                        <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", resolved ? "text-brand-600" : "text-ink-300")} />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block text-[13px] leading-snug", resolved ? "font-medium text-ink-900" : "text-ink-500")}>{m.label}</span>
                          <span className="mt-1 flex items-center gap-1.5">
                            <StatusBadge status={m.status} />
                            {m.kind === "qc_report" && <span className="text-[11px] text-ink-400">QC report</span>}
                          </span>
                          {!resolved && m.status !== "not_a_link" && (
                            <span className="mt-1 block text-[11.5px] leading-snug text-ink-400">
                              {m.note ?? "No verified Drive link for this reference yet."}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {mappings.some((m) => m.status === "unresolved" || m.status === "inaccessible") && (
                <p className="mt-3 rounded-lg bg-ink-50 px-3 py-2 text-[11.5px] leading-relaxed text-ink-500">
                  Unmapped references are flagged rather than guessed. An admin can link them in Integrations &amp; Settings, or sync the
                  source sheet&apos;s hyperlinks.
                </p>
              )}
            </nav>

            {/* Folder browser */}
            <section className="min-w-0">
              {focused && focused.status === "resolved" && focused.driveMime !== FOLDER_MIME && focused.driveId ? (
                <EmptyState
                  icon={<FileIcon className="h-5 w-5" />}
                  title={focused.driveName ?? focused.label}
                  description="This reference links to a single file."
                  action={
                    <Button onClick={() => openRoot(focused)} disabled={!samples.data?.driveConnected}>
                      Open preview
                    </Button>
                  }
                  className="h-full"
                />
              ) : !root || root.driveMime !== FOLDER_MIME || !folderId ? (
                <EmptyState
                  icon={<FolderOpen className="h-5 w-5" />}
                  title={roots.length ? "Select a sample folder" : "No linked samples yet"}
                  description={
                    roots.length
                      ? "Choose a linked reference on the left to browse its files."
                      : "None of this company's sample references are linked to a verified Google Drive resource yet."
                  }
                  className="h-full"
                />
              ) : (
                <div className="flex h-full flex-col">
                  <div className="flex flex-col gap-2 border-b border-ink-100 px-4 py-2.5 lg:flex-row lg:items-center">
                    <nav className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 text-[13px]" aria-label="Breadcrumb">
                      {(folder.data?.crumbs ?? [{ id: folderId, name: root.label }]).map((c, i, arr) => (
                        <span key={c.id} className="flex min-w-0 items-center gap-0.5">
                          {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-300" />}
                          {i < arr.length - 1 ? (
                            <button onClick={() => openFolder(c.id)} className="truncate rounded px-1 py-0.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900">
                              {c.name}
                            </button>
                          ) : (
                            <span className="truncate px-1 font-semibold text-ink-900">{c.name}</span>
                          )}
                        </span>
                      ))}
                    </nav>
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                        <input
                          value={filter}
                          onChange={(e) => setFilter(e.target.value)}
                          placeholder={deep ? "Search all indexed files" : "Filter this folder"}
                          className="h-8 w-52 rounded-md border border-ink-200 pl-7 pr-2 text-[13px]"
                        />
                      </div>
                      <label className="flex items-center gap-1 whitespace-nowrap text-[12px] text-ink-500" title="Search across every indexed folder for this company">
                        <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} /> All folders
                      </label>
                      <ViewToggle />
                      <button
                        onClick={() => setRefreshKey((k) => k + 1)}
                        className="rounded-md p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-900"
                        title="Refresh from Google Drive"
                        aria-label="Refresh from Google Drive"
                      >
                        <RefreshCw className={cn("h-4 w-4", folder.loading && "animate-spin")} />
                      </button>
                    </div>
                  </div>
                  {folder.data && !hits && (
                    <div className="tnum flex gap-4 border-b border-ink-100 bg-ink-50/50 px-4 py-1.5 text-[12px] text-ink-500">
                      <span>{folders.length} folder{folders.length === 1 ? "" : "s"}</span>
                      <span>{files.length} file{files.length === 1 ? "" : "s"}</span>
                      {folder.data.fromCache && <span className="ml-auto">Cached listing · refresh for latest</span>}
                    </div>
                  )}
                  <div className="min-h-0 flex-1 overflow-x-auto">
                    {folder.error ? (
                      <DriveErrorState error={folder.error} onRetry={folder.reload} returnTo={returnTo} />
                    ) : folder.loading && !folder.data ? (
                      <div className="space-y-2 p-4">
                        {Array.from({ length: 6 }).map((_, i) => (
                          <Skeleton key={i} className="h-9" />
                        ))}
                      </div>
                    ) : hits ? (
                      <FileTable
                        leadId={leadId}
                        view={view}
                        items={hits}
                        showPath
                        empty={samples.data!.index.files ? `No indexed files match “${filter}”.` : "Nothing indexed yet. Use “Index all folders” to search every subfolder."}
                        onFolder={openFolder}
                        onFile={(f) => openFile(f, hits.filter((h) => !h.isFolder), (f as SearchHit).crumbs)}
                      />
                    ) : !filter && files.length === 0 && folders.length > 1 && folders.length <= 8 ? (
                      <FolderSections
                        leadId={leadId}
                        folders={folders}
                        onFolder={openFolder}
                        onFile={(f, sibs, crumbs) => openFile(f, sibs, crumbs)}
                      />
                    ) : (
                      <FileTable
                        leadId={leadId}
                        view={view}
                        items={visible}
                        empty={filter ? `No items in this folder match “${filter}”.` : "This folder is empty."}
                        onFolder={openFolder}
                        onFile={(f) => openFile(f, files, folder.data?.crumbs ?? [])}
                      />
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {preview && (
        <PreviewPanel
          leadId={leadId}
          company={company}
          file={preview.file}
          siblings={preview.siblings}
          crumbs={preview.crumbs}
          canDownload={Boolean(samples.data?.canDownload)}
          onNavigate={(f) => {
            setPreview((p) => (p ? { ...p, file: f } : p));
            syncUrl(new URL(window.location.href).searchParams.get("folder"), f.id);
          }}
          onClose={closePreview}
          onCrumb={(id) => {
            closePreview();
            openFolder(id);
          }}
        />
      )}
    </Card>
  );
}
