"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import DOMPurify from "dompurify";
import { ErrorState, cn } from "@/components/ui/primitives";

export type ViewerFile = {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedTime: string | null;
};

export type ViewerProps = { file: ViewerFile; src: string };

/** Max bytes loaded into memory for parsed formats (Office, 3D, DICOM, TIFF). */
export const PARSE_LIMIT = 150 * 1024 * 1024;
/** Text-like files are previewed from the first N bytes. */
export const TEXT_LIMIT = 2 * 1024 * 1024;

async function errorFrom(res: Response): Promise<string> {
  try {
    const j = await res.json();
    return j?.error?.message ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

/** Loads file bytes through the authenticated content proxy. */
export function useFileBytes(src: string, opts: { limit?: number; range?: number } = {}) {
  const key = src ? `${src}|${opts.range ?? ""}` : "";
  const [state, setState] = useState<{ key: string; data: ArrayBuffer | null; error: string | null; truncated: boolean }>({
    key: "",
    data: null,
    error: null,
    truncated: false,
  });
  useEffect(() => {
    if (!src) return;
    const ctrl = new AbortController();
    (async () => {
      const headers: Record<string, string> = {};
      if (opts.range) headers.range = `bytes=0-${opts.range - 1}`;
      const res = await fetch(src, { signal: ctrl.signal, headers });
      if (!res.ok) throw new Error(await errorFrom(res));
      const total = res.headers.get("content-range")?.split("/")[1];
      const buf = await res.arrayBuffer();
      const truncated = res.status === 206 && total !== undefined && total !== "*" && Number(total) > buf.byteLength;
      setState({ key, data: buf, error: null, truncated });
    })().catch((e) => {
      if (ctrl.signal.aborted) return;
      setState({ key, data: null, error: (e as Error).message, truncated: false });
    });
    return () => ctrl.abort();
  }, [src, key, opts.range]);
  const current = state.key === key && Boolean(src);
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: Boolean(src) && !current,
    truncated: current && state.truncated,
  };
}

export function ViewerLoading({ label = "Loading preview…" }: { label?: string }) {
  return (
    <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 text-[13px] text-ink-500">
      <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      {label}
    </div>
  );
}

export function ViewerError({ message }: { message: string }) {
  return <ErrorState title="Preview failed" message={message} className="min-h-[320px]" />;
}

export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 border-b border-ink-200 bg-white px-3 py-2 text-[13px]", className)}>
      {children}
    </div>
  );
}

export function ToolButton({
  onClick,
  disabled,
  title,
  children,
  active,
}: {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={cn(
        "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-2 text-ink-700 transition-colors hover:bg-ink-100 disabled:pointer-events-none disabled:opacity-40",
        active && "bg-ink-100 text-ink-950",
      )}
    >
      {children}
    </button>
  );
}

export function TruncationNote({ shown, total }: { shown: number; total: number | null }) {
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12.5px] text-amber-800">
      Showing the first {(shown / 1024 / 1024).toFixed(1)} MB{total ? ` of ${(total / 1024 / 1024).toFixed(1)} MB` : ""}. Download the
      file to see everything.
    </div>
  );
}

export function requestFullscreen(el: HTMLElement | null) {
  if (!el) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else el.requestFullscreen?.().catch(() => {});
}

/**
 * Removes script-capable markup from HTML produced by document converters.
 * DOMPurify handles the obfuscated forms (java\tscript:, entities, SVG and
 * MathML tricks) a hand-written filter misses.
 */
export function sanitizeHtml(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "link", "meta", "base"],
    FORBID_ATTR: ["style", "srcset"],
    // Links may go to the web or mail; images may be inline data (Word embeds them that way).
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#|data:image\/(?:png|jpe?g|gif|webp|bmp);)/i,
    RETURN_DOM: true,
  });
  if (!clean) return "";
  clean.querySelectorAll("a").forEach((a) => {
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer nofollow");
  });
  return clean.innerHTML;
}
