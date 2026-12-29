"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus, Download, Table2, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { CalKind, CalRecord } from "@/lib/cal";

/* ------------------------------------------------------------------ data hooks */

/** One shared list (planning, content, festivals, media, hidden items) kept on the server so the whole team sees it. */
export function useCal(kind: CalKind) {
  const [rows, setRows] = useState<CalRecord[] | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/cal/${kind}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setRows(await res.json());
    } catch {
      setErr("Could not load this calendar.");
      setRows([]);
    }
  }, [kind]);
  useEffect(() => {
    void load();
  }, [load]);

  const api = useCallback(
    async (method: string, body?: unknown, qs = "") => {
      setErr("");
      const res = await fetch(`/api/cal/${kind}${qs}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json.error ?? "Save failed");
        throw new Error(json.error);
      }
      return json;
    },
    [kind],
  );

  const add = useCallback(
    async (fields: Record<string, unknown>) => {
      const row = (await api("POST", fields)) as CalRecord;
      setRows((rs) => [...(rs ?? []).filter((r) => r.id !== row.id), row]);
      return row;
    },
    [api],
  );
  const edit = useCallback((id: string, patch: Record<string, unknown>) => setRows((rs) => rs?.map((r) => (r.id === id ? ({ ...r, ...patch } as CalRecord) : r)) ?? rs), []);
  const save = useCallback((id: string, patch: Record<string, unknown>) => api("PATCH", { id, ...patch }).catch(() => void load()), [api, load]);
  const change = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      edit(id, patch);
      void save(id, patch);
    },
    [edit, save],
  );
  const remove = useCallback(
    async (id: string) => {
      await api("DELETE", undefined, `?id=${encodeURIComponent(id)}`);
      setRows((rs) => rs?.filter((r) => r.id !== id) ?? rs);
    },
    [api],
  );
  return { rows, err, add, edit, save, change, remove, reload: load };
}

/** Who is signed in. Local development has no sign-in: everything is allowed there. */
export function useMe() {
  const [me, setMe] = useState<{ loaded: boolean; role: string | null }>({ loaded: false, role: null });
  useEffect(() => {
    fetch("/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setMe({ loaded: true, role: j?.role ?? null }))
      .catch(() => setMe({ loaded: true, role: null }));
  }, []);
  return { isAdmin: me.loaded && (me.role === null || me.role === "admin"), canEdit: me.loaded && me.role !== "viewer" };
}

/* ------------------------------------------------------------------ look */

export type Tone = "green" | "amber" | "blue" | "pink" | "violet" | "orange" | "red" | "gray";
export const TONE: Record<Tone, string> = {
  green: "bg-[#b7ecc7] text-[#14532d]",
  amber: "bg-[#ffe9a0] text-[#6b4a00]",
  blue: "bg-[#c6dcff] text-[#12347a]",
  pink: "bg-[#ffd0e4] text-[#7a1745]",
  violet: "bg-[#e0d0ff] text-[#42207a]",
  orange: "bg-[#ffd9b3] text-[#7a3a00]",
  red: "bg-[#ffc9c2] text-[#7a1a10]",
  gray: "bg-surface-2 text-ink",
};

const STATUS_TONE: Record<string, Tone> = { Idea: "gray", Drafting: "blue", Planned: "green", "In design": "blue", "In review": "orange", Scheduled: "violet", Published: "amber", "No post": "gray" };
export const statusTone = (s: string): Tone => STATUS_TONE[s] ?? "gray";

const PLATFORM_TONE: Record<string, Tone> = { LinkedIn: "blue", Instagram: "pink", Facebook: "violet", Meta: "pink", YouTube: "red", "WhatsApp channel": "green" };
export const platformTone = (p: string): Tone => PLATFORM_TONE[p] ?? "orange";

export function Pill({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-block rounded-full px-2.5 py-0.5 text-[11.5px] font-bold leading-5", TONE[tone], className)}>{children}</span>;
}

export const weekdayLong = (k: string) => (k ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" }) : "");
export const fmtDay = (k: string) => (k ? new Date(`${k}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" }).replace(/ /g, "-") : "");
export const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/* ------------------------------------------------------------------ view switch (shared by every calendar) */

export type View = "sheet" | "month";
const VIEW_KEY = "tritorc_calendar_view";

/** Sheet or month view; the choice is remembered and applies to all calendars. */
export function useView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>("sheet");
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "month") setView("month");
    } catch {
      /* ignore */
    }
  }, []);
  const set = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignore */
    }
  };
  return [view, set];
}

export function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const opt = (v: View, label: string, icon: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === v}
      onClick={() => onChange(v)}
      className={cn("flex h-full items-center gap-1.5 px-3 text-[13px] font-semibold", view === v ? "bg-brand text-white" : "text-muted hover:text-ink")}
    >
      {icon} {label}
    </button>
  );
  return (
    <div role="tablist" aria-label="Calendar view" className="flex h-8 overflow-hidden rounded-[4px] border-2 border-ink bg-surface">
      {opt("sheet", "Sheet", <Table2 className="size-4" />)}
      {opt("month", "Month", <CalendarDays className="size-4" />)}
    </div>
  );
}

export function MonthNav({ cursor, onChange, today }: { cursor: Date; onChange: (d: Date) => void; today: Date }) {
  const shift = (n: number) => onChange(new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + n, 1)));
  const label = cursor.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" onClick={() => shift(-1)} aria-label="Previous month">
        <ChevronLeft className="size-4" />
      </Button>
      <span className="min-w-36 text-center text-[13px] font-bold">{label}</span>
      <Button size="sm" onClick={() => shift(1)} aria-label="Next month">
        <ChevronRight className="size-4" />
      </Button>
      <Button size="sm" variant="ghost" onClick={() => onChange(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)))}>
        Today
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ month grid */

export interface MonthItem {
  id: string;
  date: string;
  label: string;
  tone: Tone;
  title?: string;
  onClick?: () => void;
  /** shows a small delete (×) on the item; the page asks before deleting */
  onDelete?: () => void;
}

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthGrid({ cursor, items, today, onAdd, empty }: { cursor: Date; items: MonthItem[]; today: string; onAdd?: (date: string) => void; empty?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const y = cursor.getUTCFullYear();
  const m = cursor.getUTCMonth();
  const lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const cells = Math.ceil((lead + days) / 7) * 7;
  const byDay = useMemo(() => {
    const map = new Map<string, MonthItem[]>();
    for (const it of items) map.set(it.date, [...(map.get(it.date) ?? []), it]);
    return map;
  }, [items]);
  const inMonth = items.length;

  return (
    <div className="overflow-hidden rounded-xl border-2 border-ink bg-surface shadow-[var(--shadow)]">
      <div className="grid grid-cols-7 border-b-2 border-ink bg-brand text-center text-[12px] font-bold text-white">
        {DOW.map((d) => (
          <div key={d} className="px-1 py-2">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {Array.from({ length: cells }).map((_, i) => {
          const day = i - lead + 1;
          const valid = day >= 1 && day <= days;
          const date = valid ? `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}` : "";
          const list = date ? (byDay.get(date) ?? []) : [];
          const shown = open === date ? list : list.slice(0, 3);
          const weekend = i % 7 >= 5;
          return (
            <div key={i} className={cn("group min-h-[104px] border-b border-r border-line p-1.5", !valid && "bg-surface-2/60", valid && weekend && "bg-surface-2/40", date === today && "bg-brand-soft/60 ring-2 ring-inset ring-brand")}>
              {valid && (
                <>
                  <div className="mb-1 flex items-center justify-between">
                    <span className={cn("grid size-6 place-items-center rounded-full text-[12px] font-bold", date === today ? "bg-brand text-white" : "text-muted")}>{day}</span>
                    {onAdd && (
                      <button type="button" aria-label={`Add on ${date}`} onClick={() => onAdd(date)} className="rounded p-0.5 text-muted opacity-0 hover:bg-surface-2 hover:text-brand focus:opacity-100 group-hover:opacity-100">
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="space-y-1">
                    {shown.map((it) => {
                      const cls = cn("block w-full truncate rounded px-1.5 py-0.5 text-left text-[11.5px] font-semibold leading-4", TONE[it.tone], it.onClick && "hover:brightness-95", it.onDelete && "pr-5");
                      const chip = it.onClick ? (
                        <button type="button" title={it.title ?? it.label} onClick={it.onClick} className={cls}>
                          {it.label}
                        </button>
                      ) : (
                        <span title={it.title ?? it.label} className={cls}>
                          {it.label}
                        </span>
                      );
                      return it.onDelete ? (
                        <div key={it.id} className="relative">
                          {chip}
                          <button type="button" aria-label={`Delete ${it.label}`} title="Delete" onClick={it.onDelete} className="absolute right-0.5 top-1/2 grid size-4 -translate-y-1/2 place-items-center rounded-full bg-white/70 text-[#7a1a10] hover:bg-bad hover:text-white">
                            <X className="size-3" />
                          </button>
                        </div>
                      ) : (
                        <div key={it.id}>{chip}</div>
                      );
                    })}
                    {list.length > 3 && (
                      <button type="button" onClick={() => setOpen(open === date ? null : date)} className="px-1 text-[11px] font-bold text-brand hover:underline">
                        {open === date ? "Show less" : `+${list.length - 3} more`}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {!inMonth && empty && <p className="border-t border-line p-4 text-center text-sm text-muted">{empty}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ multi-select dropdown (platforms) */

export function MultiSelect({ value, options, onChange, label, disabled, compactLabel, labels, toneOf }: { value: string[]; options: string[]; onChange: (v: string[]) => void; label: string; disabled?: boolean; /** when given, the button shows this text instead of a pill per choice (for long lists, like countries) */ compactLabel?: (v: string[]) => string; /** text shown for a stored value (e.g. an account id shown as its page name) */ labels?: Record<string, string>; /** pill colour for a stored value (defaults to its platform colour) */ toneOf?: (v: string) => Tone }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (btn.current?.contains(t) || (t as HTMLElement).closest?.("[data-multiselect]")) return;
      setOpen(false);
    };
    // the list follows its button when the page scrolls or resizes (it only closes if the button leaves the screen);
    // scrolling inside the list itself changes nothing
    const follow = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.("[data-multiselect]")) return;
      const r = btn.current?.getBoundingClientRect();
      if (!r || r.bottom < 0 || r.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      setPos({ left: Math.min(r.left, window.innerWidth - 230), top: Math.min(r.bottom + 2, window.innerHeight - 260) });
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    const r = btn.current?.getBoundingClientRect();
    if (r) setPos({ left: Math.min(r.left, window.innerWidth - 230), top: Math.min(r.bottom + 2, window.innerHeight - 260) });
    setOpen((o) => !o);
  };
  const flip = (o: string) => onChange(value.includes(o) ? value.filter((x) => x !== o) : [...value, o]);
  const all = [...options, ...value.filter((v) => !options.includes(v))];

  return (
    <>
      <button ref={btn} type="button" aria-label={label} aria-expanded={open} disabled={disabled} onClick={toggle} className="flex min-h-9 w-full items-center justify-center gap-1 px-2 py-1 text-[13px] hover:bg-brand-soft/60 focus:bg-brand-soft/60 focus:outline-none">
        {compactLabel ? (
          <span className="font-semibold">{compactLabel(value)}</span>
        ) : value.length ? (
          <span className="flex flex-wrap justify-center gap-1">
            {value.map((v) => (
              <Pill key={v} tone={toneOf ? toneOf(v) : platformTone(v)}>
                {labels?.[v] ?? v}
              </Pill>
            ))}
          </span>
        ) : (
          <span className="text-muted">Choose…</span>
        )}
        {!disabled && <ChevronDown className="size-3.5 shrink-0 text-muted" />}
      </button>
      {open &&
        createPortal(
          <div data-multiselect style={{ left: pos.left, top: pos.top }} className="fixed z-50 max-h-64 w-56 overflow-y-auto overscroll-contain rounded-xl border-2 border-ink bg-surface p-1.5 shadow-[var(--shadow)]">
            {all.map((o) => (
              <label key={o} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-surface-2">
                <input type="checkbox" checked={value.includes(o)} onChange={() => flip(o)} />
                <span>{labels?.[o] ?? o}</span>
              </label>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/* ------------------------------------------------------------------ sheet (the Excel-style view) */

export interface Column {
  key: string;
  label: string;
  width: string;
  type: "date" | "day" | "text" | "long" | "select" | "status" | "multi" | "link" | "static" | "action";
  options?: string[];
  /** text shown for a stored option value ("multi" columns), e.g. an account id shown as the page name */
  labels?: Record<string, string>;
  /** pill colour for a stored option value ("multi" columns) */
  toneOf?: (v: string) => Tone;
  placeholder?: string;
  align?: "left" | "center";
}

export interface SheetRow {
  id: string;
  values: Record<string, string | string[]>;
  /** read-only rows follow live data (published posts, public festivals) */
  readOnly?: boolean;
  badge?: string;
  onOpen?: () => void;
  /** column that opens the row (a post's drawer) */
  openKey?: string;
  tone?: Tone;
  /** columns that stay editable on a read-only row (e.g. the posting date of a public holiday) */
  editableKeys?: string[];
  /** button shown in an "action" column (e.g. add a festival to the planning calendar) */
  action?: { label: string; doneLabel?: string; done?: boolean; busy?: boolean; onClick: () => void };
}

const cell = "block w-full min-w-0 bg-transparent px-2 py-2 text-[13px] outline-none focus:bg-[#fff8c5] focus:text-[#111] focus:ring-2 focus:ring-inset focus:ring-brand";
const asText = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : (v ?? ""));

export function Sheet({
  cols,
  rows,
  onEdit,
  onCommit,
  onRemove,
  onRemoveMany,
  removeLabel,
  canEdit,
  loading,
  empty,
  addLabel,
  onAdd,
}: {
  cols: Column[];
  rows: SheetRow[];
  onEdit: (id: string, key: string, value: string | string[]) => void;
  onCommit: (id: string, key: string, value: string | string[]) => void;
  onRemove: (row: SheetRow) => void;
  /** when given, rows get a tick box and a "Delete selected" bar appears; the page asks once and removes them all */
  onRemoveMany?: (rows: SheetRow[]) => Promise<void> | void;
  removeLabel?: (row: SheetRow) => string;
  canEdit: boolean;
  loading?: boolean;
  empty: string;
  addLabel?: string;
  onAdd?: () => void;
}) {
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const pick = canEdit && !!onRemoveMany;
  // only rows still on screen count (a month change or a delete drops the rest)
  const chosen = rows.filter((r) => sel.has(r.id));
  const allOn = rows.length > 0 && chosen.length === rows.length;
  const flip = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const deleteChosen = async () => {
    if (!onRemoveMany || !chosen.length || deleting) return;
    setDeleting(true);
    try {
      await onRemoveMany(chosen);
    } finally {
      setSel(new Set());
      setDeleting(false);
    }
  };

  return (
    <>
      {pick && chosen.length > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b-2 border-ink bg-brand-soft px-3 py-2 text-[13px]">
          <span className="font-bold">{chosen.length} selected</span>
          <button type="button" disabled={deleting} onClick={() => void deleteChosen()} className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border-2 border-ink bg-bad px-2.5 font-bold text-white shadow-[2px_2px_0_var(--ink)] disabled:opacity-60">
            <Trash2 className="size-4" /> {deleting ? "Deleting…" : `Delete ${chosen.length} selected`}
          </button>
          {!allOn && rows.length > 1 && (
            <button type="button" onClick={() => setSel(new Set(rows.map((r) => r.id)))} className="font-semibold text-brand hover:underline">
              Select all {rows.length}
            </button>
          )}
          <button type="button" onClick={() => setSel(new Set())} className="font-semibold text-muted hover:text-ink hover:underline">
            Clear
          </button>
        </div>
      )}
    <div className="max-h-[68vh] overflow-auto">
      <table className="w-max min-w-full border-collapse text-center">
        <thead className="sticky top-0 z-10">
          <tr className="bg-brand text-[12.5px] font-bold text-white">
            <th className={cn("sticky left-0 z-20 border border-white/25 bg-brand", pick ? "w-16" : "w-10")}>
              {pick && rows.length > 0 && (
                <input type="checkbox" aria-label="Select all rows" title="Select all rows to delete several at once" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map((r) => r.id)))} className="size-4 cursor-pointer align-middle" />
              )}
            </th>
            {cols.map((c) => (
              <th key={c.key} className={cn("border border-white/25 px-2 py-2.5", c.width)}>
                {c.label}
              </th>
            ))}
            <th className="sticky right-0 z-20 w-24 border border-white/25 bg-brand px-2 text-[12px]">{canEdit ? "Delete" : ""}</th>
          </tr>
        </thead>
        <tbody>
          {loading && (
            <tr>
              <td colSpan={cols.length + 2} className="p-6 text-sm text-muted">
                Loading…
              </td>
            </tr>
          )}
          {rows.map((r, idx) => (
            <tr key={r.id} className={cn("group odd:bg-surface even:bg-surface-2/50 hover:bg-brand-soft/50", sel.has(r.id) && "!bg-brand-soft")}>
              <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-[11px] font-semibold text-muted">
                {pick && <input type="checkbox" aria-label={`Select row ${idx + 1}`} checked={sel.has(r.id)} onChange={() => flip(r.id)} className="mr-1.5 size-4 cursor-pointer align-middle" />}
                {idx + 1}
              </td>
              {cols.map((c) => {
                const v = r.values[c.key];
                const editable = canEdit && (!r.readOnly || !!r.editableKeys?.includes(c.key)) && c.type !== "day" && c.type !== "static";
                const td = cn("border border-line p-0", c.align === "left" || c.type === "long" || c.type === "text" ? "text-left" : "text-center");
                if (c.type === "action") {
                  const a = r.action;
                  return (
                    <td key={c.key} className={td}>
                      {a && canEdit && (a.done ? (
                        <span className="block px-2 py-2 text-[12.5px] font-semibold text-good">✓ {a.doneLabel ?? "Added"}</span>
                      ) : (
                        <button type="button" disabled={a.busy} onClick={a.onClick} className="m-1 rounded-[4px] border-2 border-ink bg-surface px-2.5 py-1 text-[12.5px] font-bold hover:bg-brand hover:text-white disabled:opacity-50">
                          {a.busy ? "Adding…" : a.label}
                        </button>
                      ))}
                    </td>
                  );
                }
                if (c.type === "day") {
                  return (
                    <td key={c.key} className={td}>
                      <span className="block px-2 py-2 text-[13px]">{weekdayLong(asText(r.values.date))}</span>
                    </td>
                  );
                }
                if (!editable) {
                  let body: ReactNode = asText(v);
                  if (c.type === "date") body = fmtDay(asText(v));
                  else if (c.type === "status") body = asText(v) ? <Pill tone={r.tone ?? statusTone(asText(v))}>{asText(v)}</Pill> : null;
                  else if (c.type === "multi") body = (Array.isArray(v) ? v : []).map((p) => <Pill key={p} tone={c.toneOf ? c.toneOf(p) : platformTone(p)} className="m-0.5">{c.labels?.[p] ?? p}</Pill>);
                  else if (c.type === "link") body = asText(v) ? <a href={asText(v)} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">Link</a> : null;
                  else if (c.key === r.openKey && r.onOpen) body = <button type="button" onClick={r.onOpen} className="max-w-[26rem] truncate text-left hover:text-brand hover:underline" title={asText(v)}>{asText(v) || "(no caption)"}</button>;
                  return (
                    <td key={c.key} className={td}>
                      <span className="flex items-center justify-center gap-1.5 px-2 py-2 text-[13px] [&:has(button)]:justify-start">
                        {c.key === cols[2]?.key && r.badge && <span className="rounded-sm border border-ink px-1 text-[10px] font-bold uppercase">{r.badge}</span>}
                        {body}
                      </span>
                    </td>
                  );
                }
                if (c.type === "multi") {
                  return (
                    <td key={c.key} className={td}>
                      <MultiSelect label={c.label} options={c.options ?? []} labels={c.labels} toneOf={c.toneOf} value={Array.isArray(v) ? v : []} onChange={(nv) => onCommit(r.id, c.key, nv)} />
                    </td>
                  );
                }
                if (c.type === "select" || c.type === "status") {
                  const cur = asText(v);
                  const opts = c.options ?? [];
                  return (
                    <td key={c.key} className={td}>
                      <select aria-label={c.label} className={cn(cell, "cursor-pointer text-center font-semibold", c.type === "status" && cur && TONE[r.tone ?? statusTone(cur)])} value={cur} onChange={(e) => onCommit(r.id, c.key, e.target.value)}>
                        <option value="">Choose…</option>
                        {(opts.includes(cur) || !cur ? opts : [...opts, cur]).map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </td>
                  );
                }
                if (c.type === "date") {
                  return (
                    <td key={c.key} className={td}>
                      <input type="date" aria-label={c.label} className={cn(cell, "text-center")} value={asText(v)} onChange={(e) => onEdit(r.id, c.key, e.target.value)} onBlur={(e) => onCommit(r.id, c.key, e.target.value)} />
                    </td>
                  );
                }
                if (c.type === "long") {
                  return (
                    <td key={c.key} className={td}>
                      <textarea rows={1} aria-label={c.label} placeholder={c.placeholder} className={cn(cell, "min-h-9 resize-y")} value={asText(v)} onChange={(e) => onEdit(r.id, c.key, e.target.value)} onBlur={(e) => onCommit(r.id, c.key, e.target.value)} />
                    </td>
                  );
                }
                return (
                  <td key={c.key} className={td}>
                    <input aria-label={c.label} placeholder={c.placeholder ?? (c.type === "link" ? "https://…" : "")} className={cn(cell, c.align === "left" || c.type === "text" ? "" : "text-center")} value={asText(v)} onChange={(e) => onEdit(r.id, c.key, e.target.value)} onBlur={(e) => onCommit(r.id, c.key, e.target.value)} />
                  </td>
                );
              })}
              <td className="sticky right-0 z-[1] border border-line bg-surface p-0 text-center">
                {canEdit && (
                  <button type="button" aria-label={removeLabel?.(r) ?? "Delete row"} title={removeLabel?.(r) ?? "Delete row"} onClick={() => onRemove(r)} className="m-1 inline-flex items-center gap-1 rounded-[4px] border border-bad/40 px-2 py-1 text-[12px] font-semibold text-bad hover:bg-bad hover:text-white">
                    <Trash2 className="size-3.5" /> Delete
                  </button>
                )}
              </td>
            </tr>
          ))}
          {!loading && !rows.length && (
            <tr>
              <td colSpan={cols.length + 2} className="p-8 text-sm text-muted">
                {empty}
              </td>
            </tr>
          )}
          {onAdd && canEdit && (
            <tr>
              <td className="sticky left-0 border border-line bg-surface-2" />
              <td colSpan={cols.length + 1} className="border border-line p-0 text-left">
                <button type="button" onClick={onAdd} className="w-full px-3 py-2.5 text-left text-[13px] font-semibold text-muted hover:bg-surface-2 hover:text-brand">
                  + {addLabel ?? "Add row"}
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    </>
  );
}

/** Tabs along the bottom, like a spreadsheet. */
export function SheetTabs({ names, active, counts, onPick, extra }: { names: string[]; active: string; counts: Map<string, number>; onPick: (n: string) => void; extra?: ReactNode }) {
  return (
    <div role="tablist" aria-label="Sheets" className="flex items-stretch overflow-x-auto border-t-2 border-ink bg-surface-2">
      {names.map((name) => {
        const on = active === name;
        const n = counts.get(name) ?? 0;
        return (
          <button
            key={name}
            role="tab"
            aria-selected={on}
            onClick={() => onPick(name)}
            className={cn("shrink-0 border-r border-line px-4 py-2.5 text-[13px]", on ? "bg-surface font-bold text-brand shadow-[inset_0_-3px_0_var(--brand)]" : "text-muted hover:bg-surface hover:text-ink")}
          >
            {name}
            {n > 0 && <span className="ml-1.5 text-[11px] text-muted">{n}</span>}
          </button>
        );
      })}
      {extra}
    </div>
  );
}

export const frame = "overflow-hidden rounded-xl border-2 border-ink bg-surface shadow-[var(--shadow)]";

/* ------------------------------------------------------------------ CSV import */

export type ImportField = { key: string; label: string; /** other header names accepted for this column */ aliases?: string[]; /** several values in one cell (comma, semicolon or + between them) */ multi?: boolean; /** turn the cell into a date (yyyy-mm-dd) */ date?: boolean; /** sample value for the template file */ example?: string };
type Rec = Record<string, string | string[]>;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const p2 = (n: number | string) => String(n).padStart(2, "0");

/** 2026-12-10, 10-12-2026, 10/12/26, 10-Dec-26 or 10 December 2026 all become 2026-12-10. Returns "" if it is not a date. */
export function toIsoDate(raw: string): string {
  const s = raw.trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${p2(m[2])}-${p2(m[3])}`;
  m = s.match(/^(\d{1,2})[-/.\s]+(\d{1,2})[-/.\s]+(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${p2(m[2])}-${p2(m[1])}`;
  m = s.match(/^(\d{1,2})[-/.\s]+([A-Za-z]{3,})[-/.,\s]+(\d{2,4})$/);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${p2(mo + 1)}-${p2(m[1])}`;
  }
  return "";
}

/** Import rows from a CSV file (the same columns the CSV button exports). `onRows` saves them; the message shows how many went in. */
export function ImportCsv({ fields, onRows, disabled, label = "Import CSV", notesKey, templateName = "calendar" }: { fields: ImportField[]; onRows: (rows: Rec[]) => Promise<void>; disabled?: boolean; label?: string; /** field that receives the content of columns we do not know, so nothing is lost */ notesKey?: string; templateName?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      if (/\.xlsx?$/i.test(file.name)) throw new Error("Save the sheet as CSV first (File > Save as > CSV), then import it.");
      const { parseCsv } = await import("@/lib/csv");
      const table = parseCsv(await file.text());
      if (!table.length) throw new Error("The file is empty.");
      const heads = table[0].map(norm);
      const at = new Map<string, number>();
      const taken = new Set<number>();
      const claim = (f: ImportField, i: number) => {
        at.set(f.key, i);
        taken.add(i);
      };
      // exact header names first, then headers that contain (or are contained in) a known name
      for (const f of fields) {
        const names = [f.label, f.key, ...(f.aliases ?? [])].map(norm);
        const i = heads.findIndex((h, k) => !taken.has(k) && names.includes(h));
        if (i >= 0) claim(f, i);
      }
      for (const f of fields) {
        if (at.has(f.key)) continue;
        const names = [f.label, f.key, ...(f.aliases ?? [])].map(norm).filter((n) => n.length > 2);
        const i = heads.findIndex((h, k) => h.length > 2 && !taken.has(k) && names.some((n) => h.includes(n) || n.includes(h)));
        if (i >= 0) claim(f, i);
      }
      // no header we recognise: treat the file as having no header line and read the columns in template order
      let body = table.slice(1);
      let headerless = false;
      if (!at.size) {
        headerless = true;
        body = table;
        fields.forEach((f, i) => i < table[0].length && claim(f, i));
      }
      const extraCols = table[0].map((_, i) => i).filter((i) => !taken.has(i) && table[0][i].trim());
      const notes = notesKey ? fields.find((f) => f.key === notesKey) : undefined;
      const out: Rec[] = [];
      let badDates = 0;
      for (const line of body) {
        const rec: Rec = {};
        for (const f of fields) {
          const i = at.get(f.key);
          const raw = i === undefined ? "" : (line[i] ?? "").trim().replace(/^'(?=[=+\-@])/, "");
          if (f.date) {
            const d = raw ? toIsoDate(raw) : "";
            if (raw && !d) badDates++;
            rec[f.key] = d;
          } else rec[f.key] = f.multi ? raw.split(/[,;+|]/).map((x) => x.trim()).filter(Boolean) : raw;
        }
        if (notes && !headerless) {
          const extra = extraCols.map((i) => ((line[i] ?? "").trim() ? `${table[0][i].trim()}: ${(line[i] ?? "").trim()}` : "")).filter(Boolean);
          if (extra.length) rec[notes.key] = [rec[notes.key], ...extra].filter(Boolean).join(" | ");
        }
        if (Object.values(rec).some((v) => (Array.isArray(v) ? v.length : v))) out.push(rec);
      }
      if (!out.length) throw new Error("No usable rows found.");
      await onRows(out);
      const extraNames = headerless ? [] : extraCols.map((i) => table[0][i].trim());
      const missing = headerless ? [] : fields.filter((f) => !at.has(f.key)).map((f) => f.label);
      setMsg({
        ok: true,
        text: `Imported ${out.length} row${out.length === 1 ? "" : "s"}.${headerless ? " No header line was recognised, so columns were read in template order." : ""}${badDates ? ` ${badDates} date${badDates === 1 ? "" : "s"} could not be read and were left blank.` : ""}${extraNames.length ? (notes ? ` Extra columns saved into ${notes.label}: ` : " Ignored columns: ") + extraNames.join(", ") + "." : ""}${missing.length ? ` Not in the file (left empty): ${missing.join(", ")}.` : ""}`,
      });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error && e.message ? e.message : "Import failed." });
    } finally {
      setBusy(false);
    }
  };

  const template = async () => {
    const { downloadCsv, toCsv } = await import("@/lib/csv");
    downloadCsv(`tritorc-${templateName}-template.csv`, toCsv(fields.map((f) => f.label), [fields.map((f) => f.example ?? "")]));
  };

  return (
    <>
      <button type="button" onClick={() => void template()} title="Download a CSV with the columns this calendar expects" className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold shadow-[2px_2px_0_var(--ink)] hover:-translate-x-px hover:-translate-y-px">
        <Download className="size-4" /> Template
      </button>
      <label className={cn("inline-flex h-8 items-center gap-1.5 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold shadow-[2px_2px_0_var(--ink)]", disabled || busy ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:-translate-x-px hover:-translate-y-px")}>
        <Upload className="size-4" /> {busy ? "Importing…" : label}
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={disabled || busy}
          className="sr-only"
          onChange={(e) => {
            void run(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      {msg && (
        <div role="status" className={cn("fixed bottom-4 right-4 z-50 max-w-sm rounded-[4px] border-2 border-ink px-3 py-2 text-[13px] text-[#111] shadow-[var(--shadow)]", msg.ok ? "bg-[#8fe5b0]" : "bg-[#ffb4ab]")}>
          {msg.text}{" "}
          <button type="button" onClick={() => setMsg(null)} className="ml-1 text-xs font-bold underline">
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}
