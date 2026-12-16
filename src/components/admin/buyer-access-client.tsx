"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Loader2, Trash2, X } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, buttonClass, cn } from "@/components/ui/primitives";
import { formatIST } from "@/lib/shared/format";
import type { AccessRequest, BuyerAccessEntry } from "@/lib/server/buyer-access";

const field =
  "h-9 rounded-lg border border-ink-200 bg-white px-3 text-[13.5px] text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

async function call(url: string, method: string, body?: unknown) {
  const res = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  return res.ok ? null : (j?.error?.message ?? "Something went wrong");
}

export function BuyerAccessClient({
  entries,
  requests,
  openSignup,
  appUrl,
}: {
  entries: BuyerAccessEntry[];
  requests: AccessRequest[];
  openSignup: boolean;
  appUrl: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [org, setOrg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    const err = await fn();
    setBusy(false);
    if (err) setError(err);
    router.refresh();
    return err;
  };

  const pending = requests.filter((r) => r.status === "pending");
  const decided = requests.filter((r) => r.status !== "pending").slice(0, 20);

  return (
    <div className="grid gap-5 xl:grid-cols-[1.2fr_1fr]">
      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Who can sign in as a buyer"
            description={`Add a person's email, or a whole company domain (e.g. meta.com). Then share ${appUrl} with them; they sign in with Google.`}
          />
          <form
            className="flex flex-wrap gap-2 px-5 pb-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const err = await run(() => call("/api/admin/buyers", "POST", { value, organisation: org || undefined }));
              if (!err) {
                setValue("");
                setOrg("");
              }
            }}
          >
            <input className={cn(field, "min-w-[220px] flex-1")} value={value} onChange={(e) => setValue(e.target.value)} placeholder="name@company.com or company.com" required aria-label="Email or domain" />
            <input className={cn(field, "w-44")} value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Organisation (e.g. Meta)" aria-label="Organisation" maxLength={160} />
            <button type="submit" disabled={busy} className={buttonClass("primary")}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Add
            </button>
          </form>
          {error && <p className="px-5 pb-3 text-[13px] text-rose-700">{error}</p>}
          {entries.length === 0 ? (
            <p className="border-t border-ink-100 px-5 py-6 text-center text-[13px] text-ink-500">Nobody yet. Add Meta&apos;s domain or a contact&apos;s email to get started.</p>
          ) : (
            <ul className="divide-y divide-ink-100 border-t border-ink-100">
              {entries.map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-5 py-2.5">
                  <Badge tone={e.kind === "domain" ? "brand" : "neutral"}>{e.kind === "domain" ? "Domain" : "Email"}</Badge>
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink-900">
                    {e.kind === "domain" ? `@${e.value}` : e.value}
                    {e.organisation && <span className="ml-2 font-normal text-ink-500">{e.organisation}</span>}
                  </span>
                  <span className="hidden text-[12px] text-ink-400 md:inline">
                    {e.added_by} · {formatIST(e.added_at, false)}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    title="Remove access"
                    disabled={busy}
                    onClick={() =>
                      confirm(`Remove ${e.value}? People covered by it can no longer sign in (existing sessions end at their next sign-in).`) &&
                      run(() => call(`/api/admin/buyers/${e.id}`, "DELETE"))
                    }
                  >
                    <Trash2 className="h-4 w-4 text-rose-600" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="flex flex-wrap items-center gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h3 className="text-[14.5px] font-semibold text-ink-900">Open sign-up</h3>
            <p className="mt-0.5 text-[13px] text-ink-500">
              {openSignup
                ? "On: anyone who verifies an email address can browse the catalogue. Use this only for broad campaigns."
                : "Off: only the emails and domains above can sign in. Everyone else can request access."}
            </p>
          </div>
          <Button variant={openSignup ? "danger" : "secondary"} disabled={busy} onClick={() => run(() => call("/api/admin/buyers", "PATCH", { openSignup: !openSignup }))}>
            {openSignup ? "Turn off" : "Turn on"}
          </Button>
        </Card>
      </div>

      <Card>
        <CardHeader title="Access requests" description="People who asked for access from the sign-in page. Approving adds their email to the list and emails them." />
        {pending.length === 0 && decided.length === 0 ? (
          <EmptyState className="mx-5 mb-5" title="No requests yet" />
        ) : (
          <ul className="divide-y divide-ink-100 border-t border-ink-100">
            {[...pending, ...decided].map((r) => (
              <li key={r.id} className="px-5 py-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium text-ink-900">
                      {r.name ? `${r.name} · ` : ""}
                      {r.email}
                    </div>
                    <div className="text-[12px] text-ink-500">
                      {r.organisation ?? "No company given"} · {formatIST(r.requested_at, false)}
                    </div>
                    {r.message && <p className="mt-1 whitespace-pre-line text-[12.5px] text-ink-700">{r.message}</p>}
                  </div>
                  {r.status === "pending" ? (
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => call(`/api/admin/buyers/requests/${r.id}`, "POST", { decision: "approved" }))}>
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => run(() => call(`/api/admin/buyers/requests/${r.id}`, "POST", { decision: "declined" }))}>
                        <X className="h-3.5 w-3.5" /> Decline
                      </Button>
                    </div>
                  ) : (
                    <Badge tone={r.status === "approved" ? "success" : "muted"}>{r.status === "approved" ? "Approved" : "Declined"}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
