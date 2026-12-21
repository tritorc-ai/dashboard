"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { FestivalStrip, FEST_KEY, savedCountries, type Fest } from "@/components/festival-strip";
import { ImportCsv, Sheet, MonthGrid, MonthNav, MultiSelect, ViewToggle, fmtDay, frame, monthKey, useCal, useMe, useView, weekdayLong, type Column, type MonthItem, type SheetRow, type Tone } from "@/components/cal-ui";
import { downloadCsv, toCsv } from "@/lib/csv";
import { COUNTRIES } from "@/lib/cal";

const KIND_LABEL = { p: "Public holiday", o: "Observance", r: "Religious" } as const;
const KIND_TONE: Record<string, Tone> = { p: "red", o: "blue", r: "violet", custom: "green" };
const TYPES = ["Public holiday", "Observance", "Religious", "Company / industry"];
const NAME_TO_CODE: Record<string, string> = Object.fromEntries(Object.entries(COUNTRIES).map(([code, name]) => [name, code]));

/** How long before a festival the post should go out (the default posting date). */
const LEAD_KEY = "tritorc_fest_lead";
const LEAD_OPTIONS = [
  { days: 1, label: "1 day before" },
  { days: 2, label: "2 days before" },
  { days: 3, label: "3 days before" },
  { days: 5, label: "5 days before" },
  { days: 7, label: "1 week before" },
];
const DEFAULT_LEAD = 2;

/** yyyy-mm-dd moved by n days */
const shiftDay = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  if (isNaN(d.getTime())) return "";
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const clean = (name: string) => name.replace(" (date may shift)", "");

type FestRow = SheetRow & { date: string };

export default function FestivalsPage() {
  const today = useMemo(() => new Date(), []);
  const todayKey = today.toISOString().slice(0, 10);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const [view, setView] = useView();
  const [countries, setCountries] = useState<string[]>(["IN"]);
  const [publicOnly, setPublicOnly] = useState(false);
  const [lead, setLead] = useState(DEFAULT_LEAD);
  const [feed, setFeed] = useState<Fest[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const custom = useCal("festival");
  const hidden = useCal("hidden");
  const plan = useCal("plan");
  const postdates = useCal("postdate");
  /** posting date being typed on a public-holiday row, until the cell loses focus */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const { canEdit } = useMe();
  const month = monthKey(cursor);

  useEffect(() => {
    setCountries(savedCountries());
    try {
      const n = Number(localStorage.getItem(LEAD_KEY));
      if (LEAD_OPTIONS.some((o) => o.days === n)) setLead(n);
    } catch {
      /* ignore */
    }
  }, []);

  const setCountryList = (next: string[]) => {
    setCountries(next);
    try {
      localStorage.setItem(FEST_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const setLeadDays = (n: number) => {
    setLead(n);
    try {
      localStorage.setItem(LEAD_KEY, String(n));
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    let alive = true;
    const last = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 0)).getUTCDate();
    fetch(`/api/festivals?countries=${countries.join(",")}&from=${month}-01&to=${month}-${last}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((j) => alive && setFeed(j))
      .catch(() => alive && setFeed([]));
    return () => {
      alive = false;
    };
  }, [countries, month, cursor]);

  const gone = useMemo(() => new Set((hidden.rows ?? []).map((r) => r.id)), [hidden.rows]);
  /** festivals that already have a row in the planning calendar (by the "source" the button writes) */
  const inPlan = useMemo(() => new Set((plan.rows ?? []).map((r) => String(r.source ?? "")).filter(Boolean)), [plan.rows]);

  /** posting dates changed by hand on public-holiday rows, by festival id */
  const overrides = useMemo(() => new Map((postdates.rows ?? []).map((r) => [r.id, String(r.postDate ?? "")])), [postdates.rows]);
  const feedIds = useMemo(() => new Set((feed ?? []).map((f) => f.id)), [feed]);

  const rows = useMemo<FestRow[]>(() => {
    const out: FestRow[] = [];
    for (const f of feed ?? []) {
      if (gone.has(`fest:${f.id}`) || (publicOnly && f.kind !== "p")) continue;
      const postDate = draft[f.id] ?? (overrides.get(f.id) || shiftDay(f.date, -lead));
      out.push({ id: f.id, date: f.date, readOnly: true, editableKeys: ["postDate"], tone: KIND_TONE[f.kind], values: { date: f.date, postDate, name: f.name + (f.tentative ? " (date may shift)" : ""), country: COUNTRIES[f.country] ?? f.country, kind: KIND_LABEL[f.kind], note: f.tentative ? "Moon sighting decides the day" : "" } });
    }
    for (const r of custom.rows ?? []) {
      const date = String(r.date ?? "");
      if (date && !date.startsWith(month)) continue;
      // a posting date typed on the row wins; otherwise it follows the festival date
      const postDate = String(r.postDate ?? "") || (date ? shiftDay(date, -lead) : "");
      out.push({ id: r.id, date, tone: "green", values: { date, postDate, name: String(r.name ?? ""), country: String(r.country ?? ""), kind: String(r.kind ?? ""), note: String(r.note ?? "") } });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [feed, custom.rows, gone, publicOnly, month, lead, overrides, draft]);

  /** keep an already-planned post on the new posting date */
  const movePlanned = (id: string, postDate: string) => {
    const row = (plan.rows ?? []).find((r) => r.source === `festival:${id}`);
    if (row && postDate && row.date !== postDate) plan.change(row.id, { date: postDate });
  };

  const editCell = (id: string, key: string, value: string | string[]) => {
    if (key === "postDate" && feedIds.has(id)) setDraft((d) => ({ ...d, [id]: String(value) }));
    else custom.edit(id, { [key]: value });
  };

  const commitCell = async (id: string, key: string, value: string | string[]) => {
    if (key !== "postDate") return custom.change(id, { [key]: value });
    const r = rows.find((x) => x.id === id);
    const def = r?.date ? shiftDay(r.date, -lead) : "";
    // empty, or the same as the default, means "follow the default" (festival date minus the lead time),
    // so clicking into the cell and out again stores nothing
    const v = String(value) === def ? "" : String(value);
    movePlanned(id, v || def);
    if (!feedIds.has(id)) return custom.change(id, { postDate: v });
    try {
      if (v) await postdates.add({ id, postDate: v });
      else if (overrides.has(id)) await postdates.remove(id);
    } catch {
      /* the error is shown below */
    } finally {
      setDraft((d) => {
        const next = { ...d };
        delete next[id];
        return next;
      });
    }
  };

  const addToPlan = async (r: FestRow) => {
    const key = `festival:${r.id}`;
    if (inPlan.has(key) || busy) return;
    setBusy(key);
    try {
      const name = clean(String(r.values.name));
      const country = String(r.values.country ?? "");
      const idea = r.readOnly ? "" : String(r.values.note ?? "").trim();
      await plan.add({
        date: String(r.values.postDate || r.date),
        topic: `${name}${country ? ` (${country})` : ""} post, festival on ${fmtDay(r.date)}${idea ? `: ${idea}` : ""}`,
        format: "",
        platforms: [],
        status: "Planned",
        docLink: "",
        refLink: "",
        source: key,
      });
    } catch {
      /* the error is shown below */
    } finally {
      setBusy(null);
    }
  };

  // the button only appears once the planning calendar has loaded, so a festival cannot be added twice
  const sheetRows: FestRow[] = rows.map((r) => {
    const key = `festival:${r.id}`;
    return plan.rows && r.date
      ? { ...r, action: { label: "Add to calendar", doneLabel: "In planning", done: inPlan.has(key), busy: busy === key, onClick: () => void addToPlan(r) } }
      : r;
  });

  const cols: Column[] = [
    { key: "date", label: "Date", width: "w-40", type: "date" },
    { key: "day", label: "Day", width: "w-32", type: "day" },
    { key: "postDate", label: "Posting date", width: "w-40", type: "date" },
    { key: "name", label: "Festival / occasion", width: "w-80", type: "text" },
    { key: "country", label: "Country", width: "w-40", type: "text" },
    { key: "kind", label: "Type", width: "w-44", type: "select", options: TYPES },
    { key: "note", label: "Note / post idea", width: "w-80", type: "long", placeholder: "Idea for a post" },
    { key: "plan", label: "Planning calendar", width: "w-44", type: "action" },
  ];

  const add = async (date?: string) => {
    try {
      await custom.add({ date: date ?? (todayKey.startsWith(month) ? todayKey : `${month}-01`), name: "", country: "", kind: "Company / industry", note: "" });
    } catch {
      /* shown below */
    }
  };

  const remove = async (r: SheetRow) => {
    if (r.readOnly) {
      if (!confirm(`Remove "${String(r.values.name)}" from the festival calendar? You can bring it back in Settings > Removed items.`)) return;
      await hidden.add({ id: `fest:${r.id}`, label: `${String(r.values.name)} (${String(r.values.country)}, ${String(r.values.date)})`, kind: "festival" });
    } else if (confirm("Delete this row?")) await custom.remove(r.id);
  };

  const removeMany = async (list: SheetRow[]) => {
    const feedRows = list.filter((r) => r.readOnly);
    const own = list.filter((r) => !r.readOnly);
    const parts = [own.length ? `delete ${own.length} of your own row${own.length === 1 ? "" : "s"}` : "", feedRows.length ? `remove ${feedRows.length} festival${feedRows.length === 1 ? "" : "s"} from the calendar (you can bring them back in Settings > Removed items)` : ""].filter(Boolean);
    if (!confirm(`Really ${parts.join(" and ")}?`)) return;
    await Promise.allSettled([
      ...own.map((r) => custom.remove(r.id)),
      ...feedRows.map((r) => hidden.add({ id: `fest:${r.id}`, label: `${String(r.values.name)} (${String(r.values.country)}, ${String(r.values.date)})`, kind: "festival" })),
    ]);
  };

  const items: MonthItem[] = rows.map((r) => ({
    id: r.id,
    onDelete: canEdit ? () => void remove(r) : undefined,
    date: String(r.values.date),
    label: `${clean(String(r.values.name))}${r.readOnly ? ` · ${String(r.values.country)}` : ""}`,
    title: `${String(r.values.name)} — ${String(r.values.country)} (${String(r.values.kind)}) · post on ${fmtDay(String(r.values.postDate))}`,
    tone: r.tone ?? "green",
  }));

  const exportCsv = () =>
    downloadCsv(`tritorc-festivals-${month}.csv`, toCsv(["Date", "Day", "Posting date", "Festival", "Country", "Type", "Note"], rows.map((r) => [String(r.values.date), weekdayLong(String(r.values.date)), String(r.values.postDate), String(r.values.name), String(r.values.country), String(r.values.kind), String(r.values.note)])));

  const countryLabel = (v: string[]) => (!v.length ? "Choose countries" : v.length <= 2 ? v.join(", ") : `${v.slice(0, 2).join(", ")} +${v.length - 2} more`);
  const err = custom.err || hidden.err || plan.err || postdates.err;

  return (
    <>
      <PageHeader
        title="Festival calendar"
        description="Festivals and public holidays in the countries we sell to, so posts and mailers can be timed around them. Pick the countries you want from the list. The posting date is when the post should go out; Add to calendar puts it in the planning calendar. Add your own dates (trade fairs, company days) with Add row."
        actions={
          <>
            <MonthNav cursor={cursor} onChange={setCursor} today={today} />
            <ViewToggle view={view} onChange={setView} />
            <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold">
              <input type="checkbox" checked={publicOnly} onChange={(e) => setPublicOnly(e.target.checked)} /> Public holidays only
            </label>
            {canEdit && (
              <ImportCsv
                templateName="festival-calendar"
                notesKey="note"
                fields={[
                  { key: "date", label: "Date", date: true, example: "2027-03-14" },
                  { key: "name", label: "Festival", aliases: ["Festival / occasion", "Occasion", "Name"], example: "Holi" },
                  { key: "country", label: "Country", example: "India" },
                  { key: "kind", label: "Type", example: "Public holiday" },
                  { key: "postDate", label: "Posting date", date: true, aliases: ["Post date", "Post on"], example: "2027-03-12" },
                  { key: "note", label: "Note", aliases: ["Note / post idea"], example: "Greeting post" },
                ]}
                onRows={async (list) => {
                  for (const r of list) await custom.add({ ...r, kind: r.kind || "Company / industry" });
                }}
              />
            )}
            <Button size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download className="size-4" /> CSV
            </Button>
            {canEdit && (
              <Button size="sm" variant="primary" onClick={() => void add()}>
                <Plus className="size-4" /> Add row
              </Button>
            )}
          </>
        }
      />
      <FestivalStrip />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold">Countries</span>
        <div className="w-72 max-w-full rounded-[4px] border-2 border-ink bg-surface">
          <MultiSelect
            label="Countries"
            options={Object.values(COUNTRIES)}
            value={countries.map((c) => COUNTRIES[c] ?? c)}
            onChange={(names) => setCountryList(names.map((n) => NAME_TO_CODE[n] ?? n))}
            compactLabel={countryLabel}
          />
        </div>
        <label className="ml-2 flex h-9 items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold">
          Posting date
          <select aria-label="Posting date" value={lead} onChange={(e) => setLeadDays(Number(e.target.value))} className="cursor-pointer bg-transparent font-semibold outline-none">
            {LEAD_OPTIONS.map((o) => (
              <option key={o.days} value={o.days}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {err && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {err}
        </p>
      )}
      {view === "month" ? (
        <MonthGrid cursor={cursor} items={items} today={todayKey} onAdd={canEdit ? (date) => void add(date) : undefined} empty="No festivals this month for the chosen countries." />
      ) : (
        <div className={frame}>
          <Sheet
            cols={cols}
            rows={sheetRows}
            canEdit={canEdit}
            loading={feed === null}
            empty="No festivals this month for the chosen countries."
            onEdit={editCell}
            onCommit={(id, key, value) => void commitCell(id, key, value)}
            onRemove={(r) => void remove(r)}
            onRemoveMany={removeMany}
            removeLabel={(r) => (r.readOnly ? "Remove from the calendar" : "Delete row")}
            onAdd={() => void add()}
            addLabel="Add your own date"
          />
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        India and Gulf dates come from timeanddate.com; other countries from the public Nager.Date holiday service. Islamic festivals are marked because the exact day follows the moon sighting. The posting date follows the lead time you pick; click a posting date to change it for one festival (clear it to go back to the default). A post already in the planning calendar moves with it. Changing the countries also changes what the reminders show.
      </p>
    </>
  );
}
