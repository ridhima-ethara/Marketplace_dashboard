"use client";

import { displayCompany } from "@/lib/shared/company-name";
import { useState } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, Link2 } from "lucide-react";
import { apiFetch, useApi, ApiError } from "@/lib/client/fetch";
import { Badge, Button, Card, CardHeader, ErrorState, Input, Skeleton, cn } from "@/components/ui/primitives";
import { formatIST } from "@/lib/shared/format";

type MappingRow = {
  id: number;
  lead_id: string;
  company: string;
  kind: "sample" | "qc_report";
  label: string;
  drive_id: string | null;
  drive_name: string | null;
  status: string;
  resolution_source: string | null;
  note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
};

export type SettingsProps = {
  integration: {
    googleConfigured: boolean;
    redirectUri: string;
    allowedDomains: string[];
    bootstrapAdmins: string[];
    spreadsheetId: string | null;
    sheetGid: number;
    sessionAbsoluteHours: number;
    sessionIdleMinutes: number;
    retentionDays: number;
    driveConnected: boolean;
  };
  settings: { auto_provision_domain_users: boolean; drive_listing_cache_minutes: number };
  lastImport: { id: string; kind: string; ref: string; records: number; active: number; dropped: number; by: string; at: string; sha: string } | null;
};

export function SettingsClient({ integration, settings: initial, lastImport }: SettingsProps) {
  const [settings, setSettings] = useState(initial);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const mappings = useApi<{ mappings: MappingRow[] }>("/api/admin/mappings");

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ tone: "ok", text: await fn() });
    } catch (e) {
      const err = e as ApiError;
      setMsg({ tone: "err", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const saveSetting = (patch: Partial<SettingsProps["settings"]>) =>
    run(async () => {
      const r = await apiFetch<{ settings: SettingsProps["settings"] }>("/api/admin/settings", { method: "PATCH", body: JSON.stringify(patch) });
      setSettings(r.settings);
      return "Setting saved and recorded in the admin audit log";
    });

  const sync = () =>
    run(async () => {
      const r = await apiFetch<{ result: { recordCount: number; activeCount: number; droppedCount: number }; resolution: { resolved: number; inaccessible: number; noLink: number } }>(
        "/api/admin/sync-sheet",
        { method: "POST" },
      );
      mappings.reload();
      return `Synced ${r.result.recordCount} records (${r.result.activeCount} active, ${r.result.droppedCount} dropped). Drive links: ${r.resolution.resolved} verified, ${r.resolution.inaccessible} inaccessible, ${r.resolution.noLink} without a hyperlink.`;
    });

  const i = integration;
  const rows = mappings.data?.mappings ?? [];
  const byStatus = (s: string) => rows.filter((m) => m.status === s).length;

  return (
    <div className="space-y-5">
      {msg && (
        <div className={cn("rounded-lg border px-4 py-2.5 text-[13px]", msg.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800")} role="status">
          {msg.text}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Google sign-in &amp; Drive" description="Sign-in with Google Identity Services (ID tokens verified on the server) and separate read-only Google Drive API access. Secrets are read from server environment variables only." />
          <dl className="grid grid-cols-[170px_1fr] gap-y-2.5 px-5 pb-5 text-[13px]">
            <dt className="text-ink-500">OAuth client</dt>
            <dd>{i.googleConfigured ? <Badge tone="success">Configured</Badge> : <Badge tone="danger">Missing GOOGLE_CLIENT_ID / SECRET</Badge>}</dd>
            <dt className="text-ink-500">Redirect URI</dt>
            <dd className="break-all font-mono text-[12px] text-ink-800">{i.redirectUri}</dd>
            <dt className="text-ink-500">Allowed domains</dt>
            <dd className="text-ink-800">{i.allowedDomains.length ? i.allowedDomains.map((d) => `@${d}`).join(", ") : "None, so only approved accounts can sign in"}</dd>
            <dt className="text-ink-500">Bootstrap admins</dt>
            <dd className="text-ink-800">{i.bootstrapAdmins.join(", ") || "—"}</dd>
            <dt className="text-ink-500">Session lifetime</dt>
            <dd className="text-ink-800">
              {i.sessionAbsoluteHours} h absolute · {i.sessionIdleMinutes} min idle timeout
            </dd>
            <dt className="text-ink-500">Audit retention</dt>
            <dd className="text-ink-800">{i.retentionDays} days</dd>
            <dt className="text-ink-500">Auto-admit domain users</dt>
            <dd>
              <label className="flex items-center gap-2 text-ink-800">
                <input
                  type="checkbox"
                  checked={settings.auto_provision_domain_users}
                  disabled={busy}
                  onChange={(e) => saveSetting({ auto_provision_domain_users: e.target.checked })}
                />
                Verified users from allowed domains join as Team Member
              </label>
              <p className="mt-1 text-[12px] text-ink-500">Turn off to require explicit approval in User Management.</p>
            </dd>
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Pipeline source"
            description="The Google Sheet is the source of truth. Sync pulls rows and the per-line hyperlinks behind each sample reference."
            actions={
              <Button variant="primary" size="sm" onClick={sync} disabled={busy || !i.spreadsheetId || !i.driveConnected}>
                <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} /> Sync from Google Sheet
              </Button>
            }
          />
          <dl className="grid grid-cols-[170px_1fr] gap-y-2.5 px-5 pb-5 text-[13px]">
            <dt className="text-ink-500">Spreadsheet</dt>
            <dd className="break-all font-mono text-[12px] text-ink-800">
              {i.spreadsheetId ? `${i.spreadsheetId} (gid ${i.sheetGid})` : "SOURCE_SPREADSHEET_ID not set"}
            </dd>
            <dt className="text-ink-500">Your Drive access</dt>
            <dd>
              {i.driveConnected ? (
                <Badge tone="success">Connected (read-only)</Badge>
              ) : (
                <a href="/api/auth/drive?consent=1&returnTo=/admin/settings" className="text-[13px] font-medium text-brand-700 hover:underline">
                  Connect Google Drive to sync
                </a>
              )}
            </dd>
            <dt className="text-ink-500">Last import</dt>
            <dd className="text-ink-800">
              {lastImport ? (
                <>
                  #{lastImport.id} · {lastImport.kind === "google_sheet" ? "Google Sheet" : "CSV"} · {formatIST(lastImport.at)} by {lastImport.by}
                  <div className="tnum mt-1 text-[12px] text-ink-500">
                    {lastImport.records} records · {lastImport.active} active · {lastImport.dropped} Dropped (excluded)
                  </div>
                  <div className="mt-0.5 break-all font-mono text-[11px] text-ink-400">sha256 {lastImport.sha}</div>
                </>
              ) : (
                "Nothing imported yet"
              )}
            </dd>
          </dl>
        </Card>
      </div>

      <Card>
        <CardHeader title="Preview cache" description="Folder listings and small files are cached server-side. Every request still re-checks the viewer's own Drive access." />
        <div className="flex flex-wrap items-center gap-3 px-5 pb-5 text-[13px]">
          <label className="flex items-center gap-2 text-ink-700">
            Reuse folder listings for
            <Input
              type="number"
              min={0}
              max={1440}
              defaultValue={settings.drive_listing_cache_minutes}
              className="h-8 w-20"
              onBlur={(e) => {
                const n = Number(e.target.value);
                if (n !== settings.drive_listing_cache_minutes && Number.isInteger(n) && n >= 0) saveSetting({ drive_listing_cache_minutes: n });
              }}
            />
            minutes
          </label>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Sample reference mapping"
          description="Each reference in the sheet's “Samples link” and “Sample QC report” columns. A reference is only usable once it's linked to a Drive item that has been verified through the Drive API."
        />
        <div className="flex flex-wrap gap-2 px-5 pb-3">
          <Badge tone="success">{byStatus("resolved")} linked</Badge>
          <Badge tone="warning">{byStatus("unresolved")} unmapped</Badge>
          <Badge tone="danger">{byStatus("inaccessible")} inaccessible</Badge>
          <Badge tone="muted">{byStatus("not_a_link")} no resource</Badge>
        </div>
        {mappings.error ? (
          <ErrorState message={mappings.error.message} onRetry={mappings.reload} />
        ) : !mappings.data ? (
          <Skeleton className="mx-5 mb-5 h-64" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-[13px]">
              <thead>
                <tr className="border-y border-ink-200 bg-ink-50/70 text-left text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-500">
                  <th className="px-4 py-2.5">Company</th>
                  <th className="px-4 py-2.5">Reference (verbatim)</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Linked Drive item</th>
                  <th className="px-4 py-2.5 w-[340px]">Map to Drive URL or ID</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <MappingRowView key={m.id} m={m} disabled={busy || m.status === "not_a_link"} onSaved={(t) => (setMsg({ tone: "ok", text: t }), mappings.reload())} onError={(t) => setMsg({ tone: "err", text: t })} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function MappingRowView({ m, disabled, onSaved, onError }: { m: MappingRow; disabled: boolean; onSaved: (t: string) => void; onError: (t: string) => void }) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async (v: string | null) => {
    setSaving(true);
    try {
      await apiFetch(`/api/admin/mappings/${m.id}`, { method: "PUT", body: JSON.stringify({ driveUrlOrId: v }) });
      setValue("");
      onSaved(v ? `“${m.label}” linked after verifying it in Google Drive` : `Mapping for “${m.label}” cleared`);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const tone = m.status === "resolved" ? "success" : m.status === "inaccessible" ? "danger" : m.status === "not_a_link" ? "muted" : "warning";
  return (
    <tr className="border-b border-ink-100 align-top">
      <td className="px-4 py-3">
        <span className="tnum font-mono text-[12px] text-ink-400">{m.lead_id}</span>
        <div className="text-ink-800">{displayCompany(m.company)}</div>
      </td>
      <td className="px-4 py-3">
        <div className="text-ink-900">{m.label}</div>
        <div className="text-[11.5px] text-ink-400">{m.kind === "qc_report" ? "QC report" : "Sample"}</div>
      </td>
      <td className="px-4 py-3">
        <Badge tone={tone}>{m.status.replace(/_/g, " ")}</Badge>
        {m.note && <div className="mt-1 max-w-[220px] text-[11.5px] text-ink-500">{m.note}</div>}
      </td>
      <td className="px-4 py-3">
        {m.status === "resolved" ? (
          <>
            <div className="flex items-center gap-1 text-ink-800">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> {m.drive_name}
            </div>
            <div className="font-mono text-[11px] text-ink-400">{m.drive_id}</div>
            <div className="text-[11px] text-ink-400">
              {m.resolution_source === "manual" ? "Manual" : "From sheet hyperlink"} · {m.resolved_by}
            </div>
          </>
        ) : m.status === "inaccessible" ? (
          <div className="flex items-center gap-1 text-rose-700">
            <AlertTriangle className="h-3.5 w-3.5" /> <span className="font-mono text-[11px]">{m.drive_id}</span>
          </div>
        ) : (
          <span className="text-ink-400">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        {m.status === "not_a_link" ? (
          <span className="text-[12px] text-ink-400">Sheet says no resource exists</span>
        ) : (
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim()) save(value.trim());
            }}
          >
            <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" className="h-8 text-[12.5px]" disabled={disabled || saving} />
            <Button type="submit" size="sm" disabled={disabled || saving || !value.trim()}>
              <Link2 className="h-3.5 w-3.5" /> Verify &amp; link
            </Button>
            {m.status === "resolved" && (
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => save(null)}>
                Clear
              </Button>
            )}
          </form>
        )}
      </td>
    </tr>
  );
}
