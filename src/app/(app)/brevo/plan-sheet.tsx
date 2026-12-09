"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownAZ, Download, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui";
import { ImportCsv } from "@/components/cal-ui";
import { cn } from "@/lib/cn";
import { downloadCsv, toCsv } from "@/lib/csv";
import { PLAN_STATUSES, PLAN_TYPES, type BrevoPlanRow } from "@/lib/brevo-plan";
import type { BrevoCampaign } from "@/lib/server/brevo-api";

const COLS: { key: keyof BrevoPlanRow | "inBrevo"; label: string; width: string }[] = [
  { key: "date", label: "Send date", width: "w-36" },
  { key: "time", label: "Send time", width: "w-28" },
  { key: "name", label: "Campaign name", width: "w-64" },
  { key: "subject", label: "Subject line", width: "w-72" },
  { key: "audience", label: "Audience (list / segment)", width: "w-56" },
  { key: "type", label: "Type", width: "w-36" },
  { key: "owner", label: "Owner", width: "w-36" },
  { key: "status", label: "Status", width: "w-40" },
  { key: "campaignId", label: "Brevo campaign #", width: "w-32" },
  { key: "inBrevo", label: "In Brevo now", width: "w-56" },
  { key: "notes", label: "Notes", width: "w-72" },
];
const STATUS_TINT: Record<string, string> = {
  Idea: "bg-[#e5e5e5] text-[#111]",
  Drafting: "bg-[#ffe9a8] text-[#111]",
  "In review": "bg-[#bfdcff] text-[#111]",
  Approved: "bg-[#c9f0d4] text-[#111]",
  "Scheduled in Brevo": "bg-[#d9ccff] text-[#111]",
  Sent: "bg-[#8fe5b0] text-[#111]",
  Cancelled: "bg-[#ffb4ab] text-[#111]",
};
const cell =
  "block w-full min-w-0 bg-transparent px-2 py-1.5 text-[13px] outline-none focus:bg-[#fff8c5] focus:text-[#111] focus:ring-2 focus:ring-inset focus:ring-brand";
const letter = (i: number) => String.fromCharCode(65 + i);
const fmt = (d: string) => (d ? d.slice(0, 10).split("-").reverse().join("-") : "");

/** Rows of any older type (Newsletter, Follow-up...) stay visible under Promotional. */
const inSheet = (r: { type: string }, sheet: string) => (sheet === PLAN_TYPES[0] ? r.type !== PLAN_TYPES[1] : r.type === sheet);

export function BrevoPlanSheet({ listNames, campaigns }: { listNames: string[]; campaigns: BrevoCampaign[] }) {
  const [rows, setRows] = useState<BrevoPlanRow[] | null>(null);
  const [sheet, setSheet] = useState(PLAN_TYPES[0]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/brevo/plan", { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setRows(j);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : "Could not load the planning calendar.");
      setRows([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const api = async (method: string, body?: unknown, qs = "") => {
    setErr("");
    const res = await fetch(`/api/brevo/plan${qs}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    if (!res.ok) {
      setErr(json.error ?? "Save failed");
      throw new Error(json.error);
    }
    return json;
  };

  const edit = (id: string, patch: Partial<BrevoPlanRow>) => setRows((rs) => rs?.map((r) => (r.id === id ? { ...r, ...patch } : r)) ?? rs);
  const save = (id: string, patch: Partial<BrevoPlanRow>) => api("PATCH", { id, ...patch }).catch(() => void load());
  const change = (id: string, patch: Partial<BrevoPlanRow>) => {
    edit(id, patch);
    void save(id, patch);
  };
  const add = async () => {
    const row = await api("POST", { status: PLAN_STATUSES[0], type: sheet });
    setRows((rs) => [...(rs ?? []), row]);
  };
  const remove = async (r: BrevoPlanRow) => {
    if (!confirm(`Delete this row${r.name ? `: "${r.name.slice(0, 40)}"` : ""}?`)) return;
    await api("DELETE", undefined, `?id=${r.id}`);
    setRows((rs) => rs?.filter((x) => x.id !== r.id) ?? rs);
  };
  const sortByDate = () => setRows((rs) => (rs ? [...rs].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.time.localeCompare(b.time)) : rs));

  /** what Brevo itself says about the campaign number typed in the row */
  const inBrevo = (id: string) => {
    const c = campaigns.find((x) => String(x.id) === id.trim().replace(/^#/, ""));
    if (!c) return id.trim() ? "Not found in Brevo" : "";
    if (c.status === "sent") return `Sent ${fmt(c.date)} · ${c.sent.toLocaleString("en-IN")} sent · ${c.delivered ? ((c.opens / c.delivered) * 100).toFixed(1) : "0"}% opened`;
    return `${c.status === "queued" ? "Scheduled" : c.status[0].toUpperCase() + c.status.slice(1)}${c.date ? " for " + fmt(c.date) : ""}`;
  };

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    PLAN_TYPES.forEach((s) => m.set(s, rows?.filter((r) => inSheet(r, s)).length ?? 0));
    return m;
  }, [rows]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) => inSheet(r, sheet) && (!needle || [r.name, r.subject, r.audience, r.owner, r.notes, r.type].join(" ").toLowerCase().includes(needle)),
    );
  }, [rows, sheet, q]);

  const exportCsv = () =>
    downloadCsv(
      `tritorc-brevo-plan-${sheet.toLowerCase().replace(/\s+/g, "-")}.csv`,
      toCsv(
        COLS.filter((c) => c.key !== "inBrevo").map((c) => c.label),
        shown.map((r) => COLS.filter((c) => c.key !== "inBrevo").map((c) => r[c.key as keyof BrevoPlanRow])),
      ),
    );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search the plan"
          aria-label="Search the plan"
          className="h-8 w-48 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold outline-none focus:border-brand"
        />
        <Button size="sm" onClick={sortByDate}>
          <ArrowDownAZ className="size-4" /> Sort by date
        </Button>
        <ImportCsv
          templateName="brevo-plan"
          notesKey="notes"
          fields={[
            { key: "date", label: "Send date", aliases: ["Date"], date: true, example: "2026-12-12" },
            { key: "time", label: "Send time", aliases: ["Time"], example: "10:30" },
            { key: "name", label: "Campaign name", aliases: ["Name", "Campaign"], example: "December product update" },
            { key: "subject", label: "Subject line", aliases: ["Subject"], example: "What is new at Tritorc" },
            { key: "audience", label: "Audience (list / segment)", aliases: ["Audience", "List"], example: "All customers" },
            { key: "type", label: "Type", example: "Promotional" },
            { key: "owner", label: "Owner", example: "Rahul" },
            { key: "status", label: "Status", example: "Idea" },
            { key: "campaignId", label: "Brevo campaign #", aliases: ["Campaign id", "Brevo id"], example: "" },
            { key: "notes", label: "Notes", example: "" },
          ]}
          onRows={async (list) => {
            for (const r of list) {
              const type = PLAN_TYPES.includes(String(r.type)) ? String(r.type) : sheet;
              const row = await api("POST", { ...r, type, status: PLAN_STATUSES.includes(String(r.status)) ? r.status : PLAN_STATUSES[0] });
              setRows((rs) => [...(rs ?? []), row]);
            }
          }}
        />
        <Button size="sm" onClick={exportCsv} disabled={!shown.length}>
          <Download className="size-4" /> CSV
        </Button>
        <Button size="sm" variant="primary" onClick={() => void add()}>
          <Plus className="size-4" /> Add row
        </Button>
      </div>
      {err && (
        <p role="alert" className="mb-3 text-sm text-bad">
          {err}
        </p>
      )}

      <div className="overflow-hidden rounded-[4px] border-2 border-ink bg-surface shadow-[var(--shadow)]">
        <div className="max-h-[68vh] overflow-auto">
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
              <tr className="bg-surface-2 text-[12px] font-bold">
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
              {shown.map((r, idx) => (
                <tr key={r.id} className="group odd:bg-surface even:bg-surface-2/30 hover:bg-brand-soft/50">
                  <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-center text-[11px] font-semibold text-muted">{idx + 1}</td>
                  <td className="border border-line p-0">
                    <input type="date" aria-label="Send date" className={cell} value={r.date} onChange={(e) => edit(r.id, { date: e.target.value })} onBlur={(e) => void save(r.id, { date: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <input type="time" aria-label="Send time" className={cell} value={r.time} onChange={(e) => edit(r.id, { time: e.target.value })} onBlur={(e) => void save(r.id, { time: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <textarea rows={1} aria-label="Campaign name" className={cn(cell, "min-h-8 resize-y")} value={r.name} onChange={(e) => edit(r.id, { name: e.target.value })} onBlur={(e) => void save(r.id, { name: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <textarea rows={1} aria-label="Subject line" className={cn(cell, "min-h-8 resize-y")} value={r.subject} onChange={(e) => edit(r.id, { subject: e.target.value })} onBlur={(e) => void save(r.id, { subject: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <input aria-label="Audience" list="brevo-plan-lists" className={cell} value={r.audience} onChange={(e) => edit(r.id, { audience: e.target.value })} onBlur={(e) => void save(r.id, { audience: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <select aria-label="Type" className={cell} value={r.type} onChange={(e) => change(r.id, { type: e.target.value })}>
                      <option value="">Choose…</option>
                      {(PLAN_TYPES.includes(r.type) || !r.type ? PLAN_TYPES : [...PLAN_TYPES, r.type]).map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </td>
                  <td className="border border-line p-0">
                    <input aria-label="Owner" className={cell} value={r.owner} onChange={(e) => edit(r.id, { owner: e.target.value })} onBlur={(e) => void save(r.id, { owner: e.target.value })} />
                  </td>
                  <td className={cn("border border-line p-0", STATUS_TINT[r.status])}>
                    <select aria-label="Status" className={cn(cell, "font-semibold")} value={r.status} onChange={(e) => change(r.id, { status: e.target.value })}>
                      {PLAN_STATUSES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="border border-line p-0">
                    <input aria-label="Brevo campaign number" inputMode="numeric" className={cell} value={r.campaignId} onChange={(e) => edit(r.id, { campaignId: e.target.value })} onBlur={(e) => void save(r.id, { campaignId: e.target.value })} />
                  </td>
                  <td className="border border-line p-0">
                    <span className="block truncate px-2 py-1.5 text-[13px] text-muted" title={inBrevo(r.campaignId)}>
                      {inBrevo(r.campaignId)}
                    </span>
                  </td>
                  <td className="border border-line p-0">
                    <textarea rows={1} aria-label="Notes" className={cn(cell, "min-h-8 resize-y")} value={r.notes} onChange={(e) => edit(r.id, { notes: e.target.value })} onBlur={(e) => void save(r.id, { notes: e.target.value })} />
                  </td>
                  <td className="border border-line p-0 text-center">
                    <button type="button" aria-label="Delete row" onClick={() => void remove(r)} className="p-1.5 text-muted opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100">
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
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
                    + Add row{` (${sheet})`}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div role="tablist" aria-label="Plan type" className="flex overflow-x-auto border-t-2 border-ink bg-surface-2">
          {PLAN_TYPES.map((name) => {
            const on = sheet === name;
            const n = counts.get(name) ?? 0;
            return (
              <button
                key={name}
                role="tab"
                aria-selected={on}
                onClick={() => setSheet(name)}
                className={cn("shrink-0 border-r border-line px-4 py-2 text-[13px]", on ? "bg-surface font-bold text-brand shadow-[inset_0_-3px_0_var(--brand)]" : "text-muted hover:bg-surface hover:text-ink")}
              >
                {name}
                {n > 0 && <span className="ml-1.5 text-[11px] text-muted">{n}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <datalist id="brevo-plan-lists">
        {listNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <p className="mt-3 text-xs text-muted">
        Plan each email send here, then change its status as it moves along. Type the Brevo campaign number (the # in Brevo&apos;s campaign list) once the email exists there, and the &quot;In Brevo now&quot; column shows whether it is scheduled or sent and how it performed. The audience list suggests your Brevo lists. Changes save as you leave a cell and are shared with the team when the shared database is connected.
      </p>
    </>
  );
}
