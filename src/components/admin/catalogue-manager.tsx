"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, ExternalLink, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, EmptyState, buttonClass, cn } from "@/components/ui/primitives";
import { formatBytes, relativeTime } from "@/lib/shared/format";
import { CATEGORY_SUGGESTIONS, type CatalogueSample, type DatasetAdmin } from "@/lib/shared/catalogue";

type Row = DatasetAdmin & { samples: CatalogueSample[] };

const field =
  "w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13.5px] text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

async function api(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; data?: Record<string, unknown> }> {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, error: data?.error?.message, data };
}

/** Uploads one file as the raw request body, reporting progress. */
function uploadFile(datasetId: string, file: File, onProgress: (pct: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/admin/catalogue/datasets/${datasetId}/samples`);
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(null);
      try {
        resolve(JSON.parse(xhr.responseText)?.error?.message ?? `Upload failed (${xhr.status})`);
      } catch {
        resolve(`Upload failed (${xhr.status})`);
      }
    };
    xhr.onerror = () => resolve("Upload failed (network)");
    xhr.send(file);
  });
}

type Draft = {
  title: string;
  slug: string;
  category: string;
  summary: string;
  description: string;
  modality: string;
  formats: string;
  volume: string;
  languages: string;
  regions: string;
  status: "draft" | "published" | "archived";
  allow_download: boolean;
  position: number;
  lead_id: string;
  internal_note: string;
};

function toDraft(d?: DatasetAdmin): Draft {
  return {
    title: d?.title ?? "",
    slug: d?.slug ?? "",
    category: d?.category ?? "",
    summary: d?.summary ?? "",
    description: d?.description ?? "",
    modality: d?.modality ?? "",
    formats: d?.formats.join(", ") ?? "",
    volume: d?.volume ?? "",
    languages: d?.languages ?? "",
    regions: d?.regions ?? "",
    status: d?.status ?? "draft",
    allow_download: false,
    position: d?.position ?? 0,
    lead_id: d?.lead_id ?? "",
    internal_note: d?.internal_note ?? "",
  };
}

function fromDraft(f: Draft) {
  return {
    ...f,
    slug: f.slug.trim() || undefined,
    formats: f.formats
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

function DatasetForm({ initial, onSave, onCancel, saving, error }: { initial?: DatasetAdmin; onSave: (d: Draft) => void; onCancel: () => void; saving: boolean; error: string | null }) {
  const [f, setF] = useState<Draft>(toDraft(initial));
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((p) => ({ ...p, [k]: v }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(f);
      }}
      className="grid gap-3 md:grid-cols-2"
    >
      <p className="text-[12.5px] text-ink-500 md:col-span-2">
        Everything above the line is shown to buyers. Never name the seller or client; quote volumes as claimed.
      </p>
      <label className="text-[12.5px] font-medium text-ink-700">
        Title
        <input className={cn(field, "mt-1")} value={f.title} onChange={(e) => set("title", e.target.value)} required maxLength={160} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Category
        <input className={cn(field, "mt-1")} value={f.category} onChange={(e) => set("category", e.target.value)} required list="category-suggestions" maxLength={80} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700 md:col-span-2">
        One-line summary
        <input className={cn(field, "mt-1")} value={f.summary} onChange={(e) => set("summary", e.target.value)} maxLength={240} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700 md:col-span-2">
        Description <span className="font-normal text-ink-400">(blank line between paragraphs)</span>
        <textarea className={cn(field, "mt-1")} rows={5} value={f.description} onChange={(e) => set("description", e.target.value)} maxLength={8000} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Modality
        <input className={cn(field, "mt-1")} value={f.modality} onChange={(e) => set("modality", e.target.value)} placeholder="Video, Audio, 3D CAD…" maxLength={80} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Formats <span className="font-normal text-ink-400">(comma-separated)</span>
        <input className={cn(field, "mt-1")} value={f.formats} onChange={(e) => set("formats", e.target.value)} placeholder="STEP, PDF" />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Volume <span className="font-normal text-ink-400">(as claimed)</span>
        <input className={cn(field, "mt-1")} value={f.volume} onChange={(e) => set("volume", e.target.value)} maxLength={400} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Languages
        <input className={cn(field, "mt-1")} value={f.languages} onChange={(e) => set("languages", e.target.value)} maxLength={400} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Regions
        <input className={cn(field, "mt-1")} value={f.regions} onChange={(e) => set("regions", e.target.value)} maxLength={400} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Address <span className="font-normal text-ink-400">(/catalogue/…; blank = from title)</span>
        <input className={cn(field, "mt-1")} value={f.slug} onChange={(e) => set("slug", e.target.value.toLowerCase())} pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} />
      </label>
      <div className="flex flex-wrap items-center gap-4 md:col-span-2">
        <label className="flex items-center gap-2 text-[13px] text-ink-800">
          Status
          <select className={cn(field, "w-auto py-1.5")} value={f.status} onChange={(e) => set("status", e.target.value as Draft["status"])}>
            <option value="draft">Draft (staff only)</option>
            <option value="published">Published (buyers see it)</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px] text-ink-800">
          Order
          <input type="number" min={0} className={cn(field, "w-20 py-1.5")} value={f.position} onChange={(e) => set("position", Number(e.target.value) || 0)} />
        </label>
      </div>
      <div className="border-t border-dashed border-ink-200 pt-3 text-[12px] font-semibold uppercase tracking-wide text-ink-400 md:col-span-2">Internal only</div>
      <label className="text-[12.5px] font-medium text-ink-700">
        Source lead ID
        <input className={cn(field, "mt-1")} value={f.lead_id} onChange={(e) => set("lead_id", e.target.value)} placeholder="L-011" maxLength={40} />
      </label>
      <label className="text-[12.5px] font-medium text-ink-700">
        Internal note
        <textarea className={cn(field, "mt-1")} rows={2} value={f.internal_note} onChange={(e) => set("internal_note", e.target.value)} maxLength={4000} />
      </label>
      {error && <p className="text-[13px] text-rose-700 md:col-span-2">{error}</p>}
      <div className="flex gap-2 md:col-span-2">
        <button type="submit" disabled={saving} className={buttonClass("primary")}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {initial ? "Save changes" : "Create dataset"}
        </button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function SampleRow({ s, first, last, onChange }: { s: CatalogueSample; first: boolean; last: boolean; onChange: () => void }) {
  const [title, setTitle] = useState(s.title);
  const [desc, setDesc] = useState(s.description);
  const [busy, setBusy] = useState(false);
  const dirty = title !== s.title || desc !== s.description;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
    onChange();
  };
  return (
    <li className="grid gap-2 rounded-lg border border-ink-200 bg-white p-3 md:grid-cols-[1fr_1.4fr_auto] md:items-start">
      <div className="min-w-0">
        <input className={cn(field, "py-1.5 font-medium")} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Sample title" maxLength={200} />
        <p className="mt-1 truncate text-[11.5px] text-ink-500" title={s.file_name}>
          {s.file_name} · {formatBytes(s.size_bytes)}
        </p>
      </div>
      <textarea className={cn(field, "py-1.5")} rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this sample shows" aria-label="Sample description" maxLength={2000} />
      <div className="flex items-center gap-1">
        {dirty && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api(`/api/admin/catalogue/samples/${s.id}`, "PATCH", { title, description: desc }))}>
            Save
          </Button>
        )}
        <Button size="icon" variant="ghost" disabled={busy || first} title="Move up" onClick={() => run(() => api(`/api/admin/catalogue/samples/${s.id}`, "PATCH", { move: "up" }))}>
          <ArrowUp className="h-4 w-4" />
        </Button>
        <Button size="icon" variant="ghost" disabled={busy || last} title="Move down" onClick={() => run(() => api(`/api/admin/catalogue/samples/${s.id}`, "PATCH", { move: "down" }))}>
          <ArrowDown className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          disabled={busy}
          title="Remove sample"
          onClick={() => confirm(`Remove "${s.title}" from this dataset?`) && run(() => api(`/api/admin/catalogue/samples/${s.id}`, "DELETE"))}
        >
          <Trash2 className="h-4 w-4 text-rose-600" />
        </Button>
      </div>
    </li>
  );
}

function DatasetCard({ d, onChange }: { d: Row; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<{ name: string; pct: number; error?: string }[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const save = async (f: Draft) => {
    setSaving(true);
    setError(null);
    const r = await api(`/api/admin/catalogue/datasets/${d.id}`, "PATCH", fromDraft(f));
    setSaving(false);
    if (!r.ok) return setError(r.error ?? "Couldn't save");
    setEditing(false);
    onChange();
  };

  const setStatus = async (status: Draft["status"]) => {
    const r = await api(`/api/admin/catalogue/datasets/${d.id}`, "PATCH", { status });
    if (!r.ok) alert(r.error ?? "Couldn't change the status");
    onChange();
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    setUploads(list.map((f) => ({ name: f.name, pct: 0 })));
    for (const [i, f] of list.entries()) {
      const err = await uploadFile(d.id, f, (pct) => setUploads((u) => u.map((x, j) => (j === i ? { ...x, pct } : x))));
      setUploads((u) => u.map((x, j) => (j === i ? { ...x, pct: 100, error: err ?? undefined } : x)));
    }
    if (fileInput.current) fileInput.current.value = "";
    onChange();
    setTimeout(() => setUploads((u) => u.filter((x) => x.error)), 2500);
  };

  const tone = d.status === "published" ? "success" : d.status === "draft" ? "warning" : "muted";
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <button onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-ink-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-ink-400" />}
          <span className="min-w-0">
            <span className="block truncate text-[14.5px] font-semibold text-ink-950">{d.title}</span>
            <span className="block truncate text-[12.5px] text-ink-500">
              {d.category} · {d.sample_count} sample{d.sample_count === 1 ? "" : "s"}
              {d.lead_id ? ` · ${d.lead_id}` : ""} · updated {relativeTime(d.updated_at)}
            </span>
          </span>
        </button>
        <Badge tone={tone} dot>
          {d.status === "published" ? "Published" : d.status === "draft" ? "Draft" : "Archived"}
        </Badge>
        {d.sample_count < 3 && d.status !== "archived" && <Badge tone="danger">Fewer than 3 samples</Badge>}
        <Link href={`/catalogue/${d.slug}`} target="_blank" className={buttonClass("ghost", "sm")}>
          Preview <ExternalLink className="h-3.5 w-3.5" />
        </Link>
        {d.status === "published" ? (
          <Button size="sm" onClick={() => setStatus("draft")}>
            Unpublish
          </Button>
        ) : (
          <Button size="sm" variant="primary" onClick={() => setStatus("published")}>
            Publish
          </Button>
        )}
      </div>
      {open && (
        <div className="space-y-5 border-t border-ink-100 px-5 py-4">
          {editing ? (
            <DatasetForm initial={d} onSave={save} onCancel={() => setEditing(false)} saving={saving} error={error} />
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-3xl text-[13px] text-ink-700">
                <p>{d.summary || <span className="text-ink-400">No summary yet.</span>}</p>
                {d.internal_note && (
                  <p className="mt-2 whitespace-pre-line rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
                    <span className="font-semibold">Internal: </span>
                    {d.internal_note}
                  </p>
                )}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setEditing(true)}>
                  Edit details
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    if (!confirm(`Delete "${d.title}" and its ${d.sample_count} sample files? This can't be undone.`)) return;
                    const r = await api(`/api/admin/catalogue/datasets/${d.id}`, "DELETE");
                    if (!r.ok) alert(r.error ?? "Couldn't delete");
                    onChange();
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-[13px] font-semibold text-ink-900">Sample files</h4>
              <label className={buttonClass("secondary", "sm", "cursor-pointer")}>
                <Upload className="h-3.5 w-3.5" /> Upload files
                <input ref={fileInput} type="file" multiple className="sr-only" onChange={(e) => upload(e.target.files)} />
              </label>
            </div>
            <p className="mb-3 text-[12px] text-ink-500">
              Aim for about five. Browser-friendly formats preview best: PDF, PNG/JPG, MP4, MP3/WAV, STEP/STL/GLB, DICOM, CSV/XLSX. Check every file for
              personal data and seller or client names before publishing.
            </p>
            {uploads.length > 0 && (
              <ul className="mb-3 space-y-1">
                {uploads.map((u) => (
                  <li key={u.name} className="text-[12.5px]">
                    <div className="flex justify-between">
                      <span className="truncate text-ink-700">{u.name}</span>
                      <span className={u.error ? "text-rose-700" : "text-ink-500"}>{u.error ?? `${u.pct}%`}</span>
                    </div>
                    {!u.error && (
                      <div className="mt-0.5 h-1 rounded bg-ink-100">
                        <div className="h-1 rounded bg-brand-500 transition-all" style={{ width: `${u.pct}%` }} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {d.samples.length === 0 ? (
              <p className="rounded-lg border border-dashed border-ink-300 px-4 py-6 text-center text-[13px] text-ink-500">No samples yet.</p>
            ) : (
              <ul className="space-y-2">
                {d.samples.map((s, i) => (
                  <SampleRow key={`${s.id}:${s.title}:${s.description}`} s={s} first={i === 0} last={i === d.samples.length - 1} onChange={onChange} />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

export function CatalogueManager({ datasets }: { datasets: Row[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => router.refresh();

  const create = async (f: Draft) => {
    setSaving(true);
    setError(null);
    const r = await api(`/api/admin/catalogue/datasets`, "POST", fromDraft(f));
    setSaving(false);
    if (!r.ok) return setError(r.error ?? "Couldn't create the dataset");
    setCreating(false);
    refresh();
  };

  const published = datasets.filter((d) => d.status === "published").length;
  return (
    <div className="space-y-4">
      <datalist id="category-suggestions">
        {CATEGORY_SUGGESTIONS.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-[13px] text-ink-600">
          {datasets.length} dataset{datasets.length === 1 ? "" : "s"}, {published} published. Buyers see only published datasets.
        </p>
        {!creating && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New dataset
          </Button>
        )}
      </div>
      {creating && (
        <Card className="p-5">
          <h3 className="mb-3 text-[15px] font-semibold text-ink-900">New dataset</h3>
          <DatasetForm onSave={create} onCancel={() => setCreating(false)} saving={saving} error={error} />
        </Card>
      )}
      {datasets.length === 0 && !creating ? (
        <EmptyState title="No datasets yet" description="Create a dataset, then upload around five sample files to it. Or bulk-load a curated folder with npm run catalogue:import." />
      ) : (
        datasets.map((d) => <DatasetCard key={d.id} d={d} onChange={refresh} />)
      )}
    </div>
  );
}
