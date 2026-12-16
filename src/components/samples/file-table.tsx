"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  Pause,
  Play,
  Box,
  LayoutGrid,
  List,
  Mail,
  Sheet,
} from "lucide-react";
import { useApi } from "@/lib/client/fetch";
import { Badge, EmptyState, Skeleton, cn } from "@/components/ui/primitives";
import { contentUrl } from "@/components/viewers/file-viewer";
import { formatBytes, formatIST } from "@/lib/shared/format";
import { KIND_LABEL, extOf, previewKind, type PreviewKind } from "@/lib/shared/file-types";

export type Crumb = { id: string; name: string };
export type Item = { id: string; name: string; mimeType: string; size: number | null; modifiedTime: string | null; isFolder: boolean };
export type ListedItem = Item & { crumbs?: Crumb[] };
type FolderResponse = { folder: { id: string; name: string }; crumbs: Crumb[]; items: Item[]; fromCache: boolean };

const THUMB_KINDS = new Set<PreviewKind>(["image", "tiff", "video", "pdf", "docx", "pptx", "spreadsheet", "cad", "archive"]);

export function KindIcon({ kind, className }: { kind: PreviewKind; className?: string }) {
  if (kind === "folder") return <Folder className={className} />;
  if (kind === "audio") return <FileAudio className={className} />;
  if (kind === "video") return <FileVideo className={className} />;
  if (kind === "image" || kind === "tiff" || kind === "dicom") return <FileImage className={className} />;
  if (kind === "stl" || kind === "obj" || kind === "gltf" || kind === "step" || kind === "cad") return <Box className={className} />;
  if (kind === "email") return <Mail className={className} />;
  if (kind === "archive") return <FileArchive className={className} />;
  if (kind === "spreadsheet" || kind === "csv") return <Sheet className={className} />;
  if (kind === "unsupported") return <FileIcon className={className} />;
  return <FileText className={className} />;
}

/** "Audio · WAV", "Image · PNG" … used to split a folder's files by format. */
function groupKey(it: Item): { key: string; label: string; kind: PreviewKind } {
  const kind = previewKind(it.name, it.mimeType);
  const ext = extOf(it.name).toUpperCase();
  const base = kind === "unsupported" ? "Other" : KIND_LABEL[kind];
  return { key: `${kind}|${ext}`, label: ext ? `${base} · ${ext}` : base, kind };
}

function fmtTime(s: number) {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/** One shared <audio> element so only one row plays at a time. Streams through the authenticated proxy. */
function useInlineAudio(leadId: string) {
  const ref = useRef<HTMLAudioElement | null>(null);
  // Live frequency data for the playing file (Web Audio analyser on the same element).
  const analyser = useRef<AnalyserNode | null>(null);
  const [state, setState] = useState<{ id: string | null; playing: boolean; t: number; d: number; error: string | null }>({
    id: null,
    playing: false,
    t: 0,
    d: 0,
    error: null,
  });
  useEffect(() => {
    const a = new Audio();
    a.preload = "metadata";
    ref.current = a;
    const upd = () => setState((s) => ({ ...s, playing: !a.paused, t: a.currentTime, d: a.duration || 0 }));
    const err = () => setState((s) => ({ ...s, playing: false, error: "This browser can't play this file. Open it to download." }));
    const evs = ["play", "pause", "timeupdate", "loadedmetadata", "ended"] as const;
    evs.forEach((e) => a.addEventListener(e, upd));
    a.addEventListener("error", err);
    return () => {
      a.pause();
      evs.forEach((e) => a.removeEventListener(e, upd));
      a.removeEventListener("error", err);
      a.src = "";
    };
  }, []);
  const toggle = (id: string) => {
    const a = ref.current;
    if (!a) return;
    if (state.id === id) {
      if (a.paused) void a.play().catch(() => {});
      else a.pause();
      return;
    }
    if (!analyser.current) {
      try {
        const ctx = new AudioContext();
        const node = ctx.createAnalyser();
        node.fftSize = 128;
        ctx.createMediaElementSource(a).connect(node);
        node.connect(ctx.destination);
        analyser.current = node;
      } catch {
        // Visualiser is optional; playback works without it.
      }
    }
    void (analyser.current?.context as AudioContext | undefined)?.resume?.();
    a.pause();
    a.src = contentUrl(leadId, id);
    setState({ id, playing: false, t: 0, d: 0, error: null });
    void a.play().catch(() => {});
  };
  const seek = (frac: number) => {
    const a = ref.current;
    if (a && a.duration) a.currentTime = frac * a.duration;
  };
  return { ...state, toggle, seek, analyser };
}

function Thumb({ leadId, it, kind }: { leadId: string; it: Item; kind: PreviewKind }) {
  const [failed, setFailed] = useState(false);
  const wantThumb = !it.isFolder && THUMB_KINDS.has(kind) && !failed;
  return (
    <span
      className={cn(
        "relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md",
        it.isFolder ? "bg-brand-50 text-brand-600" : "bg-ink-100 text-ink-500",
      )}
    >
      <KindIcon kind={it.isFolder ? "folder" : kind} className="h-4.5 w-4.5" />
      {wantThumb && (
        // Drive-generated thumbnail, fetched by the server with the viewer's own Drive access.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={contentUrl(leadId, it.id, "thumb", { name: it.name })}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {kind === "video" && !it.isFolder && (
        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 p-0.5 text-white">
          <Play className="h-2.5 w-2.5 fill-current" />
        </span>
      )}
    </span>
  );
}

export function FileTable({
  leadId,
  items,
  empty,
  onFolder,
  onFile,
  showPath,
  limit,
  view = "list",
}: {
  leadId: string;
  view?: FileView;
  items: ListedItem[];
  empty: string;
  onFolder: (id: string) => void;
  onFile: (it: ListedItem) => void;
  showPath?: boolean;
  /** Show only the first N files of each format (used by folder sections). */
  limit?: number;
}) {
  const audio = useInlineAudio(leadId);
  const groups = useMemo(() => {
    const folders = items.filter((i) => i.isFolder);
    const byKey = new Map<string, { label: string; kind: PreviewKind; items: ListedItem[]; bytes: number }>();
    for (const it of items) {
      if (it.isFolder) continue;
      const g = groupKey(it);
      const cur = byKey.get(g.key) ?? { label: g.label, kind: g.kind, items: [], bytes: 0 };
      cur.items.push(it);
      cur.bytes += it.size ?? 0;
      byKey.set(g.key, cur);
    }
    const files = [...byKey.values()].sort((a, b) => b.items.length - a.items.length);
    return { folders, files };
  }, [items]);

  if (!items.length) return <EmptyState title={empty} className="py-14" />;
  const split = groups.files.length > 1 || (groups.files.length === 1 && groups.folders.length > 0);
  if (view === "grid")
    return <FileGrid leadId={leadId} groups={groups} split={split} audio={audio} limit={limit} onFolder={onFolder} onFile={onFile} />;

  const row = (it: ListedItem) => {
    const kind = it.isFolder ? "folder" : previewKind(it.name, it.mimeType);
    const isAudio = kind === "audio";
    const active = audio.id === it.id;
    return (
      <tr
        key={it.id}
        className={cn("group cursor-pointer border-b border-ink-50 hover:bg-brand-50/40", active && "bg-brand-50/60")}
        onClick={() => (it.isFolder ? onFolder(it.id) : onFile(it))}
      >
        <td className="max-w-0 px-4 py-2">
          <div className="flex items-center gap-3">
            <Thumb leadId={leadId} it={it} kind={kind} />
            <span className="min-w-0">
              <span className="block truncate font-medium text-ink-900" title={it.name}>
                {it.name}
              </span>
              {showPath && it.crumbs && <span className="block truncate text-[11.5px] text-ink-400">{it.crumbs.map((c) => c.name).join(" / ")}</span>}
              {active && (
                <span className="mt-1 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="range"
                    min={0}
                    max={1000}
                    value={audio.d ? Math.round((audio.t / audio.d) * 1000) : 0}
                    onChange={(e) => audio.seek(Number(e.target.value) / 1000)}
                    className="h-1 w-full max-w-[320px] cursor-pointer accent-brand-600"
                    aria-label={`Seek ${it.name}`}
                  />
                  <span className="tnum whitespace-nowrap text-[11.5px] text-ink-500">
                    {fmtTime(audio.t)} / {fmtTime(audio.d)}
                  </span>
                </span>
              )}
              {active && audio.error && <span className="mt-0.5 block text-[11.5px] text-rose-600">{audio.error}</span>}
            </span>
          </div>
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-ink-600">{it.isFolder ? "Folder" : KIND_LABEL[kind]}</td>
        <td className="tnum whitespace-nowrap px-3 py-2 text-right text-ink-600">{it.isFolder ? "—" : formatBytes(it.size)}</td>
        <td className="whitespace-nowrap px-3 py-2 text-ink-500">{formatIST(it.modifiedTime, false).replace(" IST", "")}</td>
        <td className="whitespace-nowrap px-3 py-2">
          {it.isFolder ? (
            <span className="inline-flex items-center gap-1 text-[12px] text-ink-400 group-hover:text-brand-700">
              Open <ChevronRight className="h-3.5 w-3.5" />
            </span>
          ) : isAudio ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                audio.toggle(it.id);
              }}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors",
                active && audio.playing ? "bg-brand-600 text-white hover:bg-brand-700" : "bg-brand-50 text-brand-700 ring-1 ring-brand-200 hover:bg-brand-100",
              )}
              aria-label={active && audio.playing ? `Pause ${it.name}` : `Play ${it.name}`}
            >
              {active && audio.playing ? <Pause className="h-3 w-3 fill-current" /> : <Play className="h-3 w-3 fill-current" />}
              {active && audio.playing ? "Pause" : "Listen"}
            </button>
          ) : kind !== "unsupported" ? (
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700">
              <Eye className="h-3.5 w-3.5" /> View
            </span>
          ) : (
            <Badge tone="muted">Details</Badge>
          )}
        </td>
      </tr>
    );
  };

  const header = (label: string, count: number, bytes: number | null, kind: PreviewKind) => (
    <tr className="border-b border-ink-100 bg-ink-50/70">
      <td colSpan={5} className="px-4 py-1.5">
        <span className="flex items-center gap-2 text-[12px] font-semibold text-ink-700">
          <KindIcon kind={kind} className="h-3.5 w-3.5 text-brand-600" />
          {label}
          <span className="tnum font-normal text-ink-500">
            {count.toLocaleString()} {count === 1 ? "item" : "items"}
          </span>
        </span>
      </td>
    </tr>
  );

  return (
    <table className="w-full min-w-[680px] text-left text-[13px]">
      <thead>
        <tr className="border-b border-ink-100 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-ink-400">
          <th className="px-4 py-2">Name</th>
          <th className="px-3 py-2">Type</th>
          <th className="px-3 py-2 text-right">Size</th>
          <th className="px-3 py-2">Modified</th>
          <th className="px-3 py-2">Preview</th>
        </tr>
      </thead>
      <tbody>
        {groups.folders.length > 0 && split && header("Folders", groups.folders.length, null, "folder")}
        {groups.folders.map(row)}
        {groups.files.map((g) => (
          <FileGroup key={g.label} rows={g.items} limit={limit}>
            {(shown, more) => (
              <>
                {split && header(g.label, g.items.length, g.bytes, g.kind)}
                {shown.map(row)}
                {more}
              </>
            )}
          </FileGroup>
        ))}
      </tbody>
    </table>
  );
}

function FileGroup({
  rows,
  limit,
  children,
}: {
  rows: ListedItem[];
  limit?: number;
  children: (shown: ListedItem[], more: React.ReactNode) => React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const cap = limit ?? 200;
  const shown = all ? rows : rows.slice(0, cap);
  const more =
    rows.length > shown.length ? (
      <tr className="border-b border-ink-50">
        <td colSpan={5} className="px-4 py-2">
          <button onClick={() => setAll(true)} className="text-[12.5px] font-medium text-brand-700 hover:underline">
            Show all {rows.length.toLocaleString()}
          </button>
        </td>
      </tr>
    ) : null;
  return <>{children(shown, more)}</>;
}

/**
 * A folder that only holds format subfolders (e.g. "Arabic" → mp3 / wav_files)
 * is shown split by subfolder, each with its own file list, so samples can be
 * played without clicking into every folder.
 */
export function FolderSections({
  leadId,
  folders,
  onFolder,
  onFile,
}: {
  leadId: string;
  folders: Item[];
  onFolder: (id: string) => void;
  onFile: (it: ListedItem, siblings: Item[], crumbs: Crumb[]) => void;
}) {
  return (
    <div className="divide-y divide-ink-100">
      {folders.map((f, i) => (
        <FolderSection key={f.id} leadId={leadId} folder={f} defaultOpen={i < 2} onFolder={onFolder} onFile={onFile} />
      ))}
    </div>
  );
}

function FolderSection({
  leadId,
  folder,
  defaultOpen,
  onFolder,
  onFile,
}: {
  leadId: string;
  folder: Item;
  defaultOpen: boolean;
  onFolder: (id: string) => void;
  onFile: (it: ListedItem, siblings: Item[], crumbs: Crumb[]) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [view] = useFileView();
  const res = useApi<FolderResponse>(open ? `/api/companies/${leadId}/drive/folders/${encodeURIComponent(folder.id)}` : null);
  const items = res.data?.items ?? [];
  const files = items.filter((x) => !x.isFolder);
  return (
    <section>
      <div className="flex items-center gap-3 bg-white px-4 py-2.5">
        <button onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-expanded={open}>
          {open ? <ChevronDown className="h-4 w-4 text-ink-400" /> : <ChevronRight className="h-4 w-4 text-ink-400" />}
          <Folder className="h-4 w-4 text-brand-600" />
          <span className="truncate text-[13.5px] font-semibold text-ink-900">{folder.name}</span>
          {res.data && (
            <span className="tnum text-[12px] text-ink-500">
              {files.length.toLocaleString()} {files.length === 1 ? "file" : "files"}
            </span>
          )}
        </button>
        <button onClick={() => onFolder(folder.id)} className="text-[12px] font-medium text-brand-700 hover:underline">
          Open folder
        </button>
      </div>
      {open && (
        <div className="overflow-x-auto border-t border-ink-100">
          {res.error ? (
            <p className="px-4 py-3 text-[13px] text-rose-700">{res.error.message}</p>
          ) : !res.data ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : (
            <FileTable
              leadId={leadId}
              view={view}
              items={items}
              limit={12}
              empty="This folder is empty."
              onFolder={onFolder}
              onFile={(it) => onFile(it, files, res.data!.crumbs)}
            />
          )}
        </div>
      )}
    </section>
  );
}

// ---- View preference (list / grid), shared by every listing and remembered per browser ----

export type FileView = "list" | "grid";
const VIEW_KEY = "ethara-file-view";
const viewListeners = new Set<() => void>();
function readView(): FileView {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}
export function useFileView(): [FileView, (v: FileView) => void] {
  const v = useSyncExternalStore(
    (cb) => {
      viewListeners.add(cb);
      return () => viewListeners.delete(cb);
    },
    readView,
    () => "grid" as FileView,
  );
  const set = (next: FileView) => {
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {}
    viewListeners.forEach((l) => l());
  };
  return [v, set];
}

export function ViewToggle({ className }: { className?: string }) {
  const [view, setView] = useFileView();
  return (
    <div className={cn("inline-flex rounded-md border border-ink-200 bg-white p-0.5", className)} role="group" aria-label="Layout">
      {(
        [
          ["grid", LayoutGrid, "Grid view"],
          ["list", List, "List view"],
        ] as const
      ).map(([v, Icon, label]) => (
        <button
          key={v}
          onClick={() => setView(v)}
          aria-pressed={view === v}
          title={label}
          aria-label={label}
          className={cn("rounded p-1.5 transition-colors", view === v ? "bg-ink-950 text-white" : "text-ink-500 hover:bg-ink-100 hover:text-ink-900")}
        >
          <Icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  );
}

// ---- Grid view ----

type Groups = { folders: ListedItem[]; files: { label: string; kind: PreviewKind; items: ListedItem[] }[] };
type Audio = ReturnType<typeof useInlineAudio>;

/** Live frequency bars from the playing file; flat bars while paused. */
function AudioBars({ analyser, playing, progress }: { analyser: React.RefObject<AnalyserNode | null>; playing: boolean; progress: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const style = getComputedStyle(c);
    const on = style.getPropertyValue("--bar-on").trim() || "#c000c0";
    const off = style.getPropertyValue("--bar-off").trim() || "#d4d4dc";
    const N = 40;
    const data = new Uint8Array(64);
    let raf = 0;
    const draw = () => {
      const w = (c.width = c.clientWidth * devicePixelRatio);
      const h = (c.height = c.clientHeight * devicePixelRatio);
      ctx.clearRect(0, 0, w, h);
      const a = analyser.current;
      if (playing && a) a.getByteFrequencyData(data);
      const gap = 2 * devicePixelRatio;
      const bw = (w - gap * (N - 1)) / N;
      for (let i = 0; i < N; i++) {
        const v = playing && a ? data[Math.floor((i / N) * 48)] / 255 : 0;
        const bh = Math.max(3 * devicePixelRatio, v * h);
        ctx.fillStyle = i / N <= progress ? on : off;
        const x = i * (bw + gap);
        ctx.beginPath();
        ctx.roundRect(x, (h - bh) / 2, bw, bh, Math.min(bw / 2, 3 * devicePixelRatio));
        ctx.fill();
      }
      if (playing) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [analyser, playing, progress]);
  return <canvas ref={canvas} className="h-10 w-full [--bar-off:var(--color-ink-200)] [--bar-on:var(--color-brand-600)]" aria-hidden />;
}

function AudioCard({ it, audio, onOpen }: { it: ListedItem; audio: Audio; onOpen: () => void }) {
  const active = audio.id === it.id;
  const playing = active && audio.playing;
  const progress = active && audio.d ? audio.t / audio.d : 0;
  return (
    <div
      className={cn(
        "group flex flex-col gap-3 rounded-xl border bg-white p-3.5 shadow-card transition-all",
        active ? "border-brand-300 ring-2 ring-brand-100" : "border-ink-200/80 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg",
      )}
    >
      <div className="flex items-center gap-3">
        <button
          onClick={() => audio.toggle(it.id)}
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow-md transition-transform hover:scale-105",
            playing ? "bg-brand-700" : "bg-gradient-to-br from-brand-500 to-brand-700",
          )}
          aria-label={playing ? `Pause ${it.name}` : `Play ${it.name}`}
        >
          {playing ? <Pause className="h-4.5 w-4.5 fill-current" /> : <Play className="ml-0.5 h-4.5 w-4.5 fill-current" />}
        </button>
        <div className="min-w-0 flex-1">
          <button onClick={onOpen} className="block max-w-full truncate text-left text-[13.5px] font-semibold text-ink-900 hover:text-brand-700" title={it.name}>
            {it.name}
          </button>
          <div className="tnum text-[11.5px] text-ink-500">
            {extOf(it.name).toUpperCase() || "Audio"} · {formatBytes(it.size)}
            {active && audio.d ? ` · ${fmtTime(audio.d)}` : ""}
          </div>
        </div>
      </div>
      <div
        className={cn("cursor-pointer", !active && "opacity-70")}
        onClick={(e) => {
          if (!active) return audio.toggle(it.id);
          const r = e.currentTarget.getBoundingClientRect();
          audio.seek((e.clientX - r.left) / r.width);
        }}
        title={active ? "Click to seek" : "Play"}
      >
        <AudioBars analyser={audio.analyser} playing={playing} progress={progress} />
      </div>
      <div className="tnum flex justify-between text-[11px] text-ink-400">
        <span>{active ? fmtTime(audio.t) : "0:00"}</span>
        {active && audio.error ? <span className="text-rose-600">{audio.error}</span> : <span>{active && audio.d ? fmtTime(audio.d) : ""}</span>}
      </div>
    </div>
  );
}

function Tile({ leadId, it, onClick }: { leadId: string; it: ListedItem; onClick: () => void }) {
  const kind = it.isFolder ? "folder" : previewKind(it.name, it.mimeType);
  const [failed, setFailed] = useState(false);
  const thumb = !it.isFolder && THUMB_KINDS.has(kind) && !failed;
  return (
    <button
      onClick={onClick}
      className="group flex flex-col overflow-hidden rounded-xl border border-ink-200/80 bg-white text-left shadow-card transition-all hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg"
    >
      <span
        className={cn(
          "relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden",
          it.isFolder ? "bg-gradient-to-br from-brand-50 to-brand-100 text-brand-600" : "bg-ink-50 text-ink-400",
        )}
      >
        <KindIcon kind={kind} className="h-9 w-9" />
        {thumb && (
          // Drive-generated thumbnail, fetched by the server with the viewer's own Drive access.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={contentUrl(leadId, it.id, "thumb", { name: it.name })}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="absolute inset-0 h-full w-full bg-white object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        )}
        {kind === "video" && (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            </span>
          </span>
        )}
        {!it.isFolder && (
          <span className="absolute left-2 top-2 rounded-md bg-white/90 px-1.5 py-px text-[10.5px] font-semibold text-ink-700 shadow-sm">
            {extOf(it.name).toUpperCase() || KIND_LABEL[kind]}
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
        <span className="truncate text-[13px] font-medium text-ink-900 group-hover:text-brand-700" title={it.name}>
          {it.name}
        </span>
        <span className="tnum truncate text-[11.5px] text-ink-500">
          {it.isFolder ? "Folder" : `${KIND_LABEL[kind]} · ${formatBytes(it.size)}`}
          {it.crumbs ? ` · ${it.crumbs.map((c) => c.name).join(" / ")}` : ""}
        </span>
      </span>
    </button>
  );
}

function FileGrid({
  leadId,
  groups,
  split,
  audio,
  limit,
  onFolder,
  onFile,
}: {
  leadId: string;
  groups: Groups;
  split: boolean;
  audio: Audio;
  limit?: number;
  onFolder: (id: string) => void;
  onFile: (it: ListedItem) => void;
}) {
  const heading = (label: string, count: number, kind: PreviewKind) => (
    <div className="mb-2.5 flex items-center gap-2 text-[12px] font-semibold text-ink-700">
      <KindIcon kind={kind} className="h-3.5 w-3.5 text-brand-600" />
      {label}
      <span className="tnum font-normal text-ink-500">
        {count.toLocaleString()} {count === 1 ? "item" : "items"}
      </span>
    </div>
  );
  return (
    <div className="space-y-6 p-4">
      {groups.folders.length > 0 && (
        <section>
          {split && heading("Folders", groups.folders.length, "folder")}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {groups.folders.map((f) => (
              <Tile key={f.id} leadId={leadId} it={f} onClick={() => onFolder(f.id)} />
            ))}
          </div>
        </section>
      )}
      {groups.files.map((g) => (
        <FileGroup key={g.label} rows={g.items} limit={limit ?? 60}>
          {(shown, more) => (
            <section>
              {split && heading(g.label, g.items.length, g.kind)}
              {g.kind === "audio" ? (
                <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                  {shown.map((it) => (
                    <AudioCard key={it.id} it={it} audio={audio} onOpen={() => onFile(it)} />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
                  {shown.map((it) => (
                    <Tile key={it.id} leadId={leadId} it={it} onClick={() => onFile(it)} />
                  ))}
                </div>
              )}
              {more && <table className="mt-1 w-full"><tbody>{more}</tbody></table>}
            </section>
          )}
        </FileGroup>
      ))}
    </div>
  );
}
