"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserChip } from "@/components/user-chip";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  BarChart3,
  CalendarDays,
  FileText,
  Filter,
  Globe,
  Layers,
  LayoutDashboard,
  Lightbulb,
  Link2,
  Mail,
  Megaphone,
  Menu,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { Button, Select } from "@/components/ui";
import { PostDrawerProvider } from "@/components/post-drawer";
import { ActivityBell, UpdatedButton } from "@/components/header-live";
import { AskButton, AskProvider } from "@/components/ask-claude";
import { useData } from "@/components/data-provider";
import { sourceStatuses } from "@/lib/freshness";
import { useDashboard } from "@/lib/use-dashboard";
import { DEFAULT_FILTERS, filtersToParams } from "@/lib/filters";
import { PLATFORMS } from "@/lib/types";

const NAV = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/platforms", label: "Platforms", icon: Layers },
  { href: "/audience", label: "Audience", icon: Users },
  { href: "/posts", label: "Posts", icon: FileText },
  { href: "/insights", label: "Content insights", icon: Lightbulb },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/funnels", label: "Funnels", icon: Filter },
  { href: "/utm", label: "UTM links", icon: Link2 },
  { href: "/website", label: "Website (GA4)", icon: Globe },
  { href: "/calendar", label: "Planning calendar", icon: CalendarDays },
  { href: "/activity", label: "Activity calendar", icon: CalendarDays },
  { href: "/content", label: "Content calendar", icon: CalendarDays },
  { href: "/festivals", label: "Festival calendar", icon: CalendarDays },
  { href: "/brevo", label: "Brevo (email)", icon: Mail },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/settings", label: "Settings & imports", icon: Settings },
];

const subscribeTheme = (cb: () => void) => {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
};

function useTheme() {
  // the <html> class is the source of truth (set before paint by the script in layout.tsx)
  const dark = useSyncExternalStore(
    subscribeTheme,
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("tritorc_theme", next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  };
  return { dark, toggle };
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  // carry the current filters between pages so a shared view stays consistent
  const { filters } = useDashboard();
  const q = filtersToParams(filters).toString();

  return (
    <nav aria-label="Main" className="flex flex-col">
      <div className="px-5 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">Dashboards</div>
      {NAV.map(({ href, label }, i) => {
        const active = path === href;
        return (
          <Link
            key={href}
            href={q ? `${href}?${q}` : href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "mx-3 my-0.5 flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] transition-colors",
              active ? "bg-brand-soft font-semibold text-brand" : "text-ink hover:bg-surface-2",
            )}
          >
            <i className={cn("min-w-5 font-mono text-[11px] not-italic", active ? "text-brand" : "text-muted")}>{String(i + 1).padStart(2, "0")}</i>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <div className="mb-2 border-b border-line px-5 pb-4 pt-5">
      <Image src="/brand/tritorc-logo.png" alt="TRITORC" width={120} height={16} priority />
      <p className="mt-2 text-xs text-muted">Social media &amp; website analytics</p>
      <nav className="site-switch" aria-label="Switch dashboard">
        <a href="https://social.tritorc.com" aria-current="page">Social</a>
        <a href="https://seodashboard.tritorc.com">SEO</a>
      </nav>
    </div>
  );
}

/** Where the numbers come from, when they were last refreshed (amber when that was over 6 hours ago) and a button to refresh now. */
function DataStatus() {
  const { ds, reload, syncing } = useData();
  const [opened] = useState(() => Date.now());
  const sources = useMemo(() => (ds ? sourceStatuses(ds, opened) : []), [ds, opened]);
  if (!ds) return null;
  const at = new Date(ds.updatedAt);
  const old = opened - at.getTime() > 6 * 3600_000;
  const when = at.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const source = ds.source === "sample" ? "Sample data" : ds.source === "live" ? "Live data · APIs" : "Real data · exports";
  return (
    <div className="space-y-1.5">
      <span className={cn("inline-block rounded-md px-2 py-1 font-medium", ds.source === "sample" ? "bg-warn/15 text-warn" : "bg-good/15 text-good")}>{source}</span>
      <div className={cn("flex items-center gap-1.5", old && "font-medium text-warn")}>
        <span>Updated {when}</span>
        <button
          type="button"
          onClick={() => void reload(true)}
          disabled={syncing}
          aria-label="Refresh the live data now"
          title="Refresh the live data now"
          className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-brand disabled:opacity-60"
        >
          <RefreshCw className={cn("size-3.5", syncing && "animate-spin")} />
        </button>
      </div>
      {sources.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer select-none text-muted hover:text-ink">
            Sources
            {sources.some((s) => s.level !== "ok") && <span className="ml-1.5 inline-block size-1.5 rounded-full bg-warn align-middle" aria-label="Some sources need attention" />}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {sources.map((s) => (
              <li key={s.key} className="flex justify-between gap-2" title={s.detail}>
                <span>{s.label}</span>
                <span className={cn("tabular", s.level === "bad" ? "font-medium text-bad" : s.level === "warn" ? "font-medium text-warn" : "text-muted")}>{s.text}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function FilterBar() {
  const { ds, filters, setFilters, resetFilters } = useDashboard();
  const accounts = ds?.accounts.filter((a) => filters.platform === "all" || a.platform === filters.platform) ?? [];
  const dirty = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);

  return (
    // one scrolling row on a phone (five stacked filters would cover half the screen), wrapping from tablet width up
    <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 py-1 sm:flex-wrap sm:overflow-visible" role="search" aria-label="Dashboard filters">
      <Select aria-label="Platform" value={filters.platform} onChange={(e) => setFilters({ platform: e.target.value as typeof filters.platform })}>
        <option value="all">All platforms</option>
        {PLATFORMS.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </Select>
      <Select aria-label="Account" value={filters.account} onChange={(e) => setFilters({ account: e.target.value })}>
        <option value="all">All accounts</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name} · {a.platform}
          </option>
        ))}
      </Select>
      <Select aria-label="Campaign" value={filters.campaign} onChange={(e) => setFilters({ campaign: e.target.value })}>
        <option value="all">All campaigns</option>
        <option value="none">No campaign</option>
        {ds?.campaigns.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      <Select aria-label="Paid or organic" value={filters.paid} onChange={(e) => setFilters({ paid: e.target.value as typeof filters.paid })}>
        <option value="organic">Organic only</option>
        <option value="paid">Paid only</option>
        <option value="all">Organic + paid</option>
      </Select>
      {dirty && (
        <Button variant="ghost" size="sm" onClick={resetFilters} title="Reset filters">
          <RotateCcw className="size-3.5" /> Reset
        </Button>
      )}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const { dark, toggle } = useTheme();
  const path = usePathname();
  const hideFilters = path === "/settings";

  return (
    <PostDrawerProvider>
      <AskProvider>
      <a
        href="#main"
        className="no-print fixed left-3 top-3 z-50 -translate-y-20 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white focus:translate-y-0"
      >
        Skip to content
      </a>
      <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
        {/* desktop sidebar */}
        <aside className="no-print sticky top-0 hidden h-screen flex-col overflow-y-auto border-r border-line bg-surface lg:flex">
          <Brand />
          <Nav />
          <div className="mx-3 mb-2 mt-4">
            <UserChip />
          </div>
          <div className="mt-auto p-4 text-xs text-muted">
            <DataStatus />
          </div>
        </aside>

        {/* mobile menu */}
        {menu && (
          <div className="no-print fixed inset-0 z-40 lg:hidden">
            <button aria-label="Close menu" className="absolute inset-0 bg-black/40" onClick={() => setMenu(false)} />
            <div className="relative h-full w-64 bg-surface shadow-xl">
              <button aria-label="Close menu" className="absolute right-3 top-3 p-1 text-muted" onClick={() => setMenu(false)}>
                <X className="size-5" />
              </button>
              <Brand />
              <Nav onNavigate={() => setMenu(false)} />
              <div className="mx-3 mb-4 mt-4">
                <UserChip />
              </div>
              <div className="px-5 pb-4 text-xs text-muted">
                <DataStatus />
              </div>
            </div>
          </div>
        )}

        <div className="min-w-0">
          <header className="no-print sticky top-0 z-30 bg-bg/95 backdrop-blur">
            <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
              <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setMenu(true)} aria-label="Open menu">
                <Menu className="size-4" />
              </Button>
              <div className="min-w-0 flex-1">{!hideFilters && <FilterBar />}</div>
              <UpdatedButton />
              <AskButton />
              <ActivityBell />
              <Button variant="outline" size="sm" onClick={toggle} aria-label="Toggle dark mode" title="Toggle theme">
                {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}<span className="hidden sm:inline">Theme</span>
              </Button>
            </div>
          </header>
          <main id="main" tabIndex={-1} className="print-page mx-auto w-full max-w-[1400px] px-4 py-6 outline-none sm:px-6">
            {children}
          </main>
        </div>
      </div>
      </AskProvider>
    </PostDrawerProvider>
  );
}
