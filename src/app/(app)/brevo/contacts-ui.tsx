"use client";

import { useEffect, useState } from "react";
import { Download, Eye, EyeOff, RefreshCw, X } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty } from "@/components/ui";
import { cn } from "@/lib/cn";
import { VERDICT_LABEL, type CohortRow, type CohortsReport, type CohortVerdict, type ContactDetail, type ContactRow, type ContactsPage } from "@/lib/brevo-contacts-types";
import { fmtDate, fmtNum, fmtPct, fmtTime, Notice } from "./readiness-ui";

const inputCls = "h-8 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold outline-none focus:border-brand";
const selectCls = "h-8 min-w-0 max-w-[16rem] rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold";

/** Opening the Contacts tab from a cohort: which list or folder to start on. */
export interface ContactsFocus {
  list?: number;
  folder?: number;
  label: string;
}

// ---------- Contacts ----------

interface Applied {
  list: string;
  folder: string;
  blocked: string;
  missing: string;
  q: string;
  from: string;
  to: string;
}

function toQuery(a: Applied, extra: Record<string, string | number>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(a)) if (v) q.set(k, v);
  for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
  return q.toString();
}

export function ContactsTab({ focus }: { focus: ContactsFocus | null }) {
  const [draft, setDraft] = useState<Applied>({ list: focus?.list ? String(focus.list) : "", folder: focus?.folder ? String(focus.folder) : "", blocked: "", missing: "", q: "", from: "", to: "" });
  const [applied, setApplied] = useState<Applied>(draft);
  const [offset, setOffset] = useState(0);
  const [back, setBack] = useState<number[]>([]);
  const [reveal, setReveal] = useState(false); // not persisted: off again on every visit
  const [res, setRes] = useState<{ key: string; page?: ContactsPage; error?: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [exportMsg, setExportMsg] = useState("");
  const [rowError, setRowError] = useState("");

  // one request per combination of filters, page and reveal; the previous page stays on screen while the next one loads
  const reqKey = JSON.stringify([applied, offset, reveal, tick]);
  useEffect(() => {
    let live = true;
    fetch(`/api/brevo/contacts?${toQuery(applied, { offset, size: 50, ...(reveal ? { reveal: 1 } : {}) })}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as ContactsPage & { error?: string };
        if (live) setRes(r.ok ? { key: reqKey, page: j, error: j.error } : { key: reqKey, error: j.error ?? "Failed" });
      })
      .catch((e: Error) => live && setRes({ key: reqKey, error: e.message || "Could not reach the dashboard server." }));
    return () => {
      live = false;
    };
  }, [applied, offset, reveal, reqKey]);
  const page = res?.page ?? null;
  const busy = res?.key !== reqKey;
  const error = rowError || (res?.key === reqKey ? (res.error ?? "") : "");
  const load = () => setTick((n) => n + 1);

  const apply = (next: Applied) => {
    setApplied(next);
    setOffset(0);
    setBack([]);
    setShown({});
  };
  const field = (k: keyof Applied, v: string) => setDraft((d) => ({ ...d, [k]: v, ...(k === "folder" ? { list: "" } : {}) }));
  const setAndApply = (k: keyof Applied, v: string) => {
    const next = { ...draft, [k]: v, ...(k === "folder" ? { list: "" } : {}) };
    setDraft(next);
    apply(next);
  };

  const revealRow = async (r: ContactRow) => {
    if (shown[r.id]) {
      setShown((m) => {
        const n = { ...m };
        delete n[r.id];
        return n;
      });
      return;
    }
    try {
      const res = await fetch(`/api/brevo/contacts/detail?id=${r.id}&reveal=1`, { cache: "no-store" });
      const j = (await res.json()) as ContactDetail & { error?: string };
      if (!res.ok) throw new Error(j.error ?? "Failed");
      setShown((s) => ({ ...s, [r.id]: j.email }));
    } catch (e) {
      setRowError(e instanceof Error ? e.message : "Failed");
    }
  };

  const exportCsv = async () => {
    setExportMsg("Preparing the file…");
    try {
      const res = await fetch(`/api/brevo/contacts/export?${toQuery(applied, reveal ? { reveal: 1 } : {})}`, { cache: "no-store" });
      if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? "Failed");
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `tritorc-brevo-contacts${reveal && page?.canReveal ? "" : "-masked"}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      setExportMsg(res.headers.get("X-Export-Note") ?? "");
    } catch (e) {
      setExportMsg(e instanceof Error ? e.message : "Export failed");
    }
  };

  if (!res) return <p className="py-8 text-center text-sm text-muted">Loading contacts from Brevo…</p>;
  if (page && !page.configured)
    return (
      <Notice tone="amber">
        <p className="font-bold">Brevo is not connected yet, so there are no contacts to show.</p>
        <p>Add BREVO_API_KEY to the dashboard&apos;s .env.local and restart it. The explorer only reads from Brevo.</p>
      </Notice>
    );
  if (!page) return <Notice tone="red">{error}</Notice>;

  const f = page.fields;
  const from = offset + 1;
  const to = offset + page.rows.length;
  const reasons = page.summary.blockedByReason.map((r) => `${fmtNum(r.count)} ${r.reason}`).join(", ");

  return (
    <div className="space-y-3">
      {focus && applied.list === String(focus.list ?? "") && applied.folder === String(focus.folder ?? "") && <Notice tone="blue">Showing the contacts of {focus.label}. Clear the list or folder filter to see everyone.</Notice>}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 rounded-2xl border border-line bg-surface p-3 shadow-[var(--shadow)]">
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          Search
          <input value={draft.q} onChange={(e) => field("q", e.target.value)} onKeyDown={(e) => e.key === "Enter" && apply(draft)} placeholder="Name, company or a full address" aria-label="Search contacts" className={cn(inputCls, "mt-1 block w-52 normal-case")} />
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          Folder
          <select value={draft.folder} onChange={(e) => setAndApply("folder", e.target.value)} className={cn(selectCls, "mt-1 block normal-case")}>
            <option value="">All folders</option>
            {page.folders.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          List
          <select value={draft.list} onChange={(e) => setAndApply("list", e.target.value)} className={cn(selectCls, "mt-1 block normal-case")}>
            <option value="">All lists</option>
            {page.lists
              .filter((l) => !draft.folder || String(l.folderId) === draft.folder)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({fmtNum(l.contacts)})
                </option>
              ))}
          </select>
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          Blocked
          <select value={draft.blocked} onChange={(e) => setAndApply("blocked", e.target.value)} className={cn(selectCls, "mt-1 block normal-case")}>
            <option value="">Any</option>
            <option value="yes">Blocked in Brevo</option>
            <option value="no">Not blocked</option>
          </select>
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          Missing
          <select value={draft.missing} onChange={(e) => setAndApply("missing", e.target.value)} className={cn(selectCls, "mt-1 block normal-case")}>
            <option value="">Nothing</option>
            <option value="any">Any field</option>
            {f.country && <option value="country">Country</option>}
            {f.industry && <option value="industry">Industry</option>}
            {f.company && <option value="company">Company</option>}
          </select>
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          Created from
          <input type="date" value={draft.from} onChange={(e) => field("from", e.target.value)} className={cn(inputCls, "mt-1 block normal-case")} />
        </label>
        <label className="text-[11px] font-bold uppercase tracking-wide text-muted">
          to
          <input type="date" value={draft.to} onChange={(e) => field("to", e.target.value)} className={cn(inputCls, "mt-1 block normal-case")} />
        </label>
        <Button size="sm" variant="primary" onClick={() => apply(draft)}>
          Apply
        </Button>
        <Button
          size="sm"
          onClick={() => {
            const clear = { list: "", folder: "", blocked: "", missing: "", q: "", from: "", to: "" };
            setDraft(clear);
            apply(clear);
          }}
        >
          <X className="size-3.5" /> Clear
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        <span className="font-semibold">
          {page.total != null ? `${fmtNum(page.total)} contacts match` : `${fmtNum(page.summary.contactsTotal)} contacts in Brevo`} · {page.summary.blockedTotal >= 2000 ? "at least " : ""}
          {fmtNum(page.summary.blockedTotal)} on Brevo&apos;s blocked list{reasons ? ` (${reasons})` : ""}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {page.canReveal ? (
            <label className="flex items-center gap-1.5 text-[12px] font-semibold">
              <input type="checkbox" checked={reveal} onChange={(e) => (setReveal(e.target.checked), setShown({}))} /> {reveal ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />} Show full emails
            </label>
          ) : (
            <span className="text-[12px] text-muted">Email addresses are hidden for view-only accounts.</span>
          )}
          <Button size="sm" onClick={() => void exportCsv()} title="At most 5,000 rows. Emails are masked unless you show them.">
            <Download className="size-4" /> CSV
          </Button>
          <Button size="sm" onClick={load} disabled={busy}>
            <RefreshCw className={cn("size-4", busy && "animate-spin")} /> Reload
          </Button>
        </span>
      </div>
      {exportMsg && <p className="text-[12px] text-muted">{exportMsg}</p>}
      {error && <Notice tone="red">{error}</Notice>}

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
        <table className="w-full min-w-[980px] border-collapse text-left text-[13px]">
          <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
            <tr>
              {["Contact", "Company", "Country", "Industry", "Lists", "Status", "Created", "Modified", "Missing"].map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.rows.map((r) => (
              <tr key={r.id} className="cursor-pointer border-t border-line align-top hover:bg-brand-soft/40" onClick={() => setOpen(r.id)}>
                <td className="px-3 py-2">
                  <p className="font-semibold">{r.name || "—"}</p>
                  <p className="flex items-center gap-1.5 text-[12px] text-muted">
                    <span className="break-all">{shown[r.id] ?? r.email}</span>
                    {page.canReveal && r.emailMasked && (
                      <button
                        type="button"
                        aria-label={shown[r.id] ? "Hide the address" : "Show the address"}
                        title={shown[r.id] ? "Hide the address" : "Show the address"}
                        onClick={(e) => (e.stopPropagation(), void revealRow(r))}
                        className="text-brand"
                      >
                        {shown[r.id] ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </button>
                    )}
                    {r.duplicate && (
                      <Badge tone="warn" className="ml-1" >
                        possible duplicate
                      </Badge>
                    )}
                  </p>
                </td>
                <td className="px-3 py-2">{r.company || <span className="text-muted">—</span>}</td>
                <td className="px-3 py-2">{r.country || <span className="text-muted">—</span>}</td>
                <td className="px-3 py-2">{r.industry || <span className="text-muted">—</span>}</td>
                <td className="max-w-[260px] px-3 py-2 text-[12px]">
                  {r.lists.slice(0, 2).map((l) => l.name).join(", ") || <span className="text-muted">none</span>}
                  {r.lists.length > 2 && <span className="text-muted"> +{r.lists.length - 2}</span>}
                </td>
                <td className="px-3 py-2">
                  {r.blocked ? (
                    <span title={r.blockedAt ? `Blocked on ${fmtDate(r.blockedAt)}` : undefined}>
                      <Badge tone="bad">Blocked</Badge>
                      {r.blockReason && <span className="mt-0.5 block text-[11px] text-muted">{r.blockReason}</span>}
                    </span>
                  ) : (
                    <Badge tone="good">Can be emailed</Badge>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-[12px] text-muted">{fmtDate(r.createdAt)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-[12px] text-muted">{fmtDate(r.modifiedAt)}</td>
                <td className="px-3 py-2 text-[12px]">{r.missing.length ? r.missing.map((m) => <Badge key={m} tone="warn" className="mr-1">{m}</Badge>) : <span className="text-muted">complete</span>}</td>
              </tr>
            ))}
            {!page.rows.length && (
              <tr>
                <td colSpan={9} className="p-8 text-center text-muted">
                  {page.scanCapped ? "No match in the rows read so far. Press Next to read further." : "No contacts match these filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        <Button size="sm" disabled={!back.length || busy} onClick={() => (setOffset(back[back.length - 1]), setBack(back.slice(0, -1)))}>
          ‹ Previous
        </Button>
        <span>{page.rows.length ? `Rows ${fmtNum(from)} to ${fmtNum(to)} of Brevo's order` : "No rows on this page"} · read {fmtNum(page.scanned)} from Brevo</span>
        <Button size="sm" disabled={page.nextOffset == null || busy} onClick={() => (setBack([...back, offset]), setOffset(page.nextOffset as number))}>
          Next ›
        </Button>
      </div>
      <p className="text-[12px] text-muted">
        {page.note} Newest contacts first. Possible duplicates are flagged within this page only (same address once case and a +tag are ignored) and never deleted. Blocked reasons come from Brevo&apos;s blocked list (its first 2,000 entries). Raw email addresses are only ever sent to administrators and editors who ask for them.
      </p>
      {!(f.country && f.industry && f.company) && (
        <p className="text-[12px] text-muted">
          Not checked, no such attribute in the Brevo account: {[!f.country && "country", !f.industry && "industry", !f.company && "company"].filter(Boolean).join(", ")}.
        </p>
      )}

      {open != null && <ContactPanel id={open} canReveal={page.canReveal} reveal={reveal} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ContactPanel({ id, canReveal, reveal, onClose }: { id: number; canReveal: boolean; reveal: boolean; onClose: () => void }) {
  const [d, setD] = useState<ContactDetail | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/brevo/contacts/detail?id=${id}${reveal && canReveal ? "&reveal=1" : ""}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Failed");
        if (live) setD(j as ContactDetail);
      })
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [id, canReveal, reveal]);
  const row = "flex justify-between gap-3 border-b border-line py-1 text-[13px]";
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-md overflow-y-auto border-l-2 border-ink bg-surface p-5 shadow-[var(--shadow)]">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{d?.name || "Contact"}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="p-1 hover:text-brand">
            <X className="size-5" />
          </button>
        </div>
        {err && <p className="mt-3 text-sm text-bad">{err}</p>}
        {!d && !err && <p className="mt-3 text-sm text-muted">Loading…</p>}
        {d && (
          <>
            <p className="break-all text-sm text-muted">{d.email}</p>
            <div className="mt-3">
              {[
                ["Company", d.company || "—"],
                ["Country", d.country || "—"],
                ["Industry", d.industry || "—"],
                ["Lists", d.lists.join(", ") || "none"],
                ["Created", fmtDate(d.createdAt)],
                ["Modified", fmtDate(d.modifiedAt)],
                ["Blocked in Brevo", d.blocked ? `yes${d.blockReason ? `: ${d.blockReason}` : ""}${d.blockedAt ? ` (${fmtDate(d.blockedAt)})` : ""}` : "no"],
              ].map(([k, v]) => (
                <div key={k} className={row}>
                  <span className="text-muted">{k}</span>
                  <span className="text-right font-semibold">{v}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[11px] font-bold uppercase tracking-wide text-muted">What Brevo recorded for this contact</p>
            {d.events.length ? (
              d.events.map((e) => (
                <div key={e.event} className={row}>
                  <span>{e.event}</span>
                  <span className="tabular-nums">
                    {fmtNum(e.count)} · last {fmtDate(e.last) || "—"}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-[13px] text-muted">No sends or events recorded.</p>
            )}
            {!!d.recentCampaigns.length && (
              <>
                <p className="mt-4 text-[11px] font-bold uppercase tracking-wide text-muted">Latest campaigns sent to them</p>
                {d.recentCampaigns.map((c) => (
                  <div key={c.id + c.sent} className={row}>
                    <span className="min-w-0 truncate">{c.name}</span>
                    <span className="text-muted">{fmtDate(c.sent)}</span>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </aside>
    </div>
  );
}

// ---------- Cohorts ----------

const VERDICT_TONE: Record<CohortVerdict, "good" | "warn" | "bad" | "neutral" | "brand"> = { healthy: "good", watch: "warn", clean: "bad", unmailed: "brand", nodata: "neutral", empty: "neutral" };

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-3 shadow-[var(--shadow)]">
      <p className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted">{label}</p>
      <p className="mt-1 text-[20px] font-extrabold leading-none">{value}</p>
      {sub && <p className="mt-1 text-[11.5px] leading-snug text-muted">{sub}</p>}
    </div>
  );
}

export function CohortsTab({ onOpen }: { onOpen: (f: ContactsFocus) => void }) {
  const [group, setGroup] = useState<"list" | "folder">("list");
  const [res, setRes] = useState<{ key: string; rep?: CohortsReport; error?: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [measuring, setMeasuring] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [q, setQ] = useState("");

  const reqKey = `${group}:${tick}`;
  useEffect(() => {
    let live = true;
    fetch(`/api/brevo/cohorts?group=${group}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as CohortsReport & { error?: string };
        if (live) setRes(r.ok ? { key: reqKey, rep: j, error: j.error } : { key: reqKey, error: j.error ?? "Failed" });
      })
      .catch((e: Error) => live && setRes({ key: reqKey, error: e.message || "Could not reach the dashboard server." }));
    return () => {
      live = false;
    };
  }, [group, reqKey]);
  const rep = res?.rep ?? null;
  const error = res?.error ?? "";
  const busy = res?.key !== reqKey;
  const load = async () => setTick((n) => n + 1);

  const measure = async (r: CohortRow): Promise<boolean> => {
    setMeasuring(r.key);
    try {
      const res = await fetch("/api/brevo/cohorts/measure", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: r.kind, id: r.id }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Failed");
      return true;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
      return false;
    } finally {
      setMeasuring(null);
    }
  };
  const measureOne = async (r: CohortRow) => {
    setMsg("");
    if (await measure(r)) await load();
  };
  const measureLargest = async () => {
    if (!rep) return;
    setMsg("");
    const todo = rep.rows.filter((r) => !r.quality && r.contacts > 0).sort((a, b) => b.contacts - a.contacts).slice(0, 10);
    for (const r of todo) if (!(await measure(r))) break;
    await load();
  };

  if (!res) return <p className="py-8 text-center text-sm text-muted">Loading cohorts…</p>;
  if (rep && !rep.configured)
    return (
      <Notice tone="amber">
        <p className="font-bold">Brevo is not connected yet, so there are no cohorts.</p>
        <p>Add BREVO_API_KEY to the dashboard&apos;s .env.local and restart it.</p>
      </Notice>
    );
  if (!rep) return <Notice tone="red">{error}</Notice>;
  if (rep.error) return <Notice tone="red">Brevo could not be read: {rep.error}</Notice>;

  const h = rep.health;
  const live = h.sampleSize - h.sampleBlocked;
  const needle = q.trim().toLowerCase();
  const rows = rep.rows.filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.folder.toLowerCase().includes(needle));
  const sampleMiss = live && (h.fields.country || h.fields.industry || h.fields.company) ? (h.missingAny / live) * 100 : null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Contacts in Brevo" value={fmtNum(h.contactsTotal)} sub={`${fmtNum(h.lists)} lists`} />
        <Tile label="Can be emailed (about)" value={fmtNum(h.eligibleApprox)} sub="all contacts less Brevo's blocked list" />
        <Tile label="Blocked" value={`${h.blockedTotal >= 2000 ? "≥ " : ""}${fmtNum(h.blockedTotal)}`} sub={h.blockedByReason.map((r) => `${fmtNum(r.count)} ${r.reason}`).join(", ") || "none"} />
        <Tile label="Missing a field" value={sampleMiss == null ? "n/a" : fmtPct(sampleMiss, 0)} sub={`newest ${fmtNum(h.sampleSize)} of ${fmtNum(h.contactsTotal)} contacts only; per cohort: press Measure`} />
        <Tile label="Duplicates seen" value={fmtNum(h.duplicates)} sub={`in the newest ${fmtNum(h.sampleSize)}; flagged, never deleted`} />
        <Tile label="Measured cohorts" value={`${fmtNum(h.measuredCohorts)} of ${fmtNum(rep.rows.length)}`} sub="data quality read on request" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Group cohorts by" className="inline-flex overflow-hidden rounded-[4px] border-2 border-ink">
          {(
            [
              ["list", "By list"],
              ["folder", "By folder"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={group === id} onClick={() => setGroup(id)} className={cn("px-3 py-1 text-[13px] font-bold", group === id ? "bg-brand text-white" : "bg-surface hover:bg-surface-2")}>
              {label}
            </button>
          ))}
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a cohort" aria-label="Find a cohort" className={cn(inputCls, "w-48")} />
        <span className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => void measureLargest()} disabled={!rep.canMeasure || !!measuring} title={rep.canMeasure ? "Reads the newest 1,000 contacts of the 10 largest cohorts not yet measured" : "Only an administrator or editor can measure"}>
            Measure the 10 largest
          </Button>
          <Button size="sm" onClick={() => void load()} disabled={busy}>
            <RefreshCw className={cn("size-4", busy && "animate-spin")} /> Reload
          </Button>
        </span>
      </div>
      {msg && <Notice tone="red">{msg}</Notice>}

      <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
        <table className="w-full min-w-[1100px] border-collapse text-left text-[13px]">
          <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Cohort</th>
              <th className="px-3 py-2 text-right">Contacts</th>
              <th className="px-3 py-2 text-right">Share of base</th>
              <th className="px-3 py-2 text-right">Blocked</th>
              <th className="px-3 py-2 text-right">Campaigns</th>
              <th className="px-3 py-2 text-right" title="Hard bounces ÷ sent, from campaigns sent to this cohort alone">
                Hard bounce
              </th>
              <th className="px-3 py-2 text-right">Unsub</th>
              <th className="px-3 py-2">Last sent</th>
              <th className="px-3 py-2">Data quality (measured)</th>
              <th className="px-3 py-2">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="cursor-pointer border-t border-line align-top hover:bg-brand-soft/40" title="Open these contacts" onClick={() => onOpen({ ...(r.kind === "list" ? { list: r.id } : { folder: r.id }), label: r.name })}>
                <td className="min-w-[220px] max-w-[320px] px-3 py-2">
                  <p className="font-semibold">{r.name}</p>
                  <p className="text-[11.5px] text-muted">{r.folder}</p>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtNum(r.contacts)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtPct(r.shareOfBase, 1)}</td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {fmtNum(r.blocked)} <span className="text-[11px] text-muted">{r.blockedShare == null ? "" : fmtPct(r.blockedShare, 1)}</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums" title={`${r.soloCampaigns} sent to this cohort alone, ${r.campaigns - r.soloCampaigns} shared with other lists`}>
                  {fmtNum(r.campaigns)}
                  <span className="block text-[11px] text-muted">{fmtNum(r.soloCampaigns)} alone</span>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.hardBounceRate == null ? <span className="text-muted">{r.sent ? "few sent" : "n/a"}</span> : fmtPct(r.hardBounceRate)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.unsubscribeRate == null ? <span className="text-muted">n/a</span> : fmtPct(r.unsubscribeRate)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-[12px] text-muted">{r.lastSent ? fmtDate(r.lastSent) : "never"}</td>
                <td className="min-w-[200px] px-3 py-2 text-[12px]" onClick={(e) => e.stopPropagation()}>
                  {r.quality ? (
                    <>
                      <p>
                        {r.quality.missingAny == null ? "no field to check" : `${fmtPct(r.quality.missingAny, 0)} miss a field`} · {fmtPct(r.quality.blockedShare, 1)} blocked
                      </p>
                      <p className="text-muted">
                        sample {fmtNum(r.quality.sample)} of {fmtNum(r.quality.of)} · hard-bounced {fmtPct(r.quality.hardBouncedShare, 1)} · created {fmtDate(r.quality.createdFrom)} to {fmtDate(r.quality.createdTo)} · {fmtTime(r.quality.measuredAt)}
                      </p>
                    </>
                  ) : (
                    <Button size="sm" disabled={!rep.canMeasure || !!measuring || r.contacts === 0} onClick={() => void measureOne(r)} title={rep.canMeasure ? undefined : "Only an administrator or editor can measure"}>
                      {measuring === r.key ? "Measuring…" : "Measure"}
                    </Button>
                  )}
                </td>
                <td className="min-w-[220px] max-w-[340px] px-3 py-2">
                  <Badge tone={VERDICT_TONE[r.verdict]}>{VERDICT_LABEL[r.verdict]}</Badge>
                  {r.reasons.map((x) => (
                    <p key={x} className="mt-1 text-[11.5px] leading-snug text-muted">
                      {x}
                    </p>
                  ))}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={10} className="p-8 text-center text-muted">
                  No cohort matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-muted">
        Cohorts are Brevo&apos;s own folders and lists. A contact can be on several lists, so cohort sizes add up to more than the contact base. Hard bounce and unsubscribe rates use only campaigns sent to the cohort alone (a campaign sent to several lists cannot be split by list) and need at least {rep.thresholds.minSample} emails. Blocked above {rep.thresholds.blockedWatchShare}% is a watch and above {rep.thresholds.blockedCleanShare}% means clean it first. The other limits are the readiness thresholds (hard bounce {rep.thresholds.hardBounceWarn}% / {rep.thresholds.hardBounceCritical}%, unsubscribe {rep.thresholds.unsubWarn}% / {rep.thresholds.unsubCritical}%, missing fields {rep.thresholds.missingFieldWarnPct}%). Brevo&apos;s own list counter for blocked contacts can undercount, so Measure also reads the blocked flag on the contacts themselves. Click a row to open its contacts.
      </p>
      <Card>
        <CardHeader title="Needs the event feed (not connected)" hint="Brevo's contact list carries no per-contact clicks or opens, and this dashboard has no receiver for Brevo's events yet. These are not shown rather than guessed." />
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          {rep.needsEventFeed.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </Card>
      {!rows.length && !needle && <Empty>Brevo has no lists yet.</Empty>}
    </div>
  );
}
