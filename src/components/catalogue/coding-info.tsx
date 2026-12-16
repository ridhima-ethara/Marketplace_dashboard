"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Info } from "lucide-react";
import { CODING_MARKETPLACE } from "@/lib/shared/catalogue";
import { cn } from "@/components/ui/primitives";

const WIDTH = 300;

/**
 * The "i" next to Coding Datasets: what the coding marketplace offers. Opens
 * on hover, focus or tap, and is drawn in a portal so the sidebar's scroll
 * area can't clip it.
 */
export function CodingInfo({ className }: { className?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const close = useRef<ReturnType<typeof setTimeout> | null>(null);

  const open = () => {
    if (close.current) clearTimeout(close.current);
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.right + 12, window.innerWidth - WIDTH - 8));
    const top = Math.max(8, Math.min(r.top - 12, window.innerHeight - 280));
    setPos({ top, left });
  };
  const hide = () => {
    close.current = setTimeout(() => setPos(null), 120);
  };

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPos(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !document.getElementById("coding-info")?.contains(t)) setPos(null);
    };
    const onScroll = () => setPos(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onScroll);
    };
  }, [pos]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label="About Coding Datasets"
        aria-expanded={Boolean(pos)}
        aria-controls="coding-info"
        onClick={open}
        onMouseEnter={open}
        onMouseLeave={hide}
        onFocus={open}
        onBlur={hide}
        className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-400 hover:bg-ink-100 hover:text-ink-700", className)}
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {pos &&
        createPortal(
          <div
            id="coding-info"
            role="dialog"
            aria-label={CODING_MARKETPLACE.title}
            onMouseEnter={open}
            onMouseLeave={hide}
            style={{ top: pos.top, left: pos.left, width: WIDTH }}
            className="fixed z-50 rounded-xl border border-ink-200 bg-white p-4 text-left shadow-pop"
          >
            <div className="text-[14px] font-semibold leading-snug text-ink-950">{CODING_MARKETPLACE.title}</div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-600">{CODING_MARKETPLACE.blurb}</p>
            <ul className="mt-2.5 space-y-1.5">
              {CODING_MARKETPLACE.points.map((p) => (
                <li key={p} className="flex gap-2 text-[12.5px] leading-snug text-ink-700">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-brand-500" />
                  {p}
                </li>
              ))}
            </ul>
            <a
              href={CODING_MARKETPLACE.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3.5 inline-flex items-center gap-1 text-[13px] font-medium text-brand-700 hover:underline"
            >
              Visit marketplace.ethara.ai <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>,
          document.body,
        )}
    </>
  );
}
