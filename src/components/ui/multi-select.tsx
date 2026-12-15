"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { cn } from "./primitives";

/** Compact multi-select filter (pill trigger + popover checklist). */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  format,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
  format?: (v: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const active = value.length > 0;
  const toggle = (o: string) => onChange(value.includes(o) ? value.filter((v) => v !== o) : [...value, o]);
  const fmt = format ?? ((v: string) => v);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors",
          active ? "border-brand-300 bg-brand-50 text-brand-800" : "border-ink-200 bg-white text-ink-700 hover:border-ink-300",
        )}
      >
        {label}
        {active && (
          <span className="tnum rounded bg-brand-600 px-1.5 text-[11px] font-semibold text-white">{value.length}</span>
        )}
        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1.5 w-64 rounded-xl border border-ink-200 bg-white p-1.5 shadow-pop">
          <div className="max-h-72 overflow-auto">
            {options.length === 0 && <p className="px-2 py-3 text-[13px] text-ink-500">No options</p>}
            {options.map((o) => {
              const on = value.includes(o);
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => toggle(o)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-ink-800 hover:bg-ink-50"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                      on ? "border-brand-600 bg-brand-600 text-white" : "border-ink-300",
                    )}
                  >
                    {on && <Check className="h-3 w-3" />}
                  </span>
                  <span className="truncate">{fmt(o)}</span>
                </button>
              );
            })}
          </div>
          {active && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="mt-1 flex w-full items-center justify-center gap-1 rounded-md border-t border-ink-100 px-2 py-1.5 text-[12px] font-medium text-ink-500 hover:text-ink-900"
            >
              <X className="h-3 w-3" /> Clear {label.toLowerCase()}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
