import { Badge, type Tone } from "./primitives";
import { CheckCircle2, Clock, CircleDashed, CircleSlash } from "lucide-react";

/** QC grade indicator. Grades are shown exactly as written in the source. */
export function qcTone(qc: string | null): Tone {
  const v = (qc ?? "").trim().toUpperCase();
  if (v === "A") return "success";
  if (v === "B") return "info";
  if (v === "C") return "warning";
  if (v === "D" || v === "E" || v === "F") return "danger";
  return "muted";
}

export function QcBadge({ value, size = "md" }: { value: string | null; size?: "md" | "lg" }) {
  if (!value) return <Badge tone="muted">Not provided</Badge>;
  const isGrade = /^[A-F]$/i.test(value.trim());
  const tone = qcTone(value);
  if (isGrade) {
    const ring = {
      success: "bg-emerald-600",
      info: "bg-sky-600",
      warning: "bg-amber-500",
      danger: "bg-rose-600",
      muted: "bg-ink-400",
      neutral: "bg-ink-500",
      brand: "bg-brand-600",
    }[tone];
    return (
      <span className="inline-flex items-center gap-2" title={`QC grade ${value.trim()}`}>
        <span
          className={`inline-flex ${size === "lg" ? "h-9 w-9 text-base" : "h-6 w-6 text-[12px]"} items-center justify-center rounded-md font-bold text-white ${ring}`}
        >
          {value.trim()}
        </span>
        {size === "lg" && <span className="text-sm text-ink-600">Grade {value.trim()}</span>}
      </span>
    );
  }
  return (
    <Badge tone="muted">
      <span className="inline-flex items-center gap-1">
        <CircleDashed className="h-3 w-3" />
        {value}
      </span>
    </Badge>
  );
}

export function SamplesBadge({ value }: { value: string | null }) {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "yes")
    return (
      <Badge tone="success">
        <span className="inline-flex items-center gap-1">
          <CheckCircle2 className="h-3 w-3" /> Received
        </span>
      </Badge>
    );
  if (v === "no")
    return (
      <Badge tone="warning">
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3" /> Pending
        </span>
      </Badge>
    );
  if (!value)
    return (
      <Badge tone="muted">
        <span className="inline-flex items-center gap-1">
          <CircleSlash className="h-3 w-3" /> Not provided
        </span>
      </Badge>
    );
  return <Badge tone="neutral">{value}</Badge>;
}

export function StageBadge({ value }: { value: string | null }) {
  if (!value) return <Badge tone="muted">No stage</Badge>;
  const v = value.trim().toLowerCase();
  const tone: Tone = v === "sample qc done" ? "brand" : v.includes("manifest") ? "neutral" : "info";
  return (
    <Badge tone={tone} dot>
      {value}
    </Badge>
  );
}

export function DomainLabel({ value }: { value: string | null }) {
  if (!value) return <Badge tone="muted">No domain</Badge>;
  return (
    <span className="inline-flex max-w-full items-center rounded-md border border-ink-200 bg-ink-50 px-2 py-0.5 text-[12px] font-medium text-ink-700">
      <span className="truncate">{value}</span>
    </span>
  );
}

/**
 * Renders a free-text volume exactly as written, with figures emphasised for
 * scanning. The text itself is never altered or summarised.
 */
export function VolumeText({ value, clamp }: { value: string | null; clamp?: number }) {
  if (!value) return <span className="text-[13px] italic text-ink-400">Not provided in source</span>;
  const parts = value.split(/(~?\d[\d,]*(?:\.\d+)?\s?(?:[KkMBL]\b|TB|TiB|GB|MB|h\b|hrs?\b|%)?)/g);
  return (
    <span
      className="text-[13px] leading-relaxed text-ink-700"
      style={clamp ? { display: "-webkit-box", WebkitLineClamp: clamp, WebkitBoxOrient: "vertical", overflow: "hidden" } : undefined}
      title={clamp ? value : undefined}
    >
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <strong key={i} className="tnum font-semibold text-ink-950">
            {p}
          </strong>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </span>
  );
}
