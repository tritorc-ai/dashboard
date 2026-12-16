"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, CalendarPlus, CalendarX, CheckCircle2, FileText, Mail, PartyPopper, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui";
import { useData } from "@/components/data-provider";
import { usePostDrawer } from "@/components/post-drawer";
import { cn } from "@/lib/cn";

/** A clock for "x min ago" labels, ticking every half minute. */
function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

function ago(at: number, now: number) {
  const m = Math.max(0, Math.round((now - at) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** "Updated 3 min ago" with a refresh button, in the header of every page. */
export function UpdatedButton() {
  const { ds, reload, syncing } = useData();
  const now = useNow();
  if (!ds) return null;
  const at = Date.parse(ds.updatedAt);
  const old = now - at > 6 * 3600_000;
  const label = syncing ? "Refreshing…" : `Updated ${ago(at, now)}`;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void reload(true)}
      disabled={syncing}
      title={`Data from ${new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. Click to refresh the live data now.`}
      aria-label={`${label}. Refresh the live data now`}
      className={cn("shrink-0 font-medium", old ? "text-warn" : "text-muted")}
    >
      <RefreshCw className={cn("size-4", syncing && "animate-spin")} />
      <span className="hidden md:inline">{label}</span>
    </Button>
  );
}

interface ActivityEvent {
  id: string;
  at: string;
  kind: string;
  text: string;
  href?: string;
}
interface Item extends ActivityEvent {
  postId?: string;
}
const SEEN_KEY = "tritorc_activity_seen";
const ICON: Record<string, typeof Bell> = {
  published: CheckCircle2,
  missed: CalendarX,
  festival: PartyPopper,
  report: Mail,
  digest: Mail,
  reminder: Mail,
  alert: AlertTriangle,
  plan: CalendarPlus,
  post: FileText,
};

/** The bell: what the dashboard did by itself (posts marked Published, festival ideas, emails sent) and the newest posts. */
export function ActivityBell() {
  const { ds } = useData();
  const drawer = usePostDrawer();
  const now = useNow(60_000);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  // null until read from this browser (no badge flashes before that)
  const [seen, setSeen] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    fetch("/api/feed", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .then((j) => {
        setEvents(Array.isArray(j.events) ? j.events : []);
        try {
          setSeen(localStorage.getItem(SEEN_KEY) ?? "");
        } catch {
          /* storage unavailable */
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(() => document.visibilityState === "visible" && load(), 5 * 60_000);
    return () => clearInterval(id);
  }, [load]);

  // close on a click elsewhere or Escape
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const items = useMemo<Item[]>(() => {
    const posts: Item[] = (ds?.posts ?? [])
      .filter((p) => !p.paid && now - Date.parse(p.publishedAt) < 3 * 86_400_000 && Date.parse(p.publishedAt) <= now)
      .map((p) => ({ id: `post-${p.id}`, at: p.publishedAt, kind: "post", text: `New ${p.platform} post: ${p.caption.replace(/\s+/g, " ").trim().slice(0, 90) || "(no caption)"}`, postId: p.id }));
    return [...events, ...posts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);
  }, [events, ds, now]);
  const unread = seen === null ? 0 : items.filter((i) => !seen || i.at > seen).length;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && items[0]) {
      setSeen(items[0].at);
      try {
        localStorage.setItem(SEEN_KEY, items[0].at);
      } catch {
        /* storage unavailable */
      }
    }
  };

  return (
    <div className="relative shrink-0" ref={box}>
      <Button variant="outline" size="sm" onClick={toggle} aria-expanded={open} aria-label={unread ? `Activity, ${unread} new` : "Activity"} title="Activity">
        <Bell className="size-4" />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold leading-none text-white">{unread > 9 ? "9+" : unread}</span>}
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-[23rem] max-w-[90vw] rounded-xl border border-line bg-surface p-2 text-sm shadow-lg">
          <div className="px-2 pb-1.5 pt-1">
            <div className="font-bold">Activity</div>
            <div className="text-xs text-muted">What the dashboard did by itself, and the newest posts</div>
          </div>
          {items.length === 0 ? (
            <p className="px-2 py-4 text-muted">Nothing yet. Posts marked Published, festival ideas and emails sent show up here.</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {items.map((i) => {
                const Icon = ICON[i.kind] ?? Bell;
                const body = (
                  <>
                    <Icon className={cn("mt-0.5 size-4 shrink-0", i.kind === "missed" || i.kind === "alert" ? "text-warn" : i.kind === "published" ? "text-good" : "text-brand")} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2">{i.text}</span>
                      <span className="text-xs text-muted">{ago(Date.parse(i.at), now)}</span>
                    </span>
                  </>
                );
                const row = cn("flex w-full gap-2.5 rounded-lg px-2 py-2 text-left", (i.href || i.postId) && "hover:bg-surface-2");
                return (
                  <li key={i.id}>
                    {i.postId ? (
                      <button
                        type="button"
                        className={row}
                        onClick={() => {
                          setOpen(false);
                          drawer.open(i.postId!);
                        }}
                      >
                        {body}
                      </button>
                    ) : i.href ? (
                      <Link href={i.href} className={row} onClick={() => setOpen(false)}>
                        {body}
                      </Link>
                    ) : (
                      <div className={row}>{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
