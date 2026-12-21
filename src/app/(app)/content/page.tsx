"use client";

import { useMemo, useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { ImportCsv, Sheet, SheetTabs, MonthGrid, MonthNav, ViewToggle, frame, monthKey, useCal, useMe, useView, weekdayLong, type Column, type MonthItem, type SheetRow, type Tone } from "@/components/cal-ui";
import { downloadCsv, toCsv } from "@/lib/csv";
import { CadenceCard } from "@/components/cadence-card";
import { CONTENT_STATUS, CONTENT_TYPES } from "@/lib/cal";

const ALL = "All";
const TYPE_TONE: Record<string, Tone> = { Blog: "blue", Newsletter: "orange", "White paper": "violet", Webinar: "red", "Case study": "green", "Scientific paper": "violet" };

export default function ContentCalendarPage() {
  const today = useMemo(() => new Date(), []);
  const todayKey = today.toISOString().slice(0, 10);
  const [cursor, setCursor] = useState(() => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const [view, setView] = useView();
  const [tab, setTab] = useState(ALL);
  const cal = useCal("content");
  const { canEdit } = useMe();
  const month = monthKey(cursor);

  const rows = useMemo<(SheetRow & { date: string })[]>(() => {
    const out: (SheetRow & { date: string })[] = [];
    for (const r of cal.rows ?? []) {
      const date = String(r.date ?? "");
      if ((date && !date.startsWith(month)) || (tab !== ALL && r.type !== tab)) continue;
      out.push({ id: r.id, date, values: { date, title: String(r.title ?? ""), type: String(r.type ?? ""), owner: String(r.owner ?? ""), status: String(r.status ?? ""), link: String(r.link ?? ""), notes: String(r.notes ?? "") } });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }, [cal.rows, month, tab]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    const inMonth = (cal.rows ?? []).filter((r) => !r.date || String(r.date).startsWith(month));
    m.set(ALL, inMonth.length);
    for (const t of CONTENT_TYPES) m.set(t, inMonth.filter((r) => r.type === t).length);
    return m;
  }, [cal.rows, month]);

  const cols: Column[] = [
    { key: "date", label: "Publish date", width: "w-40", type: "date" },
    { key: "day", label: "Day", width: "w-32", type: "day" },
    { key: "title", label: "Title / topic", width: "w-96", type: "long", placeholder: "Working title" },
    { key: "type", label: "Type", width: "w-44", type: "select", options: CONTENT_TYPES },
    { key: "owner", label: "Writer / owner", width: "w-44", type: "text" },
    { key: "status", label: "Status", width: "w-36", type: "status", options: CONTENT_STATUS },
    { key: "link", label: "Draft / live link", width: "w-44", type: "link" },
    { key: "notes", label: "Notes", width: "w-72", type: "long", placeholder: "Keywords, audience, sources" },
  ];

  const add = async (date?: string) => {
    try {
      await cal.add({ date: date ?? (todayKey.startsWith(month) ? todayKey : `${month}-01`), title: "", type: tab !== ALL ? tab : "Blog", owner: "", status: "Idea", link: "", notes: "" });
    } catch {
      /* shown below */
    }
  };

  const items: MonthItem[] = rows.map((r) => ({
    id: r.id,
    date: String(r.values.date),
    label: `${String(r.values.type) || "Content"} · ${String(r.values.title) || "Untitled"}`,
    title: `${String(r.values.title)} (${String(r.values.status)})`,
    tone: TYPE_TONE[String(r.values.type)] ?? "gray",
    onClick: () => setView("sheet"),
    onDelete: canEdit
      ? () => {
          if (confirm(`Delete this row${r.values.title ? `: "${String(r.values.title).slice(0, 40)}"` : ""}?`)) void cal.remove(r.id);
        }
      : undefined,
  }));

  const exportCsv = () =>
    downloadCsv(`tritorc-content-calendar-${month}.csv`, toCsv(["Date", "Day", "Title", "Type", "Owner", "Status", "Link", "Notes"], rows.map((r) => [String(r.values.date), weekdayLong(String(r.values.date)), String(r.values.title), String(r.values.type), String(r.values.owner), String(r.values.status), String(r.values.link), String(r.values.notes)])));

  return (
    <>
      <PageHeader
        title="Content marketing calendar"
        description="Blogs, newsletters, white papers, webinars and case studies: what is being written, who owns it and when it goes live. Shared with the whole team."
        actions={
          <>
            <MonthNav cursor={cursor} onChange={setCursor} today={today} />
            <ViewToggle view={view} onChange={setView} />
            {canEdit && (
              <ImportCsv
                templateName="content-calendar"
                notesKey="notes"
                fields={[
                  { key: "date", label: "Date", aliases: ["Publish date"], date: true, example: "2026-12-15" },
                  { key: "title", label: "Title", aliases: ["Title / topic", "Topic"], example: "Hot tapping explained" },
                  { key: "type", label: "Type", example: "Blog" },
                  { key: "owner", label: "Owner", aliases: ["Writer", "Writer / owner"], example: "Priya" },
                  { key: "status", label: "Status", example: "Idea" },
                  { key: "link", label: "Link", aliases: ["Draft / live link"], example: "https://..." },
                  { key: "notes", label: "Notes", example: "Keywords, audience" },
                ]}
                onRows={async (list) => {
                  for (const r of list) await cal.add({ ...r, type: r.type || (tab !== ALL ? tab : "Blog"), status: r.status || "Idea" });
                }}
              />
            )}
            <Button size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download className="size-4" /> CSV
            </Button>
            {canEdit && (
              <Button size="sm" variant="primary" onClick={() => void add()}>
                <Plus className="size-4" /> Add content
              </Button>
            )}
          </>
        }
      />
      {cal.err && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {cal.err}
        </p>
      )}
      <CadenceCard rows={cal.rows} />
      {view === "month" ? (
        <MonthGrid cursor={cursor} items={items} today={todayKey} onAdd={canEdit ? (date) => void add(date) : undefined} empty="No content planned this month. Hover a day and press + to add one." />
      ) : (
        <div className={frame}>
          <Sheet
            cols={cols}
            rows={rows}
            canEdit={canEdit}
            loading={cal.rows === null}
            empty="No content planned this month yet. Press Add content to start."
            onEdit={(id, key, value) => cal.edit(id, { [key]: value })}
            onCommit={(id, key, value) => cal.change(id, { [key]: value })}
            onRemove={(r) => {
              if (confirm(`Delete this row${r.values.title ? `: "${String(r.values.title).slice(0, 40)}"` : ""}?`)) void cal.remove(r.id);
            }}
            onRemoveMany={async (list) => {
              if (confirm(`Delete ${list.length} row${list.length === 1 ? "" : "s"}? This cannot be undone.`)) await Promise.allSettled(list.map((r) => cal.remove(r.id)));
            }}
            onAdd={() => void add()}
            addLabel={`Add ${tab === ALL ? "content" : tab.toLowerCase()}`}
          />
          <SheetTabs names={[ALL, ...CONTENT_TYPES]} active={tab} counts={counts} onPick={setTab} />
        </div>
      )}
    </>
  );
}
