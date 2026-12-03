"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Plus, Trash2 } from "lucide-react";
import { Button, PageHeader, PlatformDot } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { usePostDrawer } from "@/components/post-drawer";
import { useData } from "@/components/data-provider";
import { useDashboard } from "@/lib/use-dashboard";
import { downloadCsv, toCsv } from "@/lib/csv";
import { fmtNum, ymd } from "@/lib/metrics";
import { PLATFORMS, type Platform } from "@/lib/types";
import { cn } from "@/lib/cn";

const ALL = "All";
const HEAD = ["Date", "Day", "Status", "Platform", "Account", "Title / caption", "Format", "Engagements", "Link"];
const WIDTH = ["w-36", "w-16", "w-28", "w-36", "w-48", "w-96", "w-28", "w-28", "w-20"];
const cell =
  "block w-full min-w-0 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:bg-brand-soft focus:ring-2 focus:ring-inset focus:ring-brand";
const ro = "block px-2 py-1.5 text-[13px]";
const letter = (i: number) => String.fromCharCode(65 + i);
const dmy = (k: string) => k.split("-").reverse().join("-");
const weekday = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });

interface Row {
  key: string;
  date: string;
  status: "Published" | "Planned" | "No post";
  platform: Platform | "";
  account: string;
  title: string;
  format: string;
  engagements: number | null;
  url: string;
  postId?: string;
  plannedId?: string;
}

export default function CalendarPage() {
  const { ds, d } = useDashboard();
  const { planned, addPlanned, removePlanned, updatePlanned } = useData();
  const drawer = usePostDrawer();

  const today = useMemo(() => d?.today ?? new Date(), [d?.today]);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
  const [sheet, setSheet] = useState(ALL);
  const [empty, setEmpty] = useState(false);

  const month = ymd(cursor).slice(0, 7);
  const accounts = useMemo(() => Object.fromEntries((ds?.accounts ?? []).map((a) => [a.id, a.name])), [ds]);

  const rows = useMemo<Row[]>(() => {
    if (!d) return [];
    const out: Row[] = [];
    for (const p of d.matching) {
      const date = p.publishedAt.slice(0, 10);
      if (!date.startsWith(month)) continue;
      out.push({
        key: p.id,
        date,
        status: "Published",
        platform: p.platform,
        account: accounts[p.accountId] ?? "",
        title: p.caption.replace(/\s+/g, " ").trim(),
        format: p.format,
        engagements: (p.likes || 0) + (p.comments || 0) + (p.shares || 0) + (p.saves || 0),
        url: p.url && p.url !== "#" ? p.url : "",
        postId: p.id,
      });
    }
    for (const p of planned) {
      if (!p.date.startsWith(month) && p.date) continue;
      out.push({ key: p.id, date: p.date, status: "Planned", platform: p.platform, account: "", title: p.title, format: "", engagements: null, url: "", plannedId: p.id });
    }
    if (empty) {
      const have = new Set(out.map((r) => r.date));
      const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
      for (let day = 1; day <= last; day++) {
        const date = `${month}-${String(day).padStart(2, "0")}`;
        if (!have.has(date) && date <= ymd(today)) out.push({ key: `e-${date}`, date, status: "No post", platform: "", account: "", title: "", format: "", engagements: null, url: "" });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.status.localeCompare(b.status));
  }, [d, planned, month, empty, cursor, today, accounts]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    rows.filter((r) => r.status !== "No post").forEach((r) => m.set(r.platform, (m.get(r.platform) ?? 0) + 1));
    return m;
  }, [rows]);
  const shown = rows.filter((r) => sheet === ALL || r.platform === sheet || (r.status === "No post" && sheet === ALL));

  if (!ds || !d) return <PageLoading />;
  const label = cursor.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  const shift = (n: number) => setCursor(new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + n, 1)));
  const published = rows.filter((r) => r.status === "Published").length;

  const add = () => {
    const inThisMonth = ymd(today).startsWith(month);
    addPlanned({ date: inThisMonth ? ymd(today) : `${month}-01`, platform: sheet !== ALL ? (sheet as Platform) : "LinkedIn", title: "" });
  };

  const exportCsv = () =>
    downloadCsv(
      `tritorc-planning-calendar-${month}.csv`,
      toCsv(
        HEAD,
        shown.map((r) => [r.date, weekday(r.date), r.status, r.platform, r.account, r.title, r.format, r.engagements ?? "", r.url]),
      ),
    );

  return (
    <>
      <PageHeader
        title="Planning calendar"
        description="One row per post for the month: published posts for the selected accounts (from the live data) and the posts you plan. Edit the Planned rows; Published rows follow the data."
        actions={
          <>
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={() => shift(-1)} aria-label="Previous month">
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-32 text-center text-[13px] font-bold">{label}</span>
              <Button size="sm" onClick={() => shift(1)} aria-label="Next month">
                <ChevronRight className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCursor(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)))}>
                Today
              </Button>
            </div>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3.5 text-[13px] font-medium hover:border-brand">
              <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} /> Show days with no post
            </label>
            <Button size="sm" onClick={exportCsv} disabled={!shown.length}>
              <Download className="size-4" /> CSV
            </Button>
            <Button size="sm" variant="primary" onClick={add}>
              <Plus className="size-4" /> Plan a post
            </Button>
          </>
        }
      />

      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
        <div className="max-h-[68vh] overflow-auto">
          <table className="w-max min-w-full border-collapse text-left">
            <thead className="sticky top-0 z-10">
              <tr className="bg-surface-2 text-center text-[11px] font-semibold text-muted">
                <th className="sticky left-0 z-20 w-12 border border-line bg-surface-2" />
                {HEAD.map((h, i) => (
                  <th key={h} className="border border-line px-2 py-0.5">
                    {letter(i)}
                  </th>
                ))}
                <th className="w-10 border border-line" />
              </tr>
              <tr className="bg-surface-2 text-[12px] font-bold">
                <th className="sticky left-0 z-20 border border-line bg-surface-2" />
                {HEAD.map((h, i) => (
                  <th key={h} className={cn("border border-line px-2 py-1.5", WIDTH[i])}>
                    {h}
                  </th>
                ))}
                <th className="border border-line" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r, idx) => {
                const isPlanned = r.status === "Planned";
                return (
                  <tr key={r.key} className={cn("group", isPlanned ? "bg-surface hover:bg-brand-soft/50" : r.status === "No post" ? "bg-surface-2/40 text-muted" : "bg-surface-2/60")}>
                    <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-center text-[11px] font-semibold text-muted">{idx + 1}</td>
                    <td className="border border-line p-0">
                      {isPlanned ? (
                        <input type="date" aria-label="Date" className={cell} value={r.date} onChange={(e) => updatePlanned(r.plannedId!, { date: e.target.value })} />
                      ) : (
                        <span className={ro}>{dmy(r.date)}</span>
                      )}
                    </td>
                    <td className="border border-line p-0"><span className={ro}>{r.date ? weekday(r.date) : ""}</span></td>
                    <td className="border border-line p-0">
                      <span className={ro}>
                        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold uppercase", isPlanned ? "bg-brand-soft text-brand" : r.status === "Published" ? "bg-good/15 text-good" : "bg-surface-2 text-muted")}>{r.status}</span>
                      </span>
                    </td>
                    <td className="border border-line p-0">
                      {isPlanned ? (
                        <select aria-label="Platform" className={cell} value={r.platform} onChange={(e) => updatePlanned(r.plannedId!, { platform: e.target.value as Platform })}>
                          {PLATFORMS.map((p) => (
                            <option key={p}>{p}</option>
                          ))}
                        </select>
                      ) : (
                        <span className={cn(ro, "flex items-center gap-1.5")}>
                          {r.platform && <PlatformDot platform={r.platform} />}
                          {r.platform}
                        </span>
                      )}
                    </td>
                    <td className="border border-line p-0"><span className={cn(ro, "max-w-48 truncate")}>{r.account}</span></td>
                    <td className="border border-line p-0">
                      {isPlanned ? (
                        <input aria-label="Title" placeholder="Idea or title" className={cell} value={r.title} onChange={(e) => updatePlanned(r.plannedId!, { title: e.target.value })} />
                      ) : r.postId ? (
                        <button type="button" onClick={() => drawer.open(r.postId!)} className={cn(ro, "max-w-[24rem] truncate text-left hover:text-brand hover:underline")} title={r.title}>
                          {r.title || "(no caption)"}
                        </button>
                      ) : (
                        <span className={ro}>No post this day</span>
                      )}
                    </td>
                    <td className="border border-line p-0"><span className={ro}>{r.format}</span></td>
                    <td className="border border-line p-0 text-right"><span className={cn(ro, "tabular")}>{r.engagements == null ? "" : fmtNum(r.engagements)}</span></td>
                    <td className="border border-line p-0">
                      <span className={ro}>
                        {r.url && (
                          <a href={r.url} target="_blank" rel="noreferrer" className="text-brand hover:underline">
                            Open
                          </a>
                        )}
                      </span>
                    </td>
                    <td className="border border-line p-0 text-center">
                      {isPlanned && (
                        <button type="button" aria-label="Delete planned row" onClick={() => removePlanned(r.plannedId!)} className="p-1.5 text-muted opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100">
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={HEAD.length + 2} className="p-8 text-center text-sm text-muted">
                    No posts in {label} for the selected filters.
                  </td>
                </tr>
              )}
              <tr>
                <td className="sticky left-0 border border-line bg-surface-2" />
                <td colSpan={HEAD.length + 1} className="border border-line p-0">
                  <button type="button" onClick={add} className="w-full px-3 py-2 text-left text-[13px] text-muted hover:bg-surface-2 hover:text-ink">
                    + Plan a post{sheet !== ALL ? ` on ${sheet}` : ""}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* sheet tabs, like the bottom of a spreadsheet */}
        <div role="tablist" aria-label="Platforms" className="flex overflow-x-auto border-t border-line bg-surface-2">
          {[ALL, ...PLATFORMS].map((name) => {
            const on = sheet === name;
            const n = name === ALL ? rows.filter((r) => r.status !== "No post").length : (counts.get(name) ?? 0);
            return (
              <button
                key={name}
                role="tab"
                aria-selected={on}
                onClick={() => setSheet(name)}
                className={cn(
                  "shrink-0 border-r border-line px-4 py-2 text-[13px]",
                  on ? "bg-surface font-bold text-brand shadow-[inset_0_-3px_0_var(--brand)]" : "text-muted hover:bg-surface hover:text-ink",
                )}
              >
                {name}
                {n > 0 && <span className="ml-1.5 text-[11px] text-muted">{n}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <p className="mt-3 text-xs text-muted">
        {published} published post{published === 1 ? "" : "s"} in {label} for the selected accounts and filters. Planned rows are saved in this browser until the shared database is connected.
      </p>
    </>
  );
}
