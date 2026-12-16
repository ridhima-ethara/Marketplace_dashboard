"use client";

import { displayCompany } from "@/lib/shared/company-name";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Download, LogIn, ShieldAlert, Users, Activity, CalendarCheck } from "lucide-react";
import { useApi } from "@/lib/client/fetch";
import { Badge, Card, EmptyState, ErrorState, Input, Skeleton, buttonClass, cn, type Tone } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { formatIST, relativeTime } from "@/lib/shared/format";
import { actionLabel } from "@/lib/shared/audit-actions";

type Tab = "logins" | "actions" | "admin";

type LoginRow = {
  id: string;
  occurred_at: string;
  event: string;
  result: string;
  reason: string | null;
  email: string | null;
  idp: string | null;
  idp_subject: string | null;
  ip: string | null;
  user_agent: string | null;
  last_active_at: string | null;
  session_status: string | null;
};
type ActionRow = {
  id: string;
  occurred_at: string;
  user_email: string | null;
  action: string;
  lead_id: string | null;
  company: string | null;
  resource_type: string | null;
  resource_id: string | null;
  resource_name: string | null;
  result: string;
  metadata: Record<string, unknown>;
};
type Paged<T> = { rows: T[]; total: number; page: number; pageSize: number; pageCount: number };

const resultTone = (r: string): Tone => (r === "success" ? "success" : r === "denied" ? "danger" : "warning");
const SESSION_TONE: Record<string, Tone> = { active: "success", logged_out: "neutral", expired: "muted", idle_timeout: "muted", revoked: "danger" };
const SESSION_LABEL: Record<string, string> = { active: "Active", logged_out: "Logged out", expired: "Expired", idle_timeout: "Idle timeout", revoked: "Revoked" };
const EVENT_LABEL: Record<string, string> = { login: "Sign-in", logout: "Sign-out", session_expired: "Session expired", session_revoked: "Session revoked" };

function browserOf(ua: string | null) {
  if (!ua) return null;
  const b = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return `${b}${os ? ` · ${os}` : ""}`;
}

function SortTh({ label, k, sort, dir, onSort }: { label: string; k: string; sort: string; dir: string; onSort: (k: string) => void }) {
  const on = sort === k;
  return (
    <th className="px-4 py-2.5" aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button onClick={() => onSort(k)} className="inline-flex items-center gap-1 hover:text-ink-900">
        {label}
        {on ? dir === "asc" ? <ArrowUp className="h-3.5 w-3.5 text-brand-600" /> : <ArrowDown className="h-3.5 w-3.5 text-brand-600" /> : <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />}
      </button>
    </th>
  );
}

const thRow = "border-b border-ink-200 bg-ink-50/70 text-left text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-500";


/** How the person signed in, for the login events table. */
function idpLabel(idp: string | null, subject: string | null): string {
  if (!idp) return "—";
  if (idp === "google") return `Google${subject ? ` · sub …${subject.slice(-6)}` : ""}`;
  if (idp === "password") return "Email and password";
  if (idp === "dev") return "Dev login";
  return idp;
}

export function AuditClient({ canLogins, canExport, canAdmin, scope }: { canLogins: boolean; canExport: boolean; canAdmin: boolean; scope: "all" | "own" }) {
  const [tab, setTab] = useState<Tab>(canLogins ? "logins" : "actions");
  const [f, setF] = useState<Record<string, string>>({ sort: "occurred_at", dir: "desc", page: "1", pageSize: "25" });
  const set = (patch: Record<string, string>) => setF((cur) => ({ ...cur, page: "1", ...patch }));
  const onSort = (k: string) => set({ sort: k, dir: f.sort === k && f.dir === "desc" ? "asc" : "desc" });

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    const keys = tab === "logins" ? ["from", "to", "email", "event", "result", "sort", "dir", "page", "pageSize"] : ["from", "to", "email", "action", "leadId", "result", "resourceType", "sort", "dir", "page", "pageSize"];
    for (const k of keys) if (f[k]) p.set(k, f[k]);
    return p.toString();
  }, [f, tab]);

  const logins = useApi<Paged<LoginRow> & { kpis: Record<string, number> }>(tab === "logins" ? `/api/audit/logins?${qs}` : null);
  const actions = useApi<Paged<ActionRow> & { options: { emails: string[]; actions: string[]; resourceTypes: string[]; companies: { id: string; company: string }[] } }>(
    tab === "actions" ? `/api/audit/actions?${qs}` : null,
  );
  const admin = useApi<Paged<Record<string, unknown>>>(tab === "admin" ? `/api/audit/admin?page=${f.page}&pageSize=${f.pageSize}` : null);

  const switchTab = (t: Tab) => {
    setTab(t);
    setF({ sort: "occurred_at", dir: "desc", page: "1", pageSize: "25" });
  };

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: "logins", label: "Login Activity", show: canLogins },
    { key: "actions", label: scope === "own" ? "My Activity" : "User Action Logs", show: true },
    { key: "admin", label: "Administrative Changes", show: canAdmin },
  ];

  const kpis = logins.data?.kpis;
  return (
    <div>
      <div className="mb-5 flex gap-1 border-b border-ink-200">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.key}
              onClick={() => switchTab(t.key)}
              className={cn(
                "-mb-px border-b-2 px-4 py-2.5 text-[13.5px] font-medium transition-colors",
                tab === t.key ? "border-brand-600 text-ink-950" : "border-transparent text-ink-500 hover:text-ink-800",
              )}
            >
              {t.label}
            </button>
          ))}
      </div>

      {tab === "logins" && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[
            ["Total Registered Users", kpis?.registered, Users],
            ["Unique Users Logged In", kpis?.uniqueLoggedIn, LogIn],
            ["Active Sessions", kpis?.activeSessions, Activity],
            ["Failed Login Attempts", kpis?.failed, ShieldAlert],
            ["Logins Today (IST)", kpis?.today, CalendarCheck],
          ].map(([label, n, Icon]) => {
            const I = Icon as typeof Users;
            return (
              <Card key={label as string} className="p-4">
                <div className="flex items-center justify-between text-[12.5px] text-ink-500">
                  {label as string}
                  <I className="h-4 w-4 text-ink-400" />
                </div>
                {n === undefined ? <Skeleton className="mt-2 h-7 w-12" /> : <div className="tnum mt-1.5 text-2xl font-semibold text-ink-950">{n as number}</div>}
              </Card>
            );
          })}
        </div>
      )}

      {tab !== "admin" && (
        <Card className="mb-4 p-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col text-[12px] text-ink-500">
              From (IST)
              <Input type="date" value={f.from ?? ""} onChange={(e) => set({ from: e.target.value })} className="mt-1 h-8 w-40" />
            </label>
            <label className="flex flex-col text-[12px] text-ink-500">
              To (IST)
              <Input type="date" value={f.to ?? ""} onChange={(e) => set({ to: e.target.value })} className="mt-1 h-8 w-40" />
            </label>
            {scope === "all" || tab === "logins" ? (
              <label className="flex flex-col text-[12px] text-ink-500">
                User email
                <Input
                  value={f.email ?? ""}
                  onChange={(e) => set({ email: e.target.value })}
                  placeholder="name@ethara.ai"
                  className="mt-1 h-8 w-52"
                  list={tab === "actions" ? "audit-emails" : undefined}
                />
                <datalist id="audit-emails">
                  {actions.data?.options.emails.map((e) => <option key={e} value={e} />)}
                </datalist>
              </label>
            ) : null}
            {tab === "logins" ? (
              <>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Event
                  <Select value={f.event ?? ""} onChange={(e) => set({ event: e.target.value })} className="mt-1 block h-8">
                    <option value="">All events</option>
                    {Object.entries(EVENT_LABEL).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Login status
                  <Select value={f.result ?? ""} onChange={(e) => set({ result: e.target.value })} className="mt-1 block h-8">
                    <option value="">Any result</option>
                    <option value="success">Success</option>
                    <option value="failure">Failure</option>
                  </Select>
                </label>
              </>
            ) : (
              <>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Action
                  <Select value={f.action ?? ""} onChange={(e) => set({ action: e.target.value })} className="mt-1 block h-8 max-w-52">
                    <option value="">All actions</option>
                    {actions.data?.options.actions.map((a) => (
                      <option key={a} value={a}>
                        {actionLabel(a)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Company
                  <Select value={f.leadId ?? ""} onChange={(e) => set({ leadId: e.target.value })} className="mt-1 block h-8 max-w-56">
                    <option value="">All companies</option>
                    {actions.data?.options.companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id} · {displayCompany(c.company)}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Resource type
                  <Select value={f.resourceType ?? ""} onChange={(e) => set({ resourceType: e.target.value })} className="mt-1 block h-8">
                    <option value="">Any resource</option>
                    {actions.data?.options.resourceTypes.map((r) => (
                      <option key={r} value={r}>
                        {r.replace(/_/g, " ")}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="flex flex-col text-[12px] text-ink-500">
                  Result
                  <Select value={f.result ?? ""} onChange={(e) => set({ result: e.target.value })} className="mt-1 block h-8">
                    <option value="">Any result</option>
                    <option value="success">Success</option>
                    <option value="failure">Failure</option>
                    <option value="denied">Denied</option>
                  </Select>
                </label>
              </>
            )}
            <button
              onClick={() => setF({ sort: "occurred_at", dir: "desc", page: "1", pageSize: f.pageSize })}
              className="h-8 rounded-lg px-2.5 text-[13px] font-medium text-ink-500 hover:bg-ink-100 hover:text-ink-900"
            >
              Reset
            </button>
            {canExport && (
              <a className={buttonClass("secondary", "sm", "ml-auto")} href={`/api/export/activity?type=${tab}&${qs}`}>
                <Download className="h-3.5 w-3.5" /> Export CSV
              </a>
            )}
          </div>
        </Card>
      )}

      <Card>
        {tab === "logins" && (
          <LogTable
            state={logins}
            empty="No login events match these filters."
            onPage={(p) => setF((c) => ({ ...c, page: String(p) }))}
            onPageSize={(s) => set({ pageSize: String(s) })}
            head={
              <tr className={thRow}>
                <SortTh label="User Email" k="email" sort={f.sort} dir={f.dir} onSort={onSort} />
                <SortTh label="Login Time" k="occurred_at" sort={f.sort} dir={f.dir} onSort={onSort} />
                <th className="px-4 py-2.5">Last Active</th>
                <th className="px-4 py-2.5">Session Status</th>
                <SortTh label="Login Result" k="result" sort={f.sort} dir={f.dir} onSort={onSort} />
                <th className="px-4 py-2.5">Identity / Device</th>
              </tr>
            }
            row={(r: LoginRow) => (
              <tr key={r.id} className="border-b border-ink-100 align-top text-[13px]">
                <td className="px-4 py-3">
                  <div className="font-medium text-ink-900">{r.email ?? <span className="italic text-ink-400">Unknown (no verified identity)</span>}</div>
                  <div className="text-[12px] text-ink-500">{EVENT_LABEL[r.event] ?? r.event}</div>
                </td>
                <td className="tnum whitespace-nowrap px-4 py-3 text-ink-700">{formatIST(r.occurred_at)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-ink-600" title={r.last_active_at ? formatIST(r.last_active_at) : undefined}>
                  {r.event === "login" && r.result === "success" ? relativeTime(r.last_active_at) : "—"}
                </td>
                <td className="px-4 py-3">
                  {r.session_status ? <Badge tone={SESSION_TONE[r.session_status] ?? "neutral"}>{SESSION_LABEL[r.session_status] ?? r.session_status}</Badge> : <span className="text-ink-400">—</span>}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={resultTone(r.result)} dot>
                    {r.result === "success" ? "Success" : "Failed"}
                  </Badge>
                  {r.reason && <div className="mt-1 text-[11.5px] text-ink-500">{r.reason.replace(/_/g, " ")}</div>}
                </td>
                <td className="px-4 py-3 text-[12px] text-ink-500">
                  <div>{idpLabel(r.idp, r.idp_subject)}</div>
                  <div>
                    {browserOf(r.user_agent) ?? ""}
                    {r.ip ? ` · ${r.ip}` : ""}
                  </div>
                </td>
              </tr>
            )}
          />
        )}
        {tab === "actions" && (
          <LogTable
            state={actions}
            empty="No activity matches these filters."
            onPage={(p) => setF((c) => ({ ...c, page: String(p) }))}
            onPageSize={(s) => set({ pageSize: String(s) })}
            head={
              <tr className={thRow}>
                <SortTh label="User Email" k="user_email" sort={f.sort} dir={f.dir} onSort={onSort} />
                <SortTh label="Timestamp" k="occurred_at" sort={f.sort} dir={f.dir} onSort={onSort} />
                <SortTh label="Action" k="action" sort={f.sort} dir={f.dir} onSort={onSort} />
                <SortTh label="Company" k="lead_id" sort={f.sort} dir={f.dir} onSort={onSort} />
                <th className="px-4 py-2.5">Resource</th>
                <SortTh label="Result" k="result" sort={f.sort} dir={f.dir} onSort={onSort} />
              </tr>
            }
            row={(r: ActionRow) => (
              <tr key={r.id} className="border-b border-ink-100 align-top text-[13px]">
                <td className="px-4 py-3 font-medium text-ink-900">{r.user_email ?? "—"}</td>
                <td className="tnum whitespace-nowrap px-4 py-3 text-ink-700" title={`UTC ${new Date(r.occurred_at).toISOString()}`}>
                  {formatIST(r.occurred_at)}
                </td>
                <td className="px-4 py-3 text-ink-800">{actionLabel(r.action)}</td>
                <td className="px-4 py-3">
                  {r.lead_id ? (
                    <a href={`/companies/${r.lead_id}`} className="text-ink-800 hover:text-brand-700">
                      <span className="tnum font-mono text-[12px] text-ink-400">{r.lead_id}</span> {displayCompany(r.company)}
                    </a>
                  ) : (
                    <span className="text-ink-400">—</span>
                  )}
                </td>
                <td className="max-w-[320px] px-4 py-3">
                  {r.resource_name || r.resource_id ? (
                    <>
                      <div className="truncate text-ink-800" title={r.resource_name ?? r.resource_id ?? ""}>
                        {r.resource_name ?? r.resource_id}
                      </div>
                      <div className="truncate text-[11.5px] text-ink-400">
                        {r.resource_type?.replace(/_/g, " ")}
                        {r.resource_name && r.resource_id ? ` · ${r.resource_id}` : ""}
                      </div>
                    </>
                  ) : r.metadata && (r.metadata as { query?: string }).query ? (
                    <span className="text-ink-600">“{String((r.metadata as { query?: string }).query)}”</span>
                  ) : (
                    <span className="text-ink-400">{r.resource_type?.replace(/_/g, " ") ?? "—"}</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={resultTone(r.result)} dot>
                    {r.result}
                  </Badge>
                </td>
              </tr>
            )}
          />
        )}
        {tab === "admin" && (
          <LogTable
            state={admin}
            empty="No administrative changes recorded yet."
            onPage={(p) => setF((c) => ({ ...c, page: String(p) }))}
            onPageSize={(s) => set({ pageSize: String(s) })}
            head={
              <tr className={thRow}>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Admin</th>
                <th className="px-4 py-2.5">Change</th>
                <th className="px-4 py-2.5">Target</th>
                <th className="px-4 py-2.5">Before → After</th>
              </tr>
            }
            row={(r: Record<string, unknown>) => (
              <tr key={String(r.id)} className="border-b border-ink-100 align-top text-[13px]">
                <td className="tnum whitespace-nowrap px-4 py-3 text-ink-700">{formatIST(r.occurred_at as string)}</td>
                <td className="px-4 py-3 font-medium text-ink-900">{String(r.actor_email)}</td>
                <td className="px-4 py-3 text-ink-800">{String(r.action).replace(/[._]/g, " ")}</td>
                <td className="px-4 py-3 text-ink-600">
                  {String(r.target_type)}
                  {r.target_id ? <span className="block font-mono text-[11.5px] text-ink-400">{String(r.target_id)}</span> : null}
                </td>
                <td className="px-4 py-3">
                  <details>
                    <summary className="cursor-pointer text-[12.5px] text-brand-700">View diff</summary>
                    <pre className="mt-2 max-h-64 max-w-xl overflow-auto rounded-md bg-ink-50 p-2 text-[11px] text-ink-700">
                      {JSON.stringify({ before: r.before_state, after: r.after_state, metadata: r.metadata }, null, 2)}
                    </pre>
                  </details>
                </td>
              </tr>
            )}
          />
        )}
      </Card>
      <p className="mt-3 text-[12px] text-ink-500">
        Times are stored in UTC and shown in IST. Audit records are append-only: they cannot be edited or deleted from the platform, and
        are only purged by the retention job after the configured retention period.
      </p>
    </div>
  );
}

function LogTable<T>({
  state,
  head,
  row,
  empty,
  onPage,
  onPageSize,
}: {
  state: { data: Paged<T> | null; error: { message: string } | null; loading: boolean; reload: () => void };
  head: React.ReactNode;
  row: (r: T) => React.ReactNode;
  empty: string;
  onPage: (p: number) => void;
  onPageSize: (s: number) => void;
}) {
  if (state.error) return <ErrorState message={state.error.message} onRetry={state.reload} />;
  const d = state.data;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px]">
          <thead>{head}</thead>
          <tbody className={cn(state.loading && d && "opacity-60")}>
            {!d &&
              Array.from({ length: 8 }).map((_, i) => (
                <tr key={i} className="border-b border-ink-100">
                  <td colSpan={6} className="px-4 py-3">
                    <Skeleton className="h-5" />
                  </td>
                </tr>
              ))}
            {d?.rows.map(row)}
          </tbody>
        </table>
        {d && d.total === 0 && <EmptyState title={empty} />}
      </div>
      {d && d.total > 0 && (
        <Pagination page={d.page} pageCount={d.pageCount} pageSize={d.pageSize} total={d.total} onPage={onPage} onPageSize={onPageSize} noun="events" />
      )}
    </>
  );
}
