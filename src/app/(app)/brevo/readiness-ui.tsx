"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronRight, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty } from "@/components/ui";
import { cn } from "@/lib/cn";
import {
  MANUAL_CHECKS,
  STAGE_NAME,
  STATUS_LABEL,
  type CheckStatus,
  type DnsReport,
  type DomainCard,
  type ReadinessCheck,
  type ReadinessReport,
  type StageId,
} from "@/lib/brevo-readiness-types";

// ---------- shared bits ----------

export const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("-") : "");
export const fmtTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never");
export const fmtNum = (v: number) => Math.round(v).toLocaleString("en-IN");
export const fmtPct = (v: number | null, dp = 2) => (v == null ? "n/a" : `${v.toFixed(dp)}%`);

const TONE: Record<CheckStatus, "good" | "warn" | "bad" | "neutral"> = { PASS: "good", WARN: "warn", FAIL: "bad", UNKNOWN: "neutral", NA: "neutral" };
const EDGE: Record<CheckStatus, string> = { PASS: "var(--good)", WARN: "var(--warn)", FAIL: "var(--bad)", UNKNOWN: "#94a3b8", NA: "#cbd5e1" };

export function StatusPill({ status, className }: { status: CheckStatus; className?: string }) {
  return (
    <Badge tone={TONE[status]} className={cn("whitespace-nowrap font-bold", status === "UNKNOWN" && "border-dashed", className)}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

const KIND_LABEL = { provider: "Provider fact", calculation: "TRITORC calculation", manual: "Manual approval" } as const;
export function KindChip({ kind }: { kind: ReadinessCheck["kind"] }) {
  return <span className="inline-block rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-muted">{KIND_LABEL[kind]}</span>;
}

/** An evidence text: one line per line break, long unbroken records wrap instead of widening the table. */
export function Evidence({ text, className }: { text: string; className?: string }) {
  return <p className={cn("whitespace-pre-line break-words text-[12px] leading-snug", className)}>{text}</p>;
}

export function Notice({ tone, children }: { tone: "amber" | "red" | "blue"; children: ReactNode }) {
  return (
    <div role={tone === "red" ? "alert" : undefined} className={cn("mb-3 rounded-[4px] border-2 border-ink px-4 py-3 text-[13px] text-[#111]", tone === "amber" && "bg-[#ffe9a8]", tone === "red" && "bg-[#ffb4ab]", tone === "blue" && "bg-[#bfdcff]")}>
      {children}
    </div>
  );
}

// ---------- data ----------

const DOMAIN_KEY = "tritorc.brevo.readiness.domain";

export interface ReadinessApi {
  report: ReadinessReport | null;
  error: string;
  busy: boolean;
  domain: string;
  setDomain: (d: string) => void;
  /** reload; `refresh` asks DNS (and Brevo, for "all") again instead of using the saved copy */
  reload: (refresh?: "dns" | "all") => Promise<void>;
}

/** One readiness report for the whole page: the status line and the tabs share it. */
export function useReadiness(): ReadinessApi {
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [domain, setDomainState] = useState("");
  const domainRef = useRef("");
  const ready = useRef(false);

  const reload = useCallback(async (refresh?: "dns" | "all") => {
    setBusy(true);
    try {
      const q = new URLSearchParams();
      if (domainRef.current) q.set("domain", domainRef.current);
      if (refresh) q.set("refresh", refresh);
      const res = await fetch(`/api/brevo/readiness${q.size ? `?${q}` : ""}`, { cache: "no-store" });
      const j = (await res.json()) as ReadinessReport & { error?: string };
      if (!res.ok) throw new Error(j.error ?? "Failed");
      setReport(j);
      setError(j.error ?? "");
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Could not reach the dashboard server.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    try {
      domainRef.current = localStorage.getItem(DOMAIN_KEY) ?? "";
      setDomainState(domainRef.current);
    } catch {
      /* private mode: the default domain is used */
    }
    ready.current = true;
    void reload();
  }, [reload]);

  const setDomain = useCallback(
    (d: string) => {
      domainRef.current = d;
      setDomainState(d);
      try {
        localStorage.setItem(DOMAIN_KEY, d);
      } catch {
        /* ignore */
      }
      void reload();
    },
    [reload],
  );
  return { report, error, busy, domain, setDomain, reload };
}

// ---------- the status line at the top of the page ----------

export function ReadinessStatusLine({ api, onOpen }: { api: ReadinessApi; onOpen: () => void }) {
  const { report: r, error, busy } = api;
  const base = "mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[4px] border-2 border-ink px-4 py-2 text-[13px]";
  if (!r) {
    return (
      <div className={cn(base, "bg-surface-2")} aria-live="polite">
        <span className="font-bold">Readiness:</span>
        <span className="text-muted">{error ? `could not be worked out (${error})` : "checking the domain, senders and delivery…"}</span>
      </div>
    );
  }
  if (!r.configured) {
    return (
      <div className={cn(base, "bg-[#ffe9a8] text-[#111]")}>
        <span className="font-bold">Readiness:</span>
        <span>not connected. Add the Brevo key to run the checks.</span>
        <button type="button" onClick={onOpen} className="font-bold underline">
          See how
        </button>
      </div>
    );
  }
  if (r.error) {
    return (
      <div className={cn(base, "bg-[#ffb4ab] text-[#111]")} role="alert">
        <span className="font-bold">Readiness:</span>
        <span>could not be worked out: {r.error}</span>
      </div>
    );
  }
  // never green when nothing was checked or part of Brevo could not be read
  const verdict = r.verdict === "READY" && (!r.checks.length || r.brevoWarnings.length) ? "READY_WITH_WARNINGS" : r.verdict;
  const tone = verdict === "NOT_READY" ? "bg-[#ffb4ab]" : verdict === "READY_WITH_WARNINGS" ? "bg-[#ffe9a8]" : "bg-[#c9f0d4]";
  const head = verdict === "NOT_READY" ? "Not ready to send" : verdict === "READY_WITH_WARNINGS" ? "Ready, with warnings" : "Ready to send";
  const c = r.counts;
  return (
    <div className={cn(base, tone, "text-[#111]")} aria-live="polite">
      <span className="font-bold">Readiness: {head}</span>
      <span>
        {c.blockers} {c.blockers === 1 ? "blocker" : "blockers"} ({c.blockersFail} failing, {c.blockersUnknown} not verified) · {c.warn} {c.warn === 1 ? "warning" : "warnings"} · {c.unknown} unknown
      </span>
      <span className="text-[12px] opacity-80">for {r.domain ?? "no sending domain"}</span>
      {!!r.brevoWarnings.length && (
        <span className="font-semibold">
          {r.brevoWarnings.length} Brevo section{r.brevoWarnings.length === 1 ? "" : "s"} could not be loaded: {r.brevoWarnings.map((w) => w.split(":")[0]).join(", ")}
        </span>
      )}
      {r.brevoStale && <span className="font-semibold">Brevo data is old</span>}
      {busy && <span className="text-[12px] opacity-80">updating…</span>}
      <button type="button" onClick={onOpen} className="ml-auto inline-flex items-center gap-1 font-bold underline">
        Open Readiness <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

// ---------- confirming a check by hand ----------

const GATE_PROMPTS = {
  qa: "The test email was checked: links, mobile layout, plain-text version and name fallbacks.",
  ok: "The Marketing Manager approved the purpose, audience, frequency and claims of this campaign.",
};
function promptFor(id: string): string {
  const base = id.replace(/:.*$/, "");
  if (MANUAL_CHECKS[base]) return MANUAL_CHECKS[base].prompt;
  const g = /^gate\.\d+\.(qa|ok)$/.exec(id);
  return g ? GATE_PROMPTS[g[1] as "qa" | "ok"] : "I checked this by hand.";
}

/** "Confirm manually": records who (role) and when. Viewers cannot confirm. */
export function ManualControl({ manualId, status, confirmedBy, confirmedAt, canEdit, onDone }: { manualId: string; status: CheckStatus; confirmedBy?: string; confirmedAt?: string; canEdit: boolean; onDone: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const send = async (confirmed: boolean) => {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/brevo/readiness/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: manualId, confirmed, note: note.trim() || undefined }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Failed");
      setOpen(false);
      setNote("");
      await onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };
  const lapsed = !!confirmedAt && status !== "PASS";
  return (
    <div className="mt-1.5 text-[12px]">
      {confirmedAt && status === "PASS" && (
        <p className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-3.5 text-good" />
          <span>
            Confirmed by {confirmedBy} on {fmtDate(confirmedAt)}
          </span>
          {canEdit && (
            <button type="button" disabled={busy} onClick={() => void send(false)} className="font-semibold text-brand underline disabled:opacity-50">
              Withdraw
            </button>
          )}
        </p>
      )}
      {!(confirmedAt && status === "PASS") &&
        (canEdit ? (
          <>
            {!open && (
              <Button size="sm" onClick={() => setOpen(true)} aria-expanded={open}>
                <Check className="size-3.5" /> {lapsed ? "Confirm again" : "Confirm manually"}
              </Button>
            )}
            {open && (
              <div className="max-w-md rounded-lg border border-line bg-surface-2 p-2.5">
                <p className="mb-2 text-[12px] font-semibold">{promptFor(manualId)}</p>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Note (optional): what you checked, where the evidence is" aria-label="Note" className="mb-2 h-8 w-full rounded-[4px] border-2 border-ink bg-surface px-2 text-[12px] outline-none focus:border-brand" />
                <div className="flex gap-2">
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void send(true)}>
                    {busy ? "Saving…" : "Yes, confirm"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                </div>
                <p className="mt-1.5 text-[11px] text-muted">Saved with your role and the time. It lapses after {MANUAL_CHECKS[manualId.replace(/:.*$/, "")]?.validDays ?? 365} days.</p>
              </div>
            )}
          </>
        ) : (
          <p className="text-muted">Only an administrator or editor can confirm this.</p>
        ))}
      {err && (
        <p role="alert" className="mt-1 text-bad">
          {err}
        </p>
      )}
    </div>
  );
}

// ---------- Readiness tab ----------

export function DomainPicker({ api }: { api: ReadinessApi }) {
  const r = api.report!;
  if (!r.domains.length) return null;
  return (
    <label className="flex items-center gap-2 text-[13px]">
      <span className="font-semibold">Sending domain</span>
      <select
        value={r.domain ?? ""}
        onChange={(e) => api.setDomain(e.target.value)}
        aria-label="Sending domain"
        className="h-8 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold"
      >
        {r.domains.map((d) => (
          <option key={d.domain} value={d.domain}>
            {d.domain}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Brevo is not connected, or could not be read: the same friendly message on every readiness tab. */
export function NotConnected({ api }: { api: ReadinessApi }) {
  const { report: r, error } = api;
  if (!r) return error ? <Notice tone="red">Readiness could not be worked out: {error}</Notice> : <p className="py-8 text-center text-sm text-muted">Loading the readiness checks… the first load reads Brevo and DNS and can take a few seconds.</p>;
  if (!r.configured)
    return (
      <Notice tone="amber">
        <p className="font-bold">Brevo is not connected yet, so there is nothing to check.</p>
        <ol className="mt-1 list-decimal pl-5">
          <li>In Brevo, open the menu at the top right, then SMTP &amp; API, then the API keys tab, and generate a new key.</li>
          <li>
            Add it to the dashboard&apos;s <code>.env.local</code> as <code>BREVO_API_KEY=your-key</code> and restart the dashboard.
          </li>
        </ol>
        <p className="mt-1">The readiness checks only read from Brevo and DNS. They never send email or change a record.</p>
      </Notice>
    );
  if (r.error) return <Notice tone="red">Brevo could not be read: {r.error}</Notice>;
  return null;
}

export function ReadinessTab({ api }: { api: ReadinessApi }) {
  const [stage, setStage] = useState<StageId | "all">("all");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const r = api.report;
  const blocked = !r || !r.configured || !!r.error;
  if (blocked || !r) return <NotConnected api={api} />;

  const visible = r.checks.filter((c) => (stage === "all" || c.stage === stage) && (!onlyOpen || (c.status !== "PASS" && c.status !== "NA")));
  const c = r.counts;
  // never green when nothing was checked or part of Brevo could not be read
  const state = r.verdict === "READY" && (!r.checks.length || r.brevoWarnings.length) ? "READY_WITH_WARNINGS" : r.verdict;
  const verdict = state === "NOT_READY" ? { tone: "bg-[#ffb4ab]", head: "Not ready to send" } : state === "READY_WITH_WARNINGS" ? { tone: "bg-[#ffe9a8]", head: c.warn ? `Ready, with ${c.warn} warning${c.warn === 1 ? "" : "s"}` : "Not fully checked" } : { tone: "bg-[#c9f0d4]", head: "Ready to send" };
  const m = r.metrics;
  const d30 = m.domain30;
  const authDomains = r.domains.filter((d) => d.verified && d.authenticated).length;

  return (
    <div className="space-y-4">
      {r.brevoStale && (
        <Notice tone="amber">
          <p className="font-bold">The Brevo data is old, so the checks that rely on it show Unknown.</p>
          <p>Last synced {fmtTime(r.brevoSyncedAt)}. Press Re-check all to fetch it again.</p>
        </Notice>
      )}
      {!!r.brevoWarnings.length && (
        <Notice tone="amber">
          Some parts could not be loaded from Brevo, so their checks show Unknown:
          {r.brevoWarnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </Notice>
      )}

      {r.note && <Notice tone="blue">{r.note}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <DomainPicker api={api} />
        <span className="text-[12px] text-muted">{r.domainNote}</span>
        <span className="ml-auto flex gap-2">
          <Button size="sm" onClick={() => void api.reload("dns")} disabled={api.busy || !r.canEdit} title={r.canEdit ? undefined : "Only an administrator or editor can refresh"}>
            <RefreshCw className={cn("size-4", api.busy && "animate-spin")} /> Re-check DNS
          </Button>
          <Button size="sm" onClick={() => void api.reload("all")} disabled={api.busy || !r.canEdit} title={r.canEdit ? undefined : "Only an administrator or editor can refresh"}>
            <RefreshCw className={cn("size-4", api.busy && "animate-spin")} /> Re-check all
          </Button>
        </span>
      </div>

      <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-1 rounded-2xl border border-line px-5 py-3 text-[13.5px] text-[#111]", verdict.tone)}>
        <b className="text-[18px]">{verdict.head}</b>
        <span>
          {c.blockersFail} failing · {c.blockersUnknown} not yet verified · {c.warn} warning{c.warn === 1 ? "" : "s"}. Unknown counts as not passed for mandatory checks.
          {!!r.brevoWarnings.length && ` Brevo could not load: ${r.brevoWarnings.map((w) => w.split(":")[0]).join(", ")}, so the checks that need it show Unknown.`}
        </span>
      </div>

      {/* the seven stages */}
      <div>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
          {r.stages.map((s, i) => (
            <li key={s.id} className="flex">
              <button
                type="button"
                onClick={() => setStage(stage === s.id ? "all" : s.id)}
                aria-pressed={stage === s.id}
                title={`Show only the ${s.label.toLowerCase()} checks`}
                style={{ borderTopColor: EDGE[s.status] }}
                className={cn("w-full rounded-[14px] border border-t-[5px] border-line bg-surface px-3 py-2.5 text-left shadow-[var(--shadow)] transition hover:-translate-y-0.5 hover:border-brand", stage === s.id && "outline-2 outline-brand")}
              >
                <span className="block text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted">
                  {i + 1} · {s.label}
                </span>
                <span className="my-0.5 block text-[22px] font-extrabold tracking-tight">
                  {s.passed}/{s.total}
                </span>
                <span className={cn("block text-[11.5px] text-muted", s.fail && "font-semibold text-bad", !s.fail && s.unknown && "font-semibold", !s.fail && !s.unknown && s.warn && "font-semibold text-warn")}>
                  {s.fail ? `${s.fail} failing` : s.unknown ? `${s.unknown} unknown` : s.warn ? `${s.warn} warning${s.warn > 1 ? "s" : ""}` : s.total ? "all passing" : "nothing applies"}
                  {s.blockers ? ` · ${s.blockers} blocking` : ""}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-[12px] text-muted">Each box shows the checks passed out of the checks that apply. There is deliberately no single readiness score: one failing check must never hide behind a good average.</p>
      </div>

      {/* blockers, kept apart from the stage counts */}
      <Card>
        <CardHeader title={`Blocking issues · ${r.blockers.length}`} hint="Mandatory checks that fail or are not verified. Sending should wait until each is cleared (or the launch gate records a written override)." />
        {r.blockers.length ? (
          <ul className="divide-y divide-line">
            {r.blockers.map((b) => (
              <li key={b.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-[13px]">
                <span className="w-[78px] shrink-0">
                  <StatusPill status={b.status} />
                </span>
                <span className="min-w-[200px] flex-1">
                  <span className="font-semibold">{b.label}</span>
                  <span className="ml-2 text-[11px] text-muted">
                    {STAGE_NAME[b.stage]} · owner {b.owner}
                  </span>
                  <span className="block text-[12px] text-muted">{b.remediation}</span>
                </span>
                <button type="button" onClick={() => setStage(b.stage)} className="text-[12px] font-semibold text-brand underline">
                  Show
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-good">No mandatory check fails or is unverified.</p>
        )}
      </Card>

      {/* numbers behind the checks */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Authenticated domains" value={`${authDomains} of ${r.domains.length}`} sub="Brevo's own flag, checked separately in DNS" />
        <Tile label="Delivered · 30 days" value={fmtPct(d30.deliveryRate, 1)} sub={`${fmtNum(d30.delivered)} of ${fmtNum(d30.sent)} accepted by the receiving server, not inbox placement`} />
        <Tile label="Hard bounces" value={fmtPct(d30.hardBounceRate)} sub={`${fmtNum(d30.hardBounces)} ÷ sent · soft ${fmtPct(d30.softBounceRate)}`} />
        <Tile label="Complaints" value={fmtPct(d30.complaintRate, 3)} sub={`${fmtNum(d30.complaints)} ÷ delivered, TRITORC internal formula`} />
        <Tile label="Unsubscribes" value={fmtPct(d30.unsubscribeRate)} sub={`${fmtNum(d30.unsubscribes)} ÷ delivered`} />
        <Tile label="Unique clicks" value={fmtPct(d30.uniqueClickRate, 1)} sub={`${fmtNum(d30.uniqueClicks)} ÷ delivered`} />
      </div>
      <p className="-mt-2 text-[12px] text-muted">
        Last 30 days for {r.domain}: {fmtNum(d30.campaigns)} campaigns. Account-wide, {fmtNum(m.account30.campaigns)} campaigns and {fmtNum(m.account30.sent)} emails.{" "}
        {m.worst.some((w) => w.flagged) ? `Worst offenders: ${m.worst.filter((w) => w.flagged).map((w) => `${w.name} (${fmtPct(w.hardBounceRate, 1)} hard bounces)`).join(", ")}.` : "No single campaign is over a pause threshold."}
      </p>

      {/* every check */}
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="text-[15px] font-bold">
            {stage === "all" ? "All checks" : `${STAGE_NAME[stage]} checks`} <span className="text-[12px] font-normal text-muted">{visible.length}</span>
          </h2>
          {stage !== "all" && (
            <Button size="sm" onClick={() => setStage("all")}>
              Show all
            </Button>
          )}
          <label className="flex items-center gap-1.5 text-[12px]">
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Only what is not passing
          </label>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
          <table className="w-full min-w-[980px] border-collapse text-left text-[13px]">
            <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
              <tr>
                {["Stage", "Check", "Status", "Evidence", "Source", "Owner", "How to fix", "Last checked"].map((h) => (
                  <th key={h} className="px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((k) => (
                <CheckRow key={k.id} k={k} canEdit={r.canEdit} onChanged={() => api.reload()} />
              ))}
              {!visible.length && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-muted">
                    Nothing to show.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12px] text-muted">
          Brevo reports what was sent and what happened. These checks add what Brevo cannot say on its own: independent DNS lookups, warm-up against a plan, data quality and manual approvals. Rules {r.ruleVersion}, thresholds version {r.settings.version}. Mandatory checks are marked; optional ones never block.
        </p>
      </div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-[14px] border border-line bg-surface p-3 shadow-[var(--shadow)]">
      <p className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-muted">{label}</p>
      <p className="mt-1 text-[20px] font-extrabold leading-none">{value}</p>
      {sub && <p className="mt-1 text-[11.5px] leading-snug text-muted">{sub}</p>}
    </div>
  );
}

function CheckRow({ k, canEdit, onChanged }: { k: ReadinessCheck; canEdit: boolean; onChanged: () => void | Promise<void> }) {
  return (
    <tr className="border-t border-line align-top">
      <td className="px-3 py-2.5 text-[12px] text-muted">{STAGE_NAME[k.stage]}</td>
      <td className="min-w-[220px] max-w-[360px] px-3 py-2.5">
        <p className="font-semibold">
          {k.label}
          {!k.required && <span className="ml-1.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">optional</span>}
        </p>
        <KindChip kind={k.kind} />
        {k.manualId && <ManualControl manualId={k.manualId} status={k.status} confirmedBy={k.confirmedBy} confirmedAt={k.confirmedAt} canEdit={canEdit} onDone={onChanged} />}
      </td>
      <td className="px-3 py-2.5">
        <StatusPill status={k.status} />
      </td>
      <td className="min-w-[240px] max-w-[460px] px-3 py-2.5">
        <Evidence text={k.evidence} />
      </td>
      <td className="px-3 py-2.5 text-[12px] text-muted">{k.source}</td>
      <td className="px-3 py-2.5 text-[12px] text-muted">{k.owner}</td>
      <td className="min-w-[180px] max-w-[300px] px-3 py-2.5 text-[12px] text-muted">{k.status === "PASS" || k.status === "NA" ? "" : k.remediation}</td>
      <td className="whitespace-nowrap px-3 py-2.5 text-[12px] text-muted">{k.checkedAt ? fmtTime(k.checkedAt) : "never"}</td>
    </tr>
  );
}

// ---------- Authentication tab ----------

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-line py-1 text-[12.5px]">
      <span className="text-muted">{k}</span>
      <span className="text-right font-semibold">{v}</span>
    </div>
  );
}
const code = "mt-1.5 block break-all rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-[11.5px] leading-snug";

function DnsBox({ title, blurb, status, children }: { title: string; blurb: string; status: CheckStatus; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[14px]">{title}</b>
        <StatusPill status={status} />
      </div>
      <p className="mb-1 text-[11.5px] text-muted">{blurb}</p>
      {children}
    </div>
  );
}

function DomainBlock({ card, api }: { card: DomainCard; api: ReadinessApi }) {
  const r = api.report!;
  const dns: DnsReport | null = card.dns;
  const st = (id: string): CheckStatus => card.checks.find((c) => c.id === id)?.status ?? "UNKNOWN";
  const align = card.checks.find((c) => c.id.startsWith("dom.align"));
  const rec = (id: string) => card.checks.find((c) => c.id === id);
  return (
    <Card className={cn(card.selected && "outline-2 outline-brand")}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="text-[16px] font-bold">{card.domain}</h3>
        {card.selected ? <Badge tone="brand">Used for the readiness checks</Badge> : (
          <Button size="sm" onClick={() => api.setDomain(card.domain)}>
            Use for readiness
          </Button>
        )}
        <Badge tone={card.verified ? "good" : "bad"}>Brevo: {card.verified ? "verified" : "not verified"}</Badge>
        <Badge tone={card.authenticated ? "good" : "bad"}>Brevo: {card.authenticated ? "authenticated" : "not authenticated"}</Badge>
        {card.provider && <span className="text-[12px] text-muted">DNS host {card.provider}</span>}
        <span className="ml-auto text-[12px] text-muted">{dns ? `Checked ${fmtTime(dns.checkedAt)} · ${dns.resolver} · read only` : "Not checked yet"}</span>
      </div>
      <p className="mb-3 text-[12px] text-muted">Brevo saying &quot;authenticated&quot; never overrides a failing SPF, DKIM or DMARC result below: those come from public DNS, looked up here.</p>

      {!dns ? (
        <Empty>DNS has not been checked for this domain yet. Press Refresh.</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <DnsBox title="SPF" blurb="Which servers may send for the envelope domain" status={st("dom.spf")}>
            {dns.spf.records.map((x) => (
              <code key={x} className={code}>
                {x}
              </code>
            ))}
            {!dns.spf.records.length && <p className="text-[12.5px]">{dns.spf.state === "error" ? `Lookup failed: ${dns.spf.error}` : `No SPF record at ${dns.spf.host}`}</p>}
            <Row k={`SPF records at ${dns.spf.host}`} v={dns.spf.state === "error" ? "?" : dns.spf.records.length} />
            <Row k="DNS lookups (limit 10)" v={dns.spf.lookups == null ? "n/a" : dns.spf.lookups} />
            {!!dns.spf.terms.length && <Row k="Mechanisms" v={<span className="font-mono text-[11.5px]">{dns.spf.terms.join(" ")}</span>} />}
            {dns.spf.problems.map((p) => (
              <p key={p} className="mt-1 text-[12px] text-warn">
                {p}
              </p>
            ))}
            <p className="mt-2 text-[11.5px] text-muted">Brevo sends with its own bounce domain, so for Brevo mail DMARC usually passes through DKIM, not SPF.</p>
          </DnsBox>

          <DnsBox title="DKIM" blurb="The signature key Brevo signs with" status={st("dom.dkim")}>
            {dns.dkim.selectors.map((s) => (
              <div key={s.selector} className="border-b border-line py-1 text-[12.5px]">
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-[11.5px]">{s.selector}._domainkey</span>
                  <b className={s.found ? "text-good" : "text-muted"}>{s.found ? "found" : s.lookupFailed ? "lookup failed" : "not found"}</b>
                </div>
                {s.found && (
                  <p className="text-[11.5px] text-muted">
                    {s.kind === "CNAME" ? `CNAME to ${s.target}` : "TXT record"}
                    {s.matchesBrevo === true ? " · matches Brevo's value" : s.matchesBrevo === false ? " · differs from Brevo's value" : ""}
                    {s.keyBits ? ` · ${s.keyBits}-bit key` : ""}
                  </p>
                )}
                {!s.found && s.error && <p className="text-[11.5px] text-muted">{s.error}</p>}
                {!s.fromBrevo && <p className="text-[11px] text-muted">common Brevo name, not listed on Brevo&apos;s domain page</p>}
              </div>
            ))}
            <p className="mt-2 text-[11.5px] text-muted">Selectors named on Brevo&apos;s domain page are checked first, then the common names brevo1, brevo2 and mail.</p>
          </DnsBox>

          <DnsBox title="DMARC" blurb="Policy and reports for mail that fails" status={st("dom.dmarc")}>
            {dns.dmarc.record ? <code className={code}>{dns.dmarc.record}</code> : <p className="text-[12.5px]">{dns.dmarc.state === "error" ? `Lookup failed: ${dns.dmarc.error}` : `No DMARC record at ${dns.dmarc.host}`}</p>}
            <Row k="Policy" v={dns.dmarc.policy ?? "n/a"} />
            <Row k="Percentage" v={dns.dmarc.pct == null ? "100 (default)" : dns.dmarc.pct} />
            <Row k="Reports to (rua)" v={dns.dmarc.rua.length ? dns.dmarc.rua.join(", ") : "none"} />
            <Row k="Alignment (DKIM / SPF)" v={dns.dmarc.record ? `${dns.dmarc.adkim === "s" ? "strict" : "relaxed"} / ${dns.dmarc.aspf === "s" ? "strict" : "relaxed"}` : "n/a"} />
            {dns.dmarc.inheritedFrom && <p className="text-[11.5px] text-muted">Inherited from {dns.dmarc.inheritedFrom}</p>}
            {dns.dmarc.problems.map((p) => (
              <p key={p} className="mt-1 text-[12px] text-bad">
                {p}
              </p>
            ))}
            <p className="mt-2 text-[11.5px] text-muted">Rollout: p=none, then quarantine, then reject, only after the reports show every legitimate sender passing.</p>
          </DnsBox>

          <DnsBox title="Alignment" blurb="Does a real message pass DMARC with a matching domain?" status={st(align?.id ?? "dom.align")}>
            <p className="text-[12.5px]">A DNS record existing does not prove alignment. Send a test email to Gmail and Outlook, open the original message and read Authentication-Results: dmarc=pass, with the DKIM or SPF domain matching the From domain.</p>
            {align?.manualId && <ManualControl manualId={align.manualId} status={align.status} confirmedBy={align.confirmedBy} confirmedAt={align.confirmedAt} canEdit={r.canEdit} onDone={() => api.reload()} />}
          </DnsBox>

          <DnsBox title="Brevo's own records" blurb="What Brevo's domain page asks you to publish" status={card.verified && card.authenticated ? "PASS" : "FAIL"}>
            {card.recordsError && <p className="text-[12px] text-warn">Brevo&apos;s domain page could not be read: {card.recordsError}</p>}
            {card.records.map((x) => (
              <div key={x.name + x.host} className="border-b border-line py-1 text-[12px]">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{x.name}</span>
                  <span className={cn("font-bold", x.brevoSeesIt === true && "text-good", x.brevoSeesIt === false && "text-warn", x.brevoSeesIt == null && "text-muted")}>{x.brevoSeesIt == null ? "status unknown" : x.brevoSeesIt ? "Brevo sees it" : "Brevo does not see it"}</span>
                </div>
                <p className="break-all font-mono text-[11px] text-muted">
                  {x.type} {x.host} {x.expected}
                </p>
              </div>
            ))}
            {!card.records.length && !card.recordsError && <p className="text-[12px] text-muted">Brevo lists no records for this domain.</p>}
            <Row k="Dedicated IPs" v={r.dedicatedIps == null ? "unknown" : r.dedicatedIps === 0 ? "none · shared pool" : r.dedicatedIps} />
          </DnsBox>
        </div>
      )}
      {dns && (rec("dom.spfl")?.status === "FAIL" || rec("dom.spfl")?.status === "WARN") && <p className="mt-2 text-[12px] text-warn">{rec("dom.spfl")?.evidence}</p>}
    </Card>
  );
}

export function AuthTab({ api }: { api: ReadinessApi }) {
  const r = api.report;
  if (!r || !r.configured || r.error) return <NotConnected api={api} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="max-w-3xl text-[13px] text-muted">
          SPF, DKIM and DMARC are looked up in public DNS from the dashboard server, read only: nothing here changes a record. Results are kept for an hour. Brevo&apos;s verified and authenticated flags are shown beside them, but are a different thing.
        </p>
        <Button size="sm" className="ml-auto" onClick={() => void api.reload("dns")} disabled={api.busy || !r.canEdit} title={r.canEdit ? undefined : "Only an administrator or editor can refresh"}>
          <RefreshCw className={cn("size-4", api.busy && "animate-spin")} /> Refresh DNS
        </Button>
      </div>
      {r.note && <Notice tone="blue">{r.note}</Notice>}
      {r.domains.map((d) => (
        <DomainBlock key={d.domain} card={d} api={api} />
      ))}
      {!r.domains.length && <Empty>Brevo lists no domain for this account yet.</Empty>}
    </div>
  );
}

export function Collapse({ title, children, open: initial = false }: { title: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="rounded-xl border border-line bg-surface">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-bold">
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />} {title}
      </button>
      {open && <div className="border-t border-line px-4 py-3 text-[13px]">{children}</div>}
    </div>
  );
}

