import Link from "next/link";
import { Download } from "lucide-react";
import { requirePermission } from "@/lib/server/session";
import { Badge, Card, CardHeader, EmptyState, PageHeader, buttonClass, cn } from "@/components/ui/primitives";
import { buyerRows, datasetInterest, insightTotals, listEnquiries, recentActivity } from "@/lib/server/buyer-insights";
import { EnquiryStatus } from "@/components/admin/enquiry-status";
import { actionLabel } from "@/lib/shared/audit-actions";
import { ENQUIRY_INTERESTS, type EnquiryInterest } from "@/lib/shared/catalogue";
import { formatIST, relativeTime } from "@/lib/shared/format";

export const metadata = { title: "Buyer Interest" };

const WINDOWS = [7, 30, 90] as const;

function Tile({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card className="px-4 py-3.5">
      <div className="text-[12px] font-medium text-ink-500">{label}</div>
      <div className="tnum mt-1 text-2xl font-semibold text-ink-950">{value.toLocaleString("en-IN")}</div>
      {hint && <div className="mt-0.5 text-[11.5px] text-ink-400">{hint}</div>}
    </Card>
  );
}

const th = "px-4 py-2 text-left text-[11.5px] font-medium uppercase tracking-wide text-ink-400";
const td = "px-4 py-2.5 text-[13px] text-ink-800";

export default async function InsightsPage({ searchParams }: PageProps<"/insights">) {
  await requirePermission("catalog.insights");
  const sp = await searchParams;
  const days = WINDOWS.includes(Number(sp.days) as (typeof WINDOWS)[number]) ? Number(sp.days) : 30;
  const [totals, buyers, datasets, enquiries, activity] = await Promise.all([
    insightTotals(days),
    buyerRows(days),
    datasetInterest(days),
    listEnquiries(),
    recentActivity(60, { days }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="OTS Catalogue"
        title="Buyer Interest"
        description={`Buyer accounts only, last ${days} days. Staff and signed-out visitors are not counted.`}
        actions={
          <>
            <div className="flex rounded-lg border border-ink-200 bg-white p-0.5">
              {WINDOWS.map((w) => (
                <Link
                  key={w}
                  href={`/insights?days=${w}`}
                  className={cn("rounded-md px-3 py-1 text-[13px] font-medium", w === days ? "bg-ink-950 text-white" : "text-ink-600 hover:bg-ink-100")}
                >
                  {w} days
                </Link>
              ))}
            </div>
            <a href={`/api/admin/catalogue/insights?days=${days}`} className={buttonClass("secondary")}>
              <Download className="h-4 w-4" /> Export CSV
            </a>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Tile label="Buyer accounts" value={totals.buyers} hint="all time" />
        <Tile label="Active buyers" value={totals.activeBuyers} />
        <Tile label="Sign-ins" value={totals.signIns} />
        <Tile label="Dataset views" value={totals.datasetViews} />
        <Tile label="Sample views" value={totals.sampleViews} />
        <Tile label="Enquiries" value={totals.enquiries} hint={totals.pendingRequests ? `${totals.pendingRequests} access request(s) waiting` : undefined} />
      </div>

      <Card>
        <CardHeader title="Enquiries" description="Every buyer request, all time. Reply from your inbox and mark it here." />
        {enquiries.length === 0 ? (
          <EmptyState className="mx-5 mb-5" title="No enquiries yet" />
        ) : (
          <div className="overflow-x-auto border-t border-ink-100">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>Buyer</th>
                  <th className={th}>Dataset</th>
                  <th className={th}>Interest</th>
                  <th className={th}>Message</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {enquiries.map((e) => (
                  <tr key={e.id} className="align-top">
                    <td className={cn(td, "whitespace-nowrap text-ink-500")}>{formatIST(e.created_at, false)}</td>
                    <td className={td}>
                      <a href={`mailto:${e.email}`} className="font-medium text-brand-700 hover:underline">
                        {e.email}
                      </a>
                      <div className="text-[12px] text-ink-500">{e.organisation}</div>
                    </td>
                    <td className={td}>{e.dataset_title ?? "Deleted dataset"}</td>
                    <td className={td}>{ENQUIRY_INTERESTS[e.interest as EnquiryInterest] ?? e.interest}</td>
                    <td className={cn(td, "max-w-md whitespace-pre-line text-ink-600")}>{e.message ?? "None"}</td>
                    <td className={td}>
                      <EnquiryStatus id={e.id} status={e.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Datasets" description={`Last ${days} days.`} />
          <div className="overflow-x-auto border-t border-ink-100">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Dataset</th>
                  <th className={cn(th, "text-right")}>Buyers</th>
                  <th className={cn(th, "text-right")}>Views</th>
                  <th className={cn(th, "text-right")}>Sample views</th>
                  <th className={cn(th, "text-right")}>Enquiries</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {datasets.map((d) => (
                  <tr key={d.id}>
                    <td className={td}>
                      <div className="font-medium text-ink-900">{d.title}</div>
                      <div className="text-[12px] text-ink-500">
                        {d.category}
                        {d.status !== "published" && (
                          <Badge tone="warning" className="ml-2">
                            {d.status}
                          </Badge>
                        )}
                      </div>
                    </td>
                    {[d.buyers, d.views, d.sample_views, d.enquiries].map((n, i) => (
                      <td key={i} className={cn(td, "tnum text-right", n === 0 && "text-ink-300")}>
                        {n}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {datasets.length === 0 && <p className="px-5 py-6 text-center text-[13px] text-ink-500">No datasets yet.</p>}
          </div>
        </Card>

        <Card>
          <CardHeader title="Buyers" description={`Every buyer account; counts for the last ${days} days.`} />
          <div className="overflow-x-auto border-t border-ink-100">
            <table className="w-full">
              <thead>
                <tr>
                  <th className={th}>Buyer</th>
                  <th className={th}>Last seen</th>
                  <th className={cn(th, "text-right")}>Datasets</th>
                  <th className={cn(th, "text-right")}>Sample views</th>
                  <th className={cn(th, "text-right")}>Enquiries</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {buyers.map((b) => (
                  <tr key={b.user_id} className="align-top">
                    <td className={td}>
                      <div className="font-medium text-ink-900">{b.email}</div>
                      <div className="text-[12px] text-ink-500">
                        {b.organisation}
                        {b.status !== "active" && " · disabled"}
                      </div>
                      {b.top_datasets.length > 0 && <div className="mt-0.5 text-[12px] text-ink-500">Most viewed: {b.top_datasets.join(", ")}</div>}
                    </td>
                    <td className={cn(td, "whitespace-nowrap text-ink-500")}>{b.last_seen ? relativeTime(b.last_seen) : b.last_login_at ? relativeTime(b.last_login_at) : "Never"}</td>
                    {[b.datasets_viewed, b.sample_views, b.enquiries].map((n, i) => (
                      <td key={i} className={cn(td, "tnum text-right", n === 0 && "text-ink-300")}>
                        {n}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {buyers.length === 0 && <p className="px-5 py-6 text-center text-[13px] text-ink-500">No buyer has signed in yet.</p>}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Recent activity" description="Latest 60 buyer events. The CSV has the full history." />
        {activity.length === 0 ? (
          <EmptyState className="mx-5 mb-5" title="Nothing yet" />
        ) : (
          <ul className="divide-y divide-ink-100 border-t border-ink-100">
            {activity.map((a, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-5 py-2 text-[13px]">
                <span className="tnum w-36 shrink-0 text-ink-400">{formatIST(a.occurred_at, false)}</span>
                <span className="font-medium text-ink-900">{a.email}</span>
                <span className="text-ink-500">{actionLabel(a.action).toLowerCase()}</span>
                <span className="text-ink-800">{a.resource_name ?? a.dataset ?? ""}</span>
                {a.detail && <span className="text-ink-500">“{a.detail}”</span>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
