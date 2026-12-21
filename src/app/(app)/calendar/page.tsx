"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { usePostDrawer } from "@/components/post-drawer";
import { useData } from "@/components/data-provider";
import { FestivalStrip } from "@/components/festival-strip";
import { RemindersCard } from "@/components/reminders-card";
import { ImportCsv, Sheet, SheetTabs, MonthGrid, MonthNav, ViewToggle, frame, monthKey, platformTone, statusTone, useCal, useMe, useView, weekdayLong, type Column, type MonthItem, type SheetRow } from "@/components/cal-ui";
import { useDashboard } from "@/lib/use-dashboard";
import { downloadCsv, toCsv } from "@/lib/csv";
import { engagements, fmtNum, sum, ymd } from "@/lib/metrics";
import { dataThrough, matchPlans, type PlanMatch } from "@/lib/plan-match";
import { BASE_MEDIA, META, PLAN_FORMATS, PLAN_STATUS } from "@/lib/cal";
import { cn } from "@/lib/cn";

const ALL = "All";
const META_TAB = "Meta";
const arr = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
const inTab = (platforms: string[], tab: string) => tab === ALL || (tab === META_TAB ? platforms.some((p) => META.includes(p)) : platforms.includes(tab));

export default function PlanningCalendarPage() {
  const { ds, d } = useDashboard();
  const { planned, removePlanned, hidePost } = useData();
  const drawer = usePostDrawer();
  const plan = useCal("plan");
  const media = useCal("media");
  const { isAdmin, canEdit } = useMe();
  const [view, setView] = useView();

  const today = useMemo(() => d?.today ?? new Date(), [d?.today]);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
  const [tab, setTab] = useState(ALL);
  const [empty, setEmpty] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newMedium, setNewMedium] = useState("");
  const month = monthKey(cursor);
  const todayKey = ymd(today);

  const custom = useMemo(() => (media.rows ?? []).map((r) => ({ id: r.id, name: String(r.name) })), [media.rows]);
  const platformOptions = useMemo(() => [...BASE_MEDIA, ...custom.map((c) => c.name)], [custom]);
  const tabs = useMemo(() => [ALL, "LinkedIn", META_TAB, "YouTube", "WhatsApp channel", ...custom.map((c) => c.name)], [custom]);

  // plans that were kept in this browser before the calendar was shared: move them over once
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current || plan.rows === null || plan.rows.length || !planned.length) return;
    moved.current = true;
    void (async () => {
      for (const p of planned) {
        await plan.add({ date: p.date, topic: p.title, platforms: [p.platform], status: "Planned" });
        removePlanned(p.id);
      }
    })();
  }, [plan, planned, removePlanned]);

  // planned rows linked to the post that went out (same platform, within a day): the row shows its numbers instead of a second "Live" row
  const matches = useMemo(() => (ds && plan.rows ? matchPlans(plan.rows, ds.posts, dataThrough(ds, todayKey), todayKey) : new Map<string, PlanMatch>()), [ds, plan.rows, todayKey]);
  const linked = useMemo(() => new Set([...matches.values()].flatMap((m) => m.posts.map((p) => p.id))), [matches]);

  const rows = useMemo<SheetRow[]>(() => {
    if (!d) return [];
    const out: (SheetRow & { date: string })[] = [];
    for (const p of d.matching) {
      if (linked.has(p.id)) continue;
      const date = p.publishedAt.slice(0, 10);
      if (!date.startsWith(month)) continue;
      const platforms = [p.platform];
      if (!inTab(platforms, tab)) continue;
      out.push({
        id: `post-${p.id}`,
        date,
        readOnly: true,
        badge: "Live",
        onOpen: () => drawer.open(p.id),
        openKey: "topic",
        values: {
          date,
          topic: p.caption.replace(/\s+/g, " ").trim(),
          format: p.format,
          platforms,
          status: "Published",
          engagements: String(fmtNum((p.likes || 0) + (p.comments || 0) + (p.shares || 0) + (p.saves || 0))),
          docLink: "",
          refLink: p.url && p.url !== "#" ? p.url : "",
        },
      });
    }
    for (const r of plan.rows ?? []) {
      const date = String(r.date ?? "");
      if (date && !date.startsWith(month)) continue;
      const platforms = arr(r.platforms);
      if (!inTab(platforms, tab)) continue;
      const m = matches.get(r.id);
      const posted = m?.posts ?? [];
      out.push({
        id: r.id,
        date,
        // planned but nothing went out on that platform within a day: the status shows red
        tone: m?.missed ? "red" : undefined,
        onOpen: posted.length ? () => drawer.open(posted[0].id) : undefined,
        openKey: posted.length ? "topic" : undefined,
        values: {
          date,
          topic: String(r.topic ?? ""),
          format: String(r.format ?? ""),
          platforms,
          status: String(r.status ?? ""),
          engagements: posted.length ? String(fmtNum(sum(posted, engagements))) : m?.missed ? "No post found" : "",
          docLink: String(r.docLink ?? ""),
          refLink: String(r.refLink ?? ""),
        },
      });
    }
    if (empty && tab === ALL) {
      const have = new Set(out.map((r) => r.date));
      const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
      for (let day = 1; day <= last; day++) {
        const date = `${month}-${String(day).padStart(2, "0")}`;
        if (!have.has(date) && date <= todayKey) out.push({ id: `e-${date}`, date, readOnly: true, values: { date, topic: "No post this day", format: "", platforms: [], status: "No post", engagements: "", docLink: "", refLink: "" } });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || (a.readOnly ? 1 : 0) - (b.readOnly ? 1 : 0));
  }, [d, plan.rows, month, tab, empty, cursor, todayKey, drawer, matches, linked]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    const all: string[][] = [];
    for (const p of d?.matching ?? []) if (p.publishedAt.startsWith(month) && !linked.has(p.id)) all.push([p.platform]);
    for (const r of plan.rows ?? []) if (!r.date || String(r.date).startsWith(month)) all.push(arr(r.platforms));
    for (const t of tabs) m.set(t, all.filter((p) => inTab(p, t)).length);
    return m;
  }, [d, plan.rows, month, tabs, linked]);

  if (!ds || !d) return <PageLoading />;

  const cols: Column[] = [
    { key: "date", label: "Date", width: "w-40", type: "date" },
    { key: "day", label: "Day", width: "w-32", type: "day" },
    { key: "topic", label: "Topic", width: "w-96", type: "long", placeholder: "Idea or title" },
    { key: "format", label: "Format", width: "w-44", type: "select", options: PLAN_FORMATS },
    { key: "platforms", label: "Platform", width: "w-64", type: "multi", options: platformOptions },
    { key: "status", label: "Status", width: "w-36", type: "status", options: PLAN_STATUS },
    { key: "engagements", label: "Engagements", width: "w-32", type: "static" },
    { key: "docLink", label: "Document link", width: "w-44", type: "link" },
    { key: "refLink", label: "Reference links", width: "w-44", type: "link" },
  ];

  const add = async (date?: string) => {
    if (adding) return;
    setAdding(true);
    try {
      const inThis = todayKey.startsWith(month);
      await plan.add({
        date: date ?? (inThis ? todayKey : `${month}-01`),
        topic: "",
        format: "",
        platforms: tab === META_TAB ? META : tab !== ALL ? [tab] : ["LinkedIn"],
        status: "Planned",
      });
    } catch {
      /* the message is shown below */
    } finally {
      setAdding(false);
    }
  };

  const remove = async (row: SheetRow) => {
    if (row.id.startsWith("post-")) {
      const id = row.id.slice(5);
      if (!confirm("Remove this published post from the whole dashboard (every chart and total)?\n\nIt stays removed after each sync. You can bring it back in Settings > Removed items.")) return;
      await hidePost(id, String(row.values.topic));
      return;
    }
    if (!confirm(`Delete this planned row${row.values.topic ? `: "${String(row.values.topic).slice(0, 40)}"` : ""}?`)) return;
    await plan.remove(row.id);
  };

  /** Several rows at once: one question, then planned rows are deleted and published posts are removed from the dashboard. */
  const removeMany = async (list: SheetRow[]) => {
    const posts = list.filter((r) => r.id.startsWith("post-"));
    const planned = list.filter((r) => !r.id.startsWith("post-"));
    const parts = [planned.length ? `delete ${planned.length} planned row${planned.length === 1 ? "" : "s"}` : "", posts.length ? `remove ${posts.length} published post${posts.length === 1 ? "" : "s"} from the whole dashboard (you can bring them back in Settings > Removed items)` : ""].filter(Boolean);
    if (!confirm(`Really ${parts.join(" and ")}?`)) return;
    await Promise.allSettled([...planned.map((r) => plan.remove(r.id)), ...posts.map((r) => hidePost(r.id.slice(5), String(r.values.topic)))]);
  };

  const addMedium = async () => {
    const name = newMedium.trim();
    if (!name) return;
    try {
      await media.add({ name });
      setNewMedium("");
      setTab(name);
    } catch {
      /* shown below */
    }
  };
  const activeCustom = custom.find((c) => c.name === tab);

  const items: MonthItem[] = rows
    .filter((r) => r.values.status !== "No post")
    .map((r) => {
      const platforms = arr(r.values.platforms);
      const label = [platforms.map((p) => (p === "Instagram" ? "IG" : p === "Facebook" ? "FB" : p === "LinkedIn" ? "LI" : p === "YouTube" ? "YT" : p)).join("+"), String(r.values.topic) || "Untitled"].filter(Boolean).join(" · ");
      return {
        id: r.id,
        date: String(r.values.date),
        label: (r.readOnly ? "✓ " : "") + label,
        title: `${String(r.values.topic)} — ${platforms.join(", ")} (${String(r.values.status)})${r.tone === "red" ? " · no post found" : ""}`,
        tone: r.readOnly ? "green" : r.tone ? r.tone : statusTone(String(r.values.status)) === "gray" ? platformTone(platforms[0] ?? "") : statusTone(String(r.values.status)),
        onClick: r.onOpen ?? (() => setView("sheet")),
        onDelete: canEdit ? () => void remove(r) : undefined,
      };
    });

  const exportCsv = () =>
    downloadCsv(
      `tritorc-planning-calendar-${month}.csv`,
      toCsv(
        ["Date", "Day", "Topic", "Format", "Platform", "Status", "Engagements", "Document link", "Reference links"],
        rows.map((r) => [String(r.values.date), weekdayLong(String(r.values.date)), String(r.values.topic), String(r.values.format), arr(r.values.platforms).join(", "), String(r.values.status), String(r.values.engagements), String(r.values.docLink), String(r.values.refLink)]),
      ),
    );

  return (
    <>
      <PageHeader
        title="Planning calendar"
        description="What we plan to post and what went out, one row per post. Published posts follow the live data; planned rows are shared with the whole team. Instagram and Facebook sit together under Meta: pick either or both in the Platform dropdown."
        actions={
          <>
            <MonthNav cursor={cursor} onChange={setCursor} today={today} />
            <ViewToggle view={view} onChange={setView} />
            {view === "sheet" && (
              <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold">
                <input type="checkbox" checked={empty} onChange={(e) => setEmpty(e.target.checked)} /> Days with no post
              </label>
            )}
            {canEdit && (
              <ImportCsv
                templateName="planning-calendar"
                fields={[
                  { key: "date", label: "Date", date: true, example: "2026-12-10" },
                  { key: "topic", label: "Topic", aliases: ["Idea", "Title"], example: "Torque wrench safety tips" },
                  { key: "format", label: "Format", example: "Carousel" },
                  { key: "platforms", label: "Platform", aliases: ["Platforms", "Medium"], multi: true, example: "Instagram, Facebook" },
                  { key: "status", label: "Status", example: "Planned" },
                  { key: "docLink", label: "Document link", aliases: ["Doc link"], example: "https://docs.google.com/..." },
                  { key: "refLink", label: "Reference links", aliases: ["Reference link", "Reference"], example: "https://..." },
                ]}
                onRows={async (list) => {
                  for (const r of list) await plan.add({ ...r, status: r.status || "Planned", platforms: (r.platforms as string[]).length ? r.platforms : ["LinkedIn"] });
                }}
              />
            )}
            <Button size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download className="size-4" /> CSV
            </Button>
            {canEdit && (
              <Button size="sm" variant="primary" onClick={() => void add()} disabled={adding}>
                <Plus className="size-4" /> Plan a post
              </Button>
            )}
          </>
        }
      />
      <FestivalStrip />
      {(plan.err || media.err) && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {plan.err || media.err}
        </p>
      )}

      {view === "month" ? (
        <MonthGrid cursor={cursor} items={items} today={todayKey} onAdd={canEdit ? (date) => void add(date) : undefined} empty="Nothing planned or published this month yet. Hover a day and press + to plan a post." />
      ) : (
        <div className={frame}>
          <Sheet
            cols={cols}
            rows={rows}
            canEdit={canEdit}
            loading={plan.rows === null}
            empty={`Nothing in ${cursor.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })} for this sheet. Press Plan a post to start.`}
            onEdit={(id, key, value) => plan.edit(id, { [key]: value })}
            onCommit={(id, key, value) => plan.change(id, { [key]: value })}
            onRemove={(r) => void remove(r)}
            onRemoveMany={removeMany}
            removeLabel={(r) => (r.id.startsWith("post-") ? "Remove this post from the dashboard" : "Delete planned row")}
            onAdd={() => void add()}
            addLabel={`Plan a post${tab !== ALL ? ` on ${tab}` : ""}`}
          />
          <SheetTabs
            names={tabs}
            active={tab}
            counts={counts}
            onPick={setTab}
            extra={
              isAdmin && (
                <form
                  className="flex shrink-0 items-center gap-1 px-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addMedium();
                  }}
                >
                  <input value={newMedium} onChange={(e) => setNewMedium(e.target.value)} placeholder="New medium…" aria-label="New social medium" className="h-7 w-32 rounded border border-line bg-surface px-2 text-[12.5px] outline-none focus:border-brand" />
                  <button type="submit" disabled={!newMedium.trim()} className={cn("h-7 rounded px-2 text-[12.5px] font-bold", newMedium.trim() ? "bg-brand text-white" : "text-muted")}>
                    + Add
                  </button>
                  {activeCustom && (
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(`Remove the "${activeCustom.name}" sheet? Rows planned on it stay in All.`)) void media.remove(activeCustom.id).then(() => setTab(ALL));
                      }}
                      className="h-7 rounded px-2 text-[12.5px] font-semibold text-bad hover:bg-surface"
                    >
                      Remove “{activeCustom.name}”
                    </button>
                  )}
                </form>
              )
            }
          />
        </div>
      )}
      {canEdit && <RemindersCard />}
      <p className="mt-3 text-xs text-muted">
        Press Delete on a row to remove it, or tick several rows (the box at the top ticks them all) and press Delete selected. Removing a published post takes it out of every chart and total on the dashboard; Settings lists removed posts so they can be brought back.
      </p>
    </>
  );
}
