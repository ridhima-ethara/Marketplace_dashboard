"use client";

import Link from "next/link";
import {
  ArrowRight,
  AudioLines,
  Box,
  Building2,
  Code2,
  Database,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Layers,
  PenTool,
  ScanLine,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { DriveSummary, Lead, LeadSummary } from "@/lib/shared/lead-types";
import { displayCompany } from "@/lib/shared/company-name";
import { isShowcaseStage } from "@/lib/shared/source-schema";
import { Skeleton, cn } from "@/components/ui/primitives";
import { VolumeText } from "@/components/ui/status";

type Row = Lead & { drive?: DriveSummary };

/** Icon for a free-text domain from the sheet (falls back to a generic dataset icon). */
export function domainIcon(domain: string | null): LucideIcon {
  const d = (domain ?? "").toLowerCase();
  if (/audio|speech|voice|call/.test(d)) return AudioLines;
  if (/video|egocentric|robot/.test(d)) return Video;
  if (/imaging|medical|health|x-ray|mri|ct\b/.test(d)) return ScanLine;
  if (/cad|3d/.test(d)) return Box;
  if (/interior|design|architect/.test(d)) return PenTool;
  if (/game|gaming/.test(d)) return Gamepad2;
  if (/code|repo|software/.test(d)) return Code2;
  if (/enterprise|company|ops|business/.test(d)) return Building2;
  return Database;
}

function Stat({ icon: Icon, label, value, sub }: { icon: LucideIcon; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3.5 backdrop-blur-sm">
      <div className="flex items-center gap-2 text-[12px] font-medium text-ink-300">
        <Icon className="h-3.5 w-3.5 text-brand-400" /> {label}
      </div>
      <div className="tnum mt-1.5 text-[26px] font-semibold leading-none tracking-tight text-white">{value}</div>
      {sub && <div className="mt-1.5 text-[12px] text-ink-400">{sub}</div>}
    </div>
  );
}

/** Headline band above the pipeline: what is showcased right now, from the same filtered rows. */
export function OverviewHero({ rows, summary, loading }: { rows: Row[] | undefined; summary: LeadSummary | undefined; loading: boolean }) {
  const list = rows ?? [];
  const files = list.reduce((s, r) => s + (r.drive?.files ?? 0), 0);
  const folders = list.reduce((s, r) => s + (r.drive?.folders ?? 0), 0);
  const refs = list.reduce((s, r) => s + (r.drive?.refs ?? 0), 0);
  const linked = list.reduce((s, r) => s + (r.drive?.linked ?? 0), 0);
  const domains = summary?.byDomain ?? [];

  return (
    <section className="tokens-light relative mb-6 overflow-hidden rounded-2xl bg-ink-950 px-5 py-6 md:px-7 md:py-7">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-32 h-[420px] w-[420px] rounded-full opacity-25"
        style={{ background: "radial-gradient(circle, #ee00ee 0%, transparent 65%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-40 left-1/3 h-[360px] w-[360px] rounded-full opacity-15"
        style={{ background: "radial-gradient(circle, #7c3aed 0%, transparent 65%)" }}
      />
      <div className="relative">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-brand-400">Showcase · Sample QC done</p>
        <h2 className="mt-1.5 max-w-2xl text-[22px] font-semibold leading-snug tracking-tight text-white md:text-[26px]">
          QC-checked datasets with samples you can open, play and inspect here
        </h2>
        <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {loading && !rows ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[86px] rounded-xl bg-white/10" />)
          ) : (
            <>
              <Stat icon={Layers} label="Datasets showcased" value={String(summary?.total ?? list.length)} sub={`${summary?.uniqueDomains ?? domains.length} domains`} />
              <Stat icon={FolderOpen} label="Sample sources linked" value={`${linked}/${refs}`} />
              <Stat icon={Database} label="Sample files" value={files.toLocaleString()} />
              <Stat icon={HardDrive} label="Sample folders" value={folders.toLocaleString()} />
            </>
          )}
        </div>
        {domains.length > 0 && (
          <div className="mt-5 flex flex-wrap gap-2">
            {domains.map((d) => {
              const Icon = domainIcon(d.key);
              return (
                <span key={d.key} className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[12px] text-ink-200">
                  <Icon className="h-3.5 w-3.5 text-brand-400" /> {d.key}
                  <span className="tnum text-ink-400">{d.count}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

/** Card view of the same rows: one card per dataset, with what its samples contain and a way in. */
export function DatasetCards({ rows, loading }: { rows: Row[] | undefined; loading: boolean }) {
  if (loading && !rows)
    return (
      <div className="grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-60 rounded-xl" />
        ))}
      </div>
    );
  return (
    <div className={cn("grid gap-4 p-4 md:grid-cols-2 xl:grid-cols-3", loading && "opacity-60")}>
      {(rows ?? []).map((r) => {
        const Icon = domainIcon(r.domain);
        const name = r.dashboard_name ?? displayCompany(r.company);
        const d = r.drive;
        const showcase = isShowcaseStage(r.stage);
        return (
          <article
            key={r.id}
            className="group relative flex flex-col rounded-xl border border-ink-200/80 bg-white p-4 shadow-card transition-all hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-lg"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-50 to-brand-100 text-brand-700 ring-1 ring-brand-200/70">
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-[15.5px] font-semibold text-ink-950" title={name}>
                  <Link href={`/companies/${r.id}`} className="after:absolute after:inset-0 hover:text-brand-700">
                    {name}
                  </Link>
                </h3>
                {r.domain && <div className="mt-0.5 text-[12.5px] text-ink-500">{r.domain}</div>}
              </div>
            </div>

            <div className="mt-3.5 min-h-[60px]">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-400">Total volume</div>
              <VolumeText value={r.total_volume} clamp={3} />
            </div>

            <div className="mt-auto pt-4">
              {d && d.linked > 0 ? (
                <div className="grid grid-cols-3 gap-2 rounded-lg bg-ink-50 p-2.5 text-center">
                  <div>
                    <div className="tnum text-[15px] font-semibold text-ink-950">{d.files.toLocaleString()}</div>
                    <div className="text-[11px] text-ink-500">files</div>
                  </div>
                  <div>
                    <div className="tnum text-[15px] font-semibold text-ink-950">{d.folders.toLocaleString()}</div>
                    <div className="text-[11px] text-ink-500">folders</div>
                  </div>
                  <div>
                    <div className="tnum text-[15px] font-semibold text-ink-950">
                      {d.linked}/{d.refs}
                    </div>
                    <div className="text-[11px] text-ink-500">linked</div>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-[12.5px] text-amber-800">
                  {d?.refs ? "Sample folder not linked yet" : "No samples available yet"}
                </div>
              )}
              <div className="mt-3 flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap gap-1">
                  {(d?.types ?? []).slice(0, 3).map((t) => (
                    <span key={t.label} className="rounded-md border border-ink-200 px-1.5 py-px text-[11px] text-ink-500">
                      {t.label}
                    </span>
                  ))}
                </div>
                {showcase && d && d.linked > 0 && (
                  <Link
                    href={`/companies/${r.id}?item=first`}
                    className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-brand-700"
                  >
                    View samples <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
