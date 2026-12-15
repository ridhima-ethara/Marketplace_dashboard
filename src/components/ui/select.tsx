"use client";

import { Children, isValidElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "./primitives";

type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean };
type Opt = { value: string; label: string; disabled: boolean };

function textOf(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (isValidElement(n)) return textOf((n.props as { children?: ReactNode }).children);
  return "";
}

/**
 * Themed replacement for <select>. Takes the same <option> children and calls
 * onChange with { target: { value } }, so existing call sites keep working,
 * while the open list follows the dashboard's light and dark themes instead of
 * the operating system's menu.
 */
export function Select({
  value,
  onChange,
  children,
  className,
  disabled,
  title,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
}) {
  const opts: Opt[] = Children.toArray(children)
    .filter((c): c is ReactElement<OptionProps> => isValidElement(c) && c.type === "option")
    .map((c) => ({ value: String(c.props.value ?? textOf(c.props.children)), label: textOf(c.props.children), disabled: Boolean(c.props.disabled) }));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const current = opts.find((o) => o.value === value) ?? opts[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const choose = (o: Opt) => {
    if (o.disabled) return;
    setOpen(false);
    if (o.value !== value) onChange({ target: { value: o.value } });
  };
  const openList = () => {
    setActive(Math.max(0, opts.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const move = (d: number) => {
    let i = active;
    for (let n = 0; n < opts.length; n++) {
      i = (i + d + opts.length) % opts.length;
      if (!opts[i].disabled) break;
    }
    setActive(i);
  };

  return (
    <div ref={root} className={cn("relative inline-block", className?.includes("block") && "block")}>
      <button
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) openList();
            else move(e.key === "ArrowDown" ? 1 : -1);
          } else if ((e.key === "Enter" || e.key === " ") && open) {
            e.preventDefault();
            if (opts[active]) choose(opts[active]);
          } else if (e.key === "Escape" || e.key === "Tab") setOpen(false);
        }}
        className={cn(
          "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-ink-200 bg-white pl-3 pr-2 text-left text-sm text-ink-800 shadow-card transition-colors hover:border-ink-300 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:opacity-60",
          open && "border-brand-400 ring-2 ring-brand-100",
          className,
        )}
      >
        <span className="truncate">{current?.label ?? ""}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-ink-400 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          className="absolute left-0 z-50 mt-1.5 max-h-72 min-w-full overflow-auto rounded-xl border border-ink-200 bg-white p-1 shadow-lg"
        >
          {opts.map((o, i) => {
            const selected = o.value === value;
            return (
              <li
                key={o.value + i}
                data-index={i}
                role="option"
                aria-selected={selected}
                aria-disabled={o.disabled}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px]",
                  i === active ? "bg-brand-50 text-ink-950" : "text-ink-700",
                  selected && "font-medium text-brand-700",
                  o.disabled && "cursor-not-allowed opacity-50",
                )}
              >
                <Check className={cn("h-3.5 w-3.5 shrink-0", selected ? "text-brand-600" : "invisible")} />
                {o.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
