"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownAZ, Download, Plus, Trash2, Upload } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { downloadCsv, toCsv } from "@/lib/csv";
import { useData } from "@/components/data-provider";
import { MonthGrid, MonthNav, ViewToggle, monthKey, useView, type MonthItem, type Tone } from "@/components/cal-ui";
import { ACTIVITY_CATEGORIES, postsToActivity, type ActivityRow, type AutoActivityRow } from "@/lib/activity";

const ALL = "All";
/** Social media platforms get a sheet of their own, after the combined "Social media" sheet. */
const SOCIAL = ["LinkedIn", "Facebook", "Instagram", "WhatsApp channel"];
const SHEETS = [ALL, ...ACTIVITY_CATEGORIES.map((c) => c.name), ...SOCIAL];
const inSheet = (r: { category: string; platform: string }, sheet: string) =>
  sheet === ALL || (SOCIAL.includes(sheet) ? r.category === "Social media" && r.platform === sheet : r.category === sheet);
const COLS: { key: keyof ActivityRow; label: string; width: string }[] = [
  { key: "date", label: "Date", width: "w-36" },
  { key: "desc", label: "Description", width: "w-80" },
  { key: "responsible", label: "Responsible", width: "w-40" },
  { key: "launchDate", label: "Launch date", width: "w-36" },
  { key: "launchTime", label: "Time of launch", width: "w-32" },
  { key: "category", label: "Category", width: "w-40" },
  { key: "media", label: "Type of media", width: "w-40" },
  { key: "platform", label: "Platform", width: "w-44" },
];
const cell =
  "block w-full min-w-0 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:bg-[#fff8c5] focus:text-[#111] focus:ring-2 focus:ring-inset focus:ring-brand";
const isAuto = (r: ActivityRow | AutoActivityRow): r is AutoActivityRow => "auto" in r;
const letter = (i: number) => String.fromCharCode(65 + i);

export default function ActivityPage() {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [sheet, setSheet] = useState(ALL);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const { ds, hidePost } = useData();
  const [view, setView] = useView();
  const todayDate = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(todayDate.getFullYear(), todayDate.getMonth(), 1)));
  const [names, setNames] = useState<Record<string, string>>({});
  const [showAuto, setShowAuto] = useState(true);
  const [upBusy, setUpBusy] = useState(false);
  const [upMsg, setUpMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/activity", { cache: "no-store" });
      if (!res.ok) throw new Error();
      setRows(await res.json());
      const o = await fetch("/api/activity/auto", { cache: "no-store" });
      if (o.ok) setNames(await o.json());
    } catch {
      setErr("Could not load the activity calendar.");
      setRows([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const api = async (method: string, body?: unknown, qs = "") => {
    setErr("");
    const res = await fetch(`/api/activity${qs}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) {
      setErr(json.error ?? "Save failed");
      throw new Error(json.error);
    }
    return json;
  };

  const edit = (id: string, patch: Partial<ActivityRow>) => setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? rs);
  const save = (id: string, patch: Partial<ActivityRow>) => api("PATCH", { id, ...patch }).catch(() => void load());
  const change = (id: string, patch: Partial<ActivityRow>) => {
    edit(id, patch);
    void save(id, patch);
  };

  const add = async () => {
    const social = SOCIAL.includes(sheet);
    const cat = sheet === ALL ? "" : social ? "Social media" : sheet;
    const def = ACTIVITY_CATEGORIES.find((c) => c.name === cat);
    const row = await api("POST", {
      category: cat,
      media: def?.media.length === 1 ? def.media[0] : "",
      platform: social ? sheet : def?.platforms.length === 1 ? def.platforms[0] : "",
    });
    setRows((rs) => [...(rs ?? []), row]);
  };
  const remove = async (r: ActivityRow) => {
    if (!confirm(`Delete this row${r.desc ? `: "${r.desc.slice(0, 40)}"` : ""}?`)) return;
    await api("DELETE", undefined, `?id=${r.id}`);
    setRows((rs) => rs?.filter((x) => x.id !== r.id) ?? rs);
  };
  const sortByDate = () =>
    setRows((rs) =>
      rs ? [...rs].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || (a.launchDate || "9999").localeCompare(b.launchDate || "9999")) : rs,
    );

  const autoRows = useMemo(() => (showAuto && ds ? postsToActivity(ds.posts, names) : []), [showAuto, ds, names]);
  const all = useMemo<(ActivityRow | AutoActivityRow)[]>(() => [...(rows ?? []), ...autoRows], [rows, autoRows]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    SHEETS.forEach((n) => m.set(n, all.filter((r) => inSheet(r, n)).length));
    return m;
  }, [all]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter(
      (r) => inSheet(r, sheet) && (!needle || [r.desc, r.responsible, r.platform, r.media].join(" ").toLowerCase().includes(needle)),
    );
  }, [all, sheet, q]);

  const TONES: Record<string, Tone> = { YouTube: "red", Event: "orange", Webinar: "violet", Promotional: "amber", Outreach: "blue", "Social media": "pink", Blog: "blue", Newsletter: "orange", Whitepaper: "violet", "Case study": "green" };
  const monthItems: MonthItem[] = shown
    .filter((r) => (r.launchDate || r.date).startsWith(monthKey(cursor)))
    .map((r) => ({ id: r.id, date: r.launchDate || r.date, label: `${r.platform || r.category}: ${r.desc || "(no description)"}`, title: `${r.desc} (${r.category})`, tone: TONES[r.category] ?? "gray" }));

  const setName = (postId: string, responsible: string) => {
    setNames((n) => ({ ...n, [postId]: responsible }));
  };
  const saveName = (postId: string, responsible: string) =>
    fetch("/api/activity/auto", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId, responsible }) }).catch(() => setErr("Could not save the name."));

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setUpBusy(true);
    setUpMsg(null);
    try {
      const body = new FormData();
      body.set("file", f);
      const res = await fetch("/api/activity/import", { method: "POST", body });
      const j = await res.json();
      if (!res.ok) return setUpMsg({ ok: false, lines: [j.error ?? "Upload failed"] });
      const lines = [`Added ${j.added} of ${j.total} rows${j.skipped ? `; ${j.skipped} skipped because the same date, description and category are already in the sheet` : ""}.`];
      if (j.unknownColumns?.length) lines.push(`Ignored columns: ${j.unknownColumns.join(", ")}.`);
      lines.push(...(j.warnings ?? []));
      setUpMsg({ ok: true, lines });
      await load();
    } catch {
      setUpMsg({ ok: false, lines: ["Upload failed. Is the dashboard running?"] });
    } finally {
      setUpBusy(false);
    }
  };

  const downloadTemplate = () =>
    downloadCsv(
      "tritorc-activity-calendar-template.csv",
      toCsv(
        COLS.map((c) => c.label),
        [
          ["2026-12-10", "Winter product launch carousel", "Priya", "2026-12-12", "10:30", "Social media", "Carousel", "LinkedIn"],
          ["2026-12-15", "Hydraulic torque wrench demo", "Rahul", "2026-12-18", "15:00", "Webinar", "Webinar", "Zoom"],
        ],
      ),
    );

  const exportCsv = () =>
    downloadCsv(
      `tritorc-activity-calendar-${sheet === ALL ? "all" : sheet.toLowerCase().replace(/\s+/g, "-")}.csv`,
      toCsv(
        COLS.map((c) => c.label),
        shown.map((r) => COLS.map((c) => r[c.key] ?? "")),
      ),
    );

  return (
    <>
      <PageHeader
        title="Activity calendar"
        description="Every marketing activity in one sheet: YouTube, events, webinars, promotions, outreach, social, blogs, newsletters, whitepapers and case studies. Published posts from YouTube, LinkedIn, Facebook and Instagram appear by themselves (marked Auto); everything else you add and edit here."
        actions={
          <>
            {view === "month" && <MonthNav cursor={cursor} onChange={setCursor} today={todayDate} />}
            <ViewToggle view={view} onChange={setView} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search"
              aria-label="Search activities"
              className="h-8 w-40 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold outline-none focus:border-brand"
            />
            <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold">
              <input type="checkbox" checked={showAuto} onChange={(e) => setShowAuto(e.target.checked)} /> Published posts
            </label>
            <Button size="sm" onClick={sortByDate}>
              <ArrowDownAZ className="size-4" /> Sort by date
            </Button>
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold shadow-[2px_2px_0_var(--ink)] hover:-translate-x-px hover:-translate-y-px">
              <Upload className="size-4" /> {upBusy ? "Uploading…" : "Upload CSV"}
              <input type="file" accept=".csv,.xls,.xlsx" disabled={upBusy} className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <Button size="sm" onClick={downloadTemplate}>
              <Download className="size-4" /> Template
            </Button>
            <Button size="sm" onClick={exportCsv} disabled={!shown.length}>
              <Download className="size-4" /> CSV
            </Button>
            <Button size="sm" variant="primary" onClick={() => void add()}>
              <Plus className="size-4" /> Add row
            </Button>
          </>
        }
      />
      {upMsg && (
        <div role="status" className={cn("mb-3 rounded-[4px] border-2 border-ink px-3 py-2 text-[13px]", upMsg.ok ? "bg-[#8fe5b0] text-[#111]" : "bg-[#ffb4ab] text-[#111]")}>
          {upMsg.lines.map((l, i) => (
            <p key={i}>{l}</p>
          ))}
          <button type="button" onClick={() => setUpMsg(null)} className="mt-1 text-xs font-bold underline">Dismiss</button>
        </div>
      )}
      {err && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {err}
        </p>
      )}

      <div className="overflow-hidden rounded-[4px] border-2 border-ink bg-surface shadow-[var(--shadow)]">
        {view === "month" && (
          <div className="p-3">
            <MonthGrid cursor={cursor} today={todayDate.toISOString().slice(0, 10)} items={monthItems} empty="Nothing in this month for the selected sheet." />
          </div>
        )}
        <div className={cn("max-h-[68vh] overflow-auto", view === "month" && "hidden")}>
          <table className="w-max min-w-full border-collapse text-left">
            <thead className="sticky top-0 z-10">
              <tr className="bg-surface-2 text-center text-[11px] font-semibold text-muted">
                <th className="sticky left-0 z-20 w-12 border border-line bg-surface-2" />
                {COLS.map((c, i) => (
                  <th key={c.key} className="border border-line px-2 py-0.5">
                    {letter(i)}
                  </th>
                ))}
                <th className="w-10 border border-line" />
              </tr>
              <tr className="bg-brand text-[12px] font-bold text-white">
                <th className="sticky left-0 z-20 border border-line bg-surface-2" />
                {COLS.map((c) => (
                  <th key={c.key} className={cn("border border-line px-2 py-1.5", c.width)}>
                    {c.label}
                  </th>
                ))}
                <th className="border border-line" />
              </tr>
            </thead>
            <tbody>
              {rows === null && (
                <tr>
                  <td colSpan={COLS.length + 2} className="p-6 text-center text-sm text-muted">
                    Loading…
                  </td>
                </tr>
              )}
              {shown.map((r, idx) => {
                if (isAuto(r)) {
                  const ro = "block px-2 py-1.5 text-[13px]";
                  return (
                    <tr key={`auto-${r.id}`} className="bg-surface-2/60">
                      <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-center text-[11px] font-semibold text-muted" title="Filled automatically from the published post">
                        {idx + 1}
                      </td>
                      <td className="border border-line p-0"><span className={ro}>{r.date.split("-").reverse().join("-")}</span></td>
                      <td className="border border-line p-0">
                        <span className={cn(ro, "max-w-[20rem] truncate")} title={r.desc}>
                          <span className="mr-1.5 rounded-sm border border-ink px-1 text-[10px] font-bold uppercase">Auto</span>
                          {r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="hover:text-brand hover:underline">{r.desc || "(no caption)"}</a> : r.desc || "(no caption)"}
                        </span>
                      </td>
                      <td className="border border-line p-0">
                        <input aria-label="Responsible" className={cell} placeholder="Add name" value={r.responsible} onChange={(e) => setName(r.id, e.target.value)} onBlur={(e) => void saveName(r.id, e.target.value)} />
                      </td>
                      <td className="border border-line p-0"><span className={ro}>{r.launchDate.split("-").reverse().join("-")}</span></td>
                      <td className="border border-line p-0"><span className={ro}>{r.launchTime || "-"}</span></td>
                      <td className="border border-line p-0"><span className={ro}>{r.category}</span></td>
                      <td className="border border-line p-0"><span className={ro}>{r.media}</span></td>
                      <td className="border border-line p-0"><span className={ro}>{r.platform}</span></td>
                      <td className="border border-line p-0 text-center">
                        <button type="button" aria-label="Remove this post from the dashboard" title="Remove this post from the dashboard" onClick={() => { if (confirm("Remove this published post from the whole dashboard (every chart and total)? You can restore it in Settings > Removed items.")) void hidePost(r.id, r.desc); }} className="p-1.5 text-muted hover:text-bad">
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                }
                const def = ACTIVITY_CATEGORIES.find((c) => c.name === r.category);
                const mediaOpts = def ? (def.media.includes(r.media) || !r.media ? def.media : [...def.media, r.media]) : [];
                return (
                  <tr key={r.id} className="group odd:bg-surface even:bg-surface-2/30 hover:bg-brand-soft/50">
                    <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-center text-[11px] font-semibold text-muted">{idx + 1}</td>
                    <td className="border border-line p-0">
                      <input
                        type="date"
                        aria-label="Date"
                        className={cell}
                        value={r.date}
                        onChange={(e) => edit(r.id, { date: e.target.value })}
                        onBlur={(e) => void save(r.id, { date: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0">
                      <textarea
                        rows={1}
                        aria-label="Description"
                        className={cn(cell, "min-h-8 resize-y")}
                        value={r.desc}
                        onChange={(e) => edit(r.id, { desc: e.target.value })}
                        onBlur={(e) => void save(r.id, { desc: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0">
                      <input
                        aria-label="Responsible"
                        className={cell}
                        value={r.responsible}
                        onChange={(e) => edit(r.id, { responsible: e.target.value })}
                        onBlur={(e) => void save(r.id, { responsible: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0">
                      <input
                        type="date"
                        aria-label="Launch date"
                        className={cell}
                        value={r.launchDate}
                        onChange={(e) => edit(r.id, { launchDate: e.target.value })}
                        onBlur={(e) => void save(r.id, { launchDate: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0">
                      <input
                        type="time"
                        aria-label="Time of launch"
                        className={cell}
                        value={r.launchTime}
                        onChange={(e) => edit(r.id, { launchTime: e.target.value })}
                        onBlur={(e) => void save(r.id, { launchTime: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0">
                      <select
                        aria-label="Category"
                        className={cell}
                        value={r.category}
                        onChange={(e) => {
                          const next = ACTIVITY_CATEGORIES.find((c) => c.name === e.target.value);
                          change(r.id, {
                            category: e.target.value,
                            media: next?.media.length === 1 ? next.media[0] : next?.media.includes(r.media) ? r.media : "",
                          });
                        }}
                      >
                        <option value="">Choose…</option>
                        {ACTIVITY_CATEGORIES.map((c) => (
                          <option key={c.name}>{c.name}</option>
                        ))}
                      </select>
                    </td>
                    <td className="border border-line p-0">
                      <select aria-label="Type of media" className={cell} value={r.media} onChange={(e) => change(r.id, { media: e.target.value })} disabled={!def}>
                        <option value="">{def ? "Choose…" : "Pick a category"}</option>
                        {mediaOpts.map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </td>
                    <td className="border border-line p-0">
                      <input
                        aria-label="Platform"
                        list={`pl-${def ? def.name.replace(/\s+/g, "") : "none"}`}
                        className={cell}
                        value={r.platform}
                        onChange={(e) => edit(r.id, { platform: e.target.value })}
                        onBlur={(e) => void save(r.id, { platform: e.target.value })}
                      />
                    </td>
                    <td className="border border-line p-0 text-center">
                      <button
                        type="button"
                        aria-label="Delete row"
                        onClick={() => void remove(r)}
                        className="p-1.5 text-muted opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {rows && !shown.length && (
                <tr>
                  <td colSpan={COLS.length + 2} className="p-8 text-center text-sm text-muted">
                    {rows.length ? "No rows match." : "Nothing planned yet."} Use Add row to start.
                  </td>
                </tr>
              )}
              <tr>
                <td className="sticky left-0 border border-line bg-surface-2" />
                <td colSpan={COLS.length + 1} className="border border-line p-0">
                  <button type="button" onClick={() => void add()} className="w-full px-3 py-2 text-left text-[13px] text-muted hover:bg-surface-2 hover:text-ink">
                    + Add row{sheet !== ALL ? ` to ${sheet}` : ""}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* sheet tabs, like the bottom of a spreadsheet */}
        <div role="tablist" aria-label="Sheets" className="flex overflow-x-auto border-t-2 border-ink bg-surface-2">
          {SHEETS.map((name) => {
            const on = sheet === name;
            const n = counts.get(name) ?? 0;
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

      {ACTIVITY_CATEGORIES.map((c) => (
        <datalist key={c.name} id={`pl-${c.name.replace(/\s+/g, "")}`}>
          {c.platforms.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      ))}
      <p className="mt-3 text-xs text-muted">
        Auto rows follow the live data and refresh every few minutes (LinkedIn follows its last export). Rows you add are saved on this computer in the project&apos;s data folder for now; it becomes shared with the team once the shared database is connected.
      </p>
    </>
  );
}
