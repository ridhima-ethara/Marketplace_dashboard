"use client";

import { displayCompany } from "@/lib/shared/company-name";
import { Fragment, useState } from "react";
import { Check, ChevronDown, ChevronRight, Lock, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import { apiFetch, useApi } from "@/lib/client/fetch";
import { Badge, Button, Card, CardHeader, ErrorState, Input, Skeleton, cn } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { MultiSelect } from "@/components/ui/multi-select";
import { formatIST } from "@/lib/shared/format";
import {
  ADMIN_LOCKED,
  ADMIN_MODULE_PERMISSIONS,
  ASSIGNABLE_ROLES,
  CONSOLE_LABEL,
  MODULES,
  PERMISSIONS,
  PROTECTED_ADMIN_EMAILS,
  ROLE_LABELS,
  effectivePermissions,
  type AssignableRole,
  type Permission,
  type PermissionOverrides,
  type Role,
} from "@/lib/shared/permissions";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  status: "active" | "disabled";
  idp_subject: string | null;
  has_password: boolean;
  provisioned_by: string;
  created_at: string;
  last_login_at: string | null;
  active_sessions: number;
  companies: string[];
  overrides: PermissionOverrides;
  protected: boolean;
  effective: Permission[];
};
type Data = { users: UserRow[]; matrix: Record<Role, Permission[]>; companies: { id: string; company: string }[] };

export function UsersClient({ selfId }: { selfId: string }) {
  const { data, error, loading, reload } = useApi<Data>("/api/admin/users");
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignableRole>("team_member");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: "ok", text: ok });
      reload();
      return true;
    } catch (e) {
      setMsg({ tone: "err", text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const patch = (id: string, body: object, ok: string) => act(() => apiFetch(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(body) }), ok);

  if (error) return <ErrorState message={error.message} onRetry={reload} />;
  if (loading && !data) return <Skeleton className="h-96 rounded-xl" />;
  const d = data!;
  const companyName = (id: string) => {
    const c = d.companies.find((x) => x.id === id);
    return c ? displayCompany(c.company) : id;
  };
  const admins = d.users.filter((u) => u.role === "admin" && u.status === "active").length;

  return (
    <div className="space-y-5">
      {msg && (
        <div
          className={cn(
            "rounded-lg border px-4 py-2.5 text-[13px]",
            msg.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800",
          )}
          role="status"
        >
          {msg.text}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <ConsoleCard
          title="Admin Console"
          count={admins}
          body="Complete dashboard, User Management, User Activity & Audit Logs, and Integrations & Settings."
        />
        <ConsoleCard
          title="User Console"
          count={d.users.filter((u) => u.role !== "admin" && u.status === "active").length}
          body="Pipeline, company details and sample previews. No user activity, user management, audit logs or integrations unless an admin grants them."
        />
      </div>

      <Card>
        <CardHeader
          title="Add a user"
          description="Add any email address and choose a console. The account becomes usable when that person first signs in with Google."
        />
        <form
          className="flex flex-col gap-3 px-5 pb-5 md:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => apiFetch("/api/admin/users", { method: "POST", body: JSON.stringify({ email, role }) }), `${email} added to the ${CONSOLE_LABEL(role)}`).then(
              (ok) => ok && setEmail(""),
            );
          }}
        >
          <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@company.com" className="md:max-w-sm" />
          <Select value={role} onChange={(e) => setRole(e.target.value as AssignableRole)} aria-label="Role">
            {ASSIGNABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]} · {CONSOLE_LABEL(r)}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" disabled={busy || !email}>
            <UserPlus className="h-4 w-4" /> Add user
          </Button>
        </form>
      </Card>

      <Card>
        <CardHeader
          title="Users"
          description={`${d.users.length} accounts. Roles, module access and company access are enforced on every page and API call. Protected admins (${PROTECTED_ADMIN_EMAILS.join(", ")}) can't lose Admin access.`}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-[13px]">
            <thead>
              <tr className="border-y border-ink-200 bg-ink-50/70 text-left text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-500">
                <th className="px-4 py-2.5">User</th>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Modules</th>
                <th className="px-4 py-2.5">Last sign-in</th>
                <th className="px-4 py-2.5">Sessions</th>
              </tr>
            </thead>
            <tbody>
              {d.users.map((u) => {
                const self = u.id === selfId;
                const locked = u.protected;
                const isOpen = open === u.id;
                const modulesOn = MODULES.filter((m) => m.permissions.some((p) => u.effective.includes(p)));
                return (
                  <Fragment key={u.id}>
                    <tr className={cn("border-b border-ink-100 align-top", isOpen && "bg-brand-50/30")}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink-900">
                          {u.email}
                          {self && <Badge tone="brand">You</Badge>}
                          {locked && (
                            <span title="Protected admin: role, status and admin modules can't be removed">
                              <Badge tone="info">
                                <Lock className="mr-0.5 inline h-3 w-3" /> Protected
                              </Badge>
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-ink-500">
                          {u.name ?? "—"} · {[u.has_password && "Password set", u.idp_subject && "Google account linked"].filter(Boolean).join(" · ") || "No password yet"} · added by {u.provisioned_by}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Select
                          value={u.role === "admin" ? "admin" : "team_member"}
                          disabled={busy || self || locked}
                          title={locked ? "Protected admin" : self ? "You can't change your own role" : undefined}
                          onChange={(e) => patch(u.id, { role: e.target.value }, `${u.email} moved to the ${CONSOLE_LABEL(e.target.value as Role)}`)}
                          className="h-8 text-[13px]"
                          aria-label={`Role for ${u.email}`}
                        >
                          {ASSIGNABLE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </Select>
                        <div className="mt-1 text-[11.5px] text-ink-500">{CONSOLE_LABEL(u.role)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          disabled={busy || self || locked}
                          onClick={() =>
                            patch(u.id, { status: u.status === "active" ? "disabled" : "active" }, `${u.email} ${u.status === "active" ? "disabled" : "re-enabled"}`)
                          }
                          className="disabled:cursor-not-allowed"
                          title={locked ? "Protected admin" : self ? "You can't disable yourself" : u.status === "active" ? "Disable access" : "Re-enable access"}
                        >
                          <Badge tone={u.status === "active" ? "success" : "danger"} dot>
                            {u.status === "active" ? "Active" : "Disabled"}
                          </Badge>
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex max-w-[340px] flex-wrap gap-1">
                          {modulesOn.map((m) => (
                            <span key={m.key} className="rounded-md bg-ink-100 px-1.5 py-px text-[11.5px] text-ink-700">
                              {m.label}
                            </span>
                          ))}
                          {Object.keys(u.overrides).length > 0 && <Badge tone="warning">Customised</Badge>}
                        </div>
                        <button
                          onClick={() => setOpen(isOpen ? null : u.id)}
                          className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-700 hover:underline"
                          aria-expanded={isOpen}
                        >
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />} Manage access
                        </button>
                      </td>
                      <td className="tnum whitespace-nowrap px-4 py-3 text-ink-600">{formatIST(u.last_login_at, false)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="tnum">{u.active_sessions}</span>
                          {u.active_sessions > 0 && !self && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => act(() => apiFetch(`/api/admin/users/${u.id}/sessions`, { method: "DELETE" }), `Signed ${u.email} out everywhere`)}
                            >
                              <LogOut className="h-3.5 w-3.5" /> Sign out
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-ink-200 bg-brand-50/20">
                        <td colSpan={6} className="px-4 pb-5 pt-1">
                          <AccessEditor
                            key={JSON.stringify(u.overrides) + u.role}
                            user={u}
                            self={self}
                            rolePerms={d.matrix[u.role] ?? []}
                            busy={busy}
                            companies={d.companies.map((c) => c.id)}
                            companyName={companyName}
                            onSave={(changes) =>
                              act(
                                () => apiFetch(`/api/admin/users/${u.id}/permissions`, { method: "PUT", body: JSON.stringify({ changes }) }),
                                `Module access updated for ${u.email}`,
                              )
                            }
                            onCompanies={(v) => patch(u.id, { companies: v }, `Company access updated for ${u.email}`)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <PermissionMatrix
        matrix={d.matrix}
        onSave={(r, perms) =>
          act(() => apiFetch("/api/admin/roles", { method: "PUT", body: JSON.stringify({ role: r, permissions: perms }) }), `${CONSOLE_LABEL(r)} defaults saved`)
        }
        busy={busy}
      />
    </div>
  );
}

function ConsoleCard({ title, count, body }: { title: string; count: number; body: string }) {
  return (
    <Card className="flex items-start gap-3 p-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-200/70">
        <ShieldCheck className="h-5 w-5" />
      </span>
      <div>
        <div className="flex items-baseline gap-2">
          <h3 className="text-[15px] font-semibold text-ink-950">{title}</h3>
          <span className="tnum text-[12.5px] text-ink-500">
            {count} active {count === 1 ? "account" : "accounts"}
          </span>
        </div>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-600">{body}</p>
      </div>
    </Card>
  );
}

/** Per-user module toggles. A change that matches the role default clears the override. */
function AccessEditor({
  user,
  self,
  rolePerms,
  busy,
  companies,
  companyName,
  onSave,
  onCompanies,
}: {
  user: UserRow;
  self: boolean;
  rolePerms: Permission[];
  busy: boolean;
  companies: string[];
  companyName: (id: string) => string;
  onSave: (changes: Partial<Record<Permission, boolean | null>>) => void;
  onCompanies: (v: string[]) => void;
}) {
  const defaults = effectivePermissions(user.role, rolePerms, {}, user.email);
  const [draft, setDraft] = useState<Set<Permission>>(() => new Set(user.effective));
  const current = new Set(user.effective);
  const changes: Partial<Record<Permission, boolean | null>> = {};
  for (const m of MODULES)
    for (const p of m.permissions) {
      if (draft.has(p) === current.has(p)) continue;
      changes[p] = draft.has(p) === defaults.has(p) ? null : draft.has(p);
    }
  const dirty = Object.keys(changes).length > 0;
  const isLocked = (p: Permission) => (user.protected && user.role === "admin" && ADMIN_LOCKED.includes(p)) || (self && p === "users.manage");
  const toggle = (p: Permission) =>
    setDraft((d) => {
      const n = new Set(d);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const scoped = !draft.has("leads.view_all");

  return (
    <div className="rounded-xl border border-ink-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[13.5px] font-semibold text-ink-950">Module access for {user.email}</div>
          <div className="text-[12px] text-ink-500">
            Starts from the {CONSOLE_LABEL(user.role)} defaults. Granted or revoked modules apply only to this person.
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={!dirty || busy} onClick={() => setDraft(new Set(user.effective))}>
            Discard
          </Button>
          <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={() => onSave(changes)}>
            Save access
          </Button>
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {MODULES.map((m) => (
          <div key={m.key} className="rounded-lg border border-ink-100 p-3">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-ink-900">{m.label}</span>
              {m.adminModule && <span className="rounded bg-ink-100 px-1.5 py-px text-[10.5px] font-medium uppercase tracking-wide text-ink-500">Admin module</span>}
            </div>
            <div className="mb-2 text-[11.5px] text-ink-500">{m.description}</div>
            <ul className="space-y-1.5">
              {m.permissions.map((p) => {
                const on = draft.has(p);
                const lock = isLocked(p);
                const custom = on !== defaults.has(p);
                return (
                  <li key={p} className="flex items-center gap-2.5">
                    <button
                      role="switch"
                      aria-checked={on}
                      disabled={lock || busy}
                      onClick={() => toggle(p)}
                      className={cn(
                        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                        on ? "bg-brand-600" : "bg-ink-300",
                        (lock || busy) && "cursor-not-allowed opacity-60",
                      )}
                      aria-label={`${PERMISSIONS[p]} for ${user.email}`}
                    >
                      <span className={cn("inline-block h-4 w-4 rounded-full bg-white shadow transition-transform", on ? "translate-x-[18px]" : "translate-x-0.5")} />
                    </button>
                    <span className="text-[12.5px] text-ink-800">{PERMISSIONS[p]}</span>
                    {lock && <Lock className="h-3 w-3 text-ink-400" aria-label="Locked" />}
                    {custom && <span className="text-[11px] font-medium text-amber-700">{on ? "granted" : "revoked"}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <div className="rounded-lg border border-ink-100 p-3">
          <div className="text-[13px] font-semibold text-ink-900">Company access</div>
          <div className="mb-2 text-[11.5px] text-ink-500">Which companies&apos; samples this person can open.</div>
          {scoped ? (
            <div className="space-y-1.5">
              <MultiSelect
                label={user.companies.length ? "Assigned" : "Assign companies"}
                options={companies}
                value={user.companies}
                format={(id) => `${id} · ${companyName(id)}`}
                onChange={onCompanies}
              />
              {user.companies.length === 0 && <div className="text-[11.5px] text-amber-700">No companies assigned, so this person can&apos;t open any samples yet.</div>}
            </div>
          ) : (
            <span className="text-[12.5px] text-ink-600">All companies</span>
          )}
        </div>
      </div>
    </div>
  );
}

function PermissionMatrix({ matrix, onSave, busy }: { matrix: Record<Role, Permission[]>; onSave: (r: Role, p: Permission[]) => void; busy: boolean }) {
  const [draft, setDraft] = useState(matrix);
  const roles = ASSIGNABLE_ROLES;
  const dirty = (r: Role) => [...(draft[r] ?? [])].sort().join() !== [...(matrix[r] ?? [])].sort().join();
  const toggle = (r: Role, p: Permission) =>
    setDraft((d) => ({ ...d, [r]: (d[r] ?? []).includes(p) ? d[r].filter((x) => x !== p) : [...(d[r] ?? []), p] }));
  return (
    <Card>
      <CardHeader
        title="Console defaults"
        description="What each role gets by default. Admin always keeps user management, integrations and full audit access. Admin modules are never part of the User Console default; grant them to individual people instead."
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="border-y border-ink-200 bg-ink-50/70 text-left text-[12px] font-semibold uppercase tracking-[0.04em] text-ink-500">
              <th className="px-4 py-2.5">Module / permission</th>
              {roles.map((r) => (
                <th key={r} className="px-4 py-2.5 text-center">
                  {CONSOLE_LABEL(r)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <Fragment key={m.key}>
                <tr className="border-b border-ink-100 bg-ink-50/40">
                  <td colSpan={1 + roles.length} className="px-4 py-1.5 text-[12px] font-semibold text-ink-700">
                    {m.label}
                  </td>
                </tr>
                {m.permissions.map((p) => (
                  <tr key={p} className="border-b border-ink-100">
                    <td className="px-4 py-2.5 pl-7">
                      <div className="text-ink-900">{PERMISSIONS[p]}</div>
                      <div className="font-mono text-[11px] text-ink-400">{p}</div>
                    </td>
                    {roles.map((r) => {
                      const locked = (r === "admin" && ADMIN_LOCKED.includes(p)) || (r !== "admin" && ADMIN_MODULE_PERMISSIONS.includes(p));
                      const on = r !== "admin" && ADMIN_MODULE_PERMISSIONS.includes(p) ? false : (draft[r] ?? []).includes(p);
                      return (
                        <td key={r} className="px-4 py-2.5 text-center">
                          <button
                            disabled={locked}
                            onClick={() => toggle(r, p)}
                            title={r !== "admin" && ADMIN_MODULE_PERMISSIONS.includes(p) ? "Admin module: grant it to a specific user instead" : undefined}
                            className={cn(
                              "inline-flex h-5 w-5 items-center justify-center rounded border",
                              on ? "border-brand-600 bg-brand-600 text-white" : "border-ink-300 bg-white",
                              locked && "cursor-not-allowed opacity-50",
                            )}
                            aria-label={`${CONSOLE_LABEL(r)}: ${PERMISSIONS[p]}`}
                            aria-pressed={on}
                          >
                            {on && <Check className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="px-4 py-3 text-[12px] text-ink-500">Changes take effect on each user&apos;s next request.</td>
              {roles.map((r) => (
                <td key={r} className="px-4 py-3 text-center">
                  <Button size="sm" variant={dirty(r) ? "primary" : "secondary"} disabled={!dirty(r) || busy} onClick={() => onSave(r, draft[r] ?? [])}>
                    Save
                  </Button>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}
