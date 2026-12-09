"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { FestivalStrip, FEST_KEY, savedCountries, type Fest } from "@/components/festival-strip";
import { ImportCsv, Sheet, MonthGrid, MonthNav, ViewToggle, frame, monthKey, useCal, useMe, useView, weekdayLong, type Column, type MonthItem, type SheetRow, type Tone } from "@/components/cal-ui";
import { downloadCsv, toCsv } from "@/lib/csv";
import { COUNTRIES } from "@/lib/cal";
import { cn } from "@/lib/cn";

const KIND_LABEL = { p: "Public holiday", o: "Observance", r: "Religious" } as const;
const KIND_TONE: Record<string, Tone> = { p: "red", o: "blue", r: "violet", custom: "green" };
const TYPES = ["Public holiday", "Observance", "Religious", "Company / industry"];

export default function FestivalsPage() {
  const today = useMemo(() => new Date(), []);
  const todayKey = today.toISOString().slice(0, 10);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const [view, setView] = useView();
  const [countries, setCountries] = useState<string[]>(["IN"]);
  const [publicOnly, setPublicOnly] = useState(false);
  const [feed, setFeed] = useState<Fest[] | null>(null);
  const custom = useCal("festival");
  const hidden = useCal("hidden");
  const { canEdit } = useMe();
  const month = monthKey(cursor);

  useEffect(() => setCountries(savedCountries()), []);
  const pick = (c: string) => {
    const next = countries.includes(c) ? countries.filter((x) => x !== c) : [...countries, c];
    setCountries(next);
    try {
      localStorage.setItem(FEST_KEY, JSON.stringify(next));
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

  const rows = useMemo<(SheetRow & { date: string })[]>(() => {
    const out: (SheetRow & { date: string })[] = [];
    for (const f of feed ?? []) {
      if (gone.has(`fest:${f.id}`) || (publicOnly && f.kind !== "p")) continue;
      out.push({ id: f.id, date: f.date, readOnly: true, tone: KIND_TONE[f.kind], values: { date: f.date, name: f.name + (f.tentative ? " (date may shift)" : ""), country: COUNTRIES[f.country] ?? f.country, kind: KIND_LABEL[f.kind], note: f.tentative ? "Moon sighting decides the day" : "" } });
    }
    for (const r of custom.rows ?? []) {
      const date = String(r.date ?? "");
      if (date && !date.startsWith(month)) continue;
      out.push({ id: r.id, date, tone: "green", values: { date, name: String(r.name ?? ""), country: String(r.country ?? ""), kind: String(r.kind ?? ""), note: String(r.note ?? "") } });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [feed, custom.rows, gone, publicOnly, month]);

  const cols: Column[] = [
    { key: "date", label: "Date", width: "w-40", type: "date" },
    { key: "day", label: "Day", width: "w-32", type: "day" },
    { key: "name", label: "Festival / occasion", width: "w-80", type: "text" },
    { key: "country", label: "Country", width: "w-40", type: "text" },
    { key: "kind", label: "Type", width: "w-44", type: "select", options: TYPES },
    { key: "note", label: "Note / post idea", width: "w-80", type: "long", placeholder: "Idea for a post" },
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

  const items: MonthItem[] = rows.map((r) => ({
    id: r.id,
    date: String(r.values.date),
    label: `${String(r.values.name).replace(" (date may shift)", "")}${r.readOnly ? ` · ${String(r.values.country)}` : ""}`,
    title: `${String(r.values.name)} — ${String(r.values.country)} (${String(r.values.kind)})`,
    tone: r.tone ?? "green",
  }));

  const exportCsv = () =>
    downloadCsv(`tritorc-festivals-${month}.csv`, toCsv(["Date", "Day", "Festival", "Country", "Type", "Note"], rows.map((r) => [String(r.values.date), weekdayLong(String(r.values.date)), String(r.values.name), String(r.values.country), String(r.values.kind), String(r.values.note)])));

  return (
    <>
      <PageHeader
        title="Festival calendar"
        description="Festivals and public holidays in the countries we sell to, so posts and mailers can be timed around them. Tick the countries you want. Add your own dates (trade fairs, company days) with Add row."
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
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Countries">
        {Object.entries(COUNTRIES).map(([code, name]) => (
          <button key={code} type="button" aria-pressed={countries.includes(code)} onClick={() => pick(code)} className={cn("rounded-full border-2 px-3 py-1 text-[12.5px] font-bold", countries.includes(code) ? "border-brand bg-brand text-white" : "border-line bg-surface text-muted hover:text-ink")}>
            {name}
          </button>
        ))}
      </div>
      {(custom.err || hidden.err) && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {custom.err || hidden.err}
        </p>
      )}
      {view === "month" ? (
        <MonthGrid cursor={cursor} items={items} today={todayKey} onAdd={canEdit ? (date) => void add(date) : undefined} empty="No festivals this month for the chosen countries." />
      ) : (
        <div className={frame}>
          <Sheet
            cols={cols}
            rows={rows}
            canEdit={canEdit}
            loading={feed === null}
            empty="No festivals this month for the chosen countries."
            onEdit={(id, key, value) => custom.edit(id, { [key]: value })}
            onCommit={(id, key, value) => custom.change(id, { [key]: value })}
            onRemove={(r) => void remove(r)}
            removeLabel={(r) => (r.readOnly ? "Remove from the calendar" : "Delete row")}
            onAdd={() => void add()}
            addLabel="Add your own date"
          />
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        India and Gulf dates come from timeanddate.com; other countries from the public Nager.Date holiday service. Islamic festivals are marked because the exact day follows the moon sighting. Tick or untick a country to change what the reminders show too.
      </p>
    </>
  );
}
