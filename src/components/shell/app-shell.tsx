"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  AudioLines,
  Box,
  Building2,
  ChartColumn,
  Code2,
  Database,
  ExternalLink,
  Eye,
  FolderTree,
  Gamepad2,
  LayoutDashboard,
  Lock,
  LogIn,
  LogOut,
  Menu,
  ScrollText,
  Search,
  Settings2,
  PackageOpen,
  ScanLine,
  ShieldCheck,
  Store,
  TrendingUp,
  UserCheck,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { cn } from "@/components/ui/primitives";
import { signInHref } from "@/lib/shared/auth-links";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import type { NavItem } from "./nav";
import { CategoryIcon } from "@/components/catalogue/category-icon";
import { CODING_MARKETPLACE, datasetHref, type SidebarDataset } from "@/lib/shared/catalogue";
import { CodingInfo } from "@/components/catalogue/coding-info";
import type { CatalogGroup } from "@/lib/server/catalog";

const ICONS = { LayoutDashboard, Workflow, Building2, FolderTree, ShieldCheck, ChartColumn, ScrollText, Users, Settings2, Store, TrendingUp, PackageOpen, UserCheck, Code2 };

/** A recognisable icon per domain; anything unknown gets a neutral one. */
export function domainIcon(domain: string) {
  const d = domain.toLowerCase();
  if (d.includes("imaging") || d.includes("health")) return ScanLine;
  if (d.includes("audio") || d.includes("speech")) return AudioLines;
  if (d.includes("cad") || d.includes("3d")) return Box;
  if (d.includes("ego") || d.includes("video") || d.includes("robot")) return Eye;
  if (d.includes("game")) return Gamepad2;
  if (d.includes("code")) return Code2;
  if (d.includes("enterprise")) return Database;
  return Activity;
}

export type ShellUser = { email: string; name: string | null; pictureUrl: string | null; roleLabel: string; isStaff: boolean };

// ---- Jump to ------------------------------------------------------------------

type JumpTarget = { href: string; label: string; hint: string };

function JumpTo({ targets, onNavigate }: { targets: JumpTarget[]; onNavigate?: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // "/" focuses the search from anywhere (unless typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== "/" || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? targets.filter((t) => `${t.label} ${t.hint}`.toLowerCase().includes(s)) : targets;
    return list.slice(0, 8);
  }, [q, targets]);

  const go = (t: JumpTarget) => {
    setQ("");
    setOpen(false);
    input.current?.blur();
    onNavigate?.();
    router.push(t.href);
  };

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
      <input
        ref={input}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          }
          if (e.key === "Enter" && results[active]) go(results[active]);
          if (e.key === "Escape") input.current?.blur();
        }}
        placeholder="Jump to"
        aria-label="Jump to a company or page"
        className="h-9 w-full rounded-lg border border-ink-200 bg-ink-50 pl-8 pr-8 text-[13px] text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-100"
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-ink-200 bg-white px-1.5 text-[11px] text-ink-400">
        /
      </kbd>
      {open && results.length > 0 && (
        <ul className="absolute left-0 right-0 z-40 mt-1.5 max-h-80 overflow-auto rounded-xl border border-ink-200 bg-white p-1 shadow-pop" role="listbox">
          {results.map((t, i) => (
            <li key={t.href} role="option" aria-selected={i === active}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  go(t);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn("flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left", i === active && "bg-ink-100")}
              >
                <span className="truncate text-[13px] font-medium text-ink-900">{t.label}</span>
                <span className="truncate text-[11.5px] text-ink-500">{t.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Sidebar ------------------------------------------------------------------

function Sidebar({
  items,
  catalog,
  datasets,
  signedIn,
  onNavigate,
}: {
  items: NavItem[];
  catalog: CatalogGroup[];
  datasets: SidebarDataset[];
  signedIn: boolean;
  onNavigate?: () => void;
}) {
  const path = usePathname();
  const home = "/catalogue";
  const ots = items.filter((i) => i.section === "ots");
  const catalogueHome = ots.find((i) => i.href === "/catalogue");
  const otsRest = ots.filter((i) => i !== catalogueHome);
  const explore = items.filter((i) => !i.adminOnly && !i.section);
  const admin = items.filter((i) => i.adminOnly);

  const targets = useMemo<JumpTarget[]>(
    () => [
      ...catalog.flatMap((g) => g.companies.map((c) => ({ href: `/companies/${c.id}`, label: c.company, hint: `${g.domain} · ${c.id}` }))),
      ...datasets.map((d) => ({ href: datasetHref(d.slug), label: d.title, hint: `Dataset · ${d.category}` })),
      ...items.filter((i) => !i.external).map((i) => ({ href: i.href, label: i.label, hint: "Page" })),
    ],
    [catalog, datasets, items],
  );

  const navLink = (i: NavItem) => {
    const Icon = ICONS[i.icon as keyof typeof ICONS];
    if (i.external)
      return (
        <div key={i.href} className="flex items-center gap-1 rounded-lg pr-1 hover:bg-ink-100/70">
          <a
            href={i.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            className="group flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-[13.5px] text-ink-600 transition-colors hover:text-ink-950"
          >
            <Icon className="h-4 w-4 shrink-0 text-ink-400 group-hover:text-ink-600" />
            <span className="truncate">{i.label}</span>
            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-400" aria-label="Opens in a new tab" />
          </a>
          {i.href === CODING_MARKETPLACE.url && <CodingInfo />}
        </div>
      );
    const active = path === i.href || (!i.exact && path.startsWith(`${i.href}/`));
    return (
      <Link
        key={i.href}
        href={i.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
          active ? "bg-ink-100 font-semibold text-ink-950" : "text-ink-600 hover:bg-ink-100/70 hover:text-ink-950",
        )}
      >
        {active && <span className="absolute inset-y-1.5 -left-3 w-[3px] rounded-r bg-brand-500" />}
        <Icon className={cn("h-4 w-4 shrink-0", active ? "text-brand-600" : "text-ink-400 group-hover:text-ink-600")} />
        <span className="truncate">{i.label}</span>
        {!signedIn && i.signInPrompt && <Lock className="ml-auto h-3.5 w-3.5 shrink-0 text-ink-400" aria-label="Sign-in required" />}
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col border-r border-ink-200 bg-white">
      <div className="px-5 pb-4 pt-5">
        <Link href={home} onClick={onNavigate} aria-label="Ethara.AI home" className="inline-block">
          <Image src="/brand/ethara-logo-dark.png" alt="Ethara.AI" width={1200} height={384} className="h-8 w-auto dark:hidden" priority />
          <Image src="/brand/ethara-logo-light.png" alt="Ethara.AI" width={883} height={282} className="hidden h-8 w-auto dark:block" priority />
        </Link>
      </div>
      <div className="px-3 pb-3">
        <JumpTo targets={targets} onNavigate={onNavigate} />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
        {ots.length > 0 && (
          <div className="space-y-0.5">
            {catalogueHome && navLink(catalogueHome)}
            {datasets.map((d) => {
              const href = datasetHref(d.slug);
              const active = path === href || path.startsWith(`${href}/`);
              return (
                <Link
                  key={d.slug}
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  title={d.draft ? `${d.title} (draft, staff only)` : d.title}
                  className={cn(
                    "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
                    active ? "bg-ink-100 font-semibold text-ink-950" : "text-ink-600 hover:bg-ink-100/70 hover:text-ink-950",
                  )}
                >
                  {active && <span className="absolute inset-y-1.5 -left-3 w-[3px] rounded-r bg-brand-500" />}
                  <CategoryIcon
                    category={d.category}
                    className={cn("h-4 w-4 shrink-0", active ? "text-brand-600" : "text-ink-400 group-hover:text-ink-600")}
                  />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  {!d.draft && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-label="Live" />}
                  <span className="tnum flex h-5 min-w-5 items-center justify-center rounded-full border border-ink-200 px-1.5 text-[11px] font-medium text-ink-500">
                    {d.sampleCount}
                  </span>
                </Link>
              );
            })}
            {otsRest.length > 0 && <div className={cn(datasets.length > 0 && "pt-2")}>{otsRest.map(navLink)}</div>}
          </div>
        )}

        {explore.length > 0 && (
          <div className="mt-4 border-t border-ink-100 pt-3">
            <div className="px-2.5 pb-1 text-[11.5px] font-medium text-ink-400">Activity</div>
            <div className="space-y-0.5">{explore.map(navLink)}</div>
          </div>
        )}
        {admin.length > 0 && (
          <div className="mt-3">
            <div className="flex items-center gap-1.5 px-2.5 pb-1 text-[11.5px] font-medium text-ink-400">
              <Lock className="h-3 w-3" /> Admin
            </div>
            <div className="space-y-0.5">{admin.map(navLink)}</div>
          </div>
        )}
      </nav>

      <div className="border-t border-ink-100 px-5 py-3 text-[11.5px] text-ink-500">
        <a href="https://ethara.ai" target="_blank" rel="noreferrer" className="flex items-center gap-1 font-medium text-brand-700 hover:underline">
          ethara.ai <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}

/** Sign-in link that returns to the page currently open. */
function SignInButton() {
  const path = usePathname();
  const search = useSearchParams().toString();
  return (
    <a
      href={signInHref(path + (search ? `?${search}` : ""))}
      className="inline-flex h-9 items-center gap-2 rounded-lg bg-ink-950 px-3.5 text-[13px] font-medium text-white shadow-card hover:bg-ink-800"
    >
      <LogIn className="h-4 w-4" /> Sign in with Google
    </a>
  );
}

export function AppShell({
  items,
  catalog,
  datasets,
  user,
  children,
}: {
  items: NavItem[];
  catalog: CatalogGroup[];
  datasets: SidebarDataset[];
  user: ShellUser | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[264px] lg:block">
        <Sidebar items={items} catalog={catalog} datasets={datasets} signedIn={Boolean(user)} />
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 shadow-pop">
            <Sidebar items={items} catalog={catalog} datasets={datasets} signedIn={Boolean(user)} onNavigate={() => setOpen(false)} />
          </aside>
          <button
            className="absolute left-[296px] top-4 rounded-md bg-white p-1.5 text-ink-700 shadow-pop"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      <div className="lg:pl-[264px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-ink-200/70 bg-white/85 px-4 backdrop-blur md:px-6">
          <button className="rounded-md p-1.5 text-ink-700 hover:bg-ink-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <Image src="/brand/ethara-mark.png" alt="" width={28} height={28} className="h-7 w-7 lg:hidden" />
          <div className="flex-1" />
          <ThemeToggle />
          {!user ? (
            <Suspense>
              <SignInButton />
            </Suspense>
          ) : (
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-[13px] font-medium leading-tight text-ink-900">{user.name ?? user.email}</div>
                <div className="text-[12px] leading-tight text-ink-500">
                  {user.email} · <span className="text-brand-700">{user.roleLabel}</span>
                </div>
              </div>
              {user.pictureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.pictureUrl} alt="" className="h-8 w-8 rounded-full ring-2 ring-ink-100" referrerPolicy="no-referrer" />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-ink-950 text-[12px] font-semibold uppercase text-white">
                  {user.email.slice(0, 2)}
                </div>
              )}
              <form action="/api/auth/logout" method="post">
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-ink-600 hover:bg-ink-100 hover:text-ink-900"
                  title="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                  <span className="hidden md:inline">Sign out</span>
                </button>
              </form>
            </div>
          )}
        </header>
        <main className="mx-auto max-w-[1600px] px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
