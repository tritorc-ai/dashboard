"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty } from "@/components/ui";
import { cn } from "@/lib/cn";
import { DEFAULT_RAMP, THRESHOLD_FIELDS, type GateReport, type RampStage, type ReadinessReport, type Thresholds, type WarmupRow } from "@/lib/brevo-readiness-types";
import { DomainPicker, Evidence, fmtDate, fmtNum, fmtPct, fmtTime, KindChip, ManualControl, NotConnected, Notice, StatusPill, type ReadinessApi } from "./readiness-ui";

const inputCls = "h-8 w-full rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold outline-none focus:border-brand disabled:opacity-60";

// ---------- Warm-up ----------

/** Bars with an optional step line (the plan). Pure SVG, so there is nothing to load. */
function Bars({ rows, value, line, flag, label, unit = "emails" }: { rows: WarmupRow[]; value: (r: WarmupRow) => number; line?: (r: WarmupRow) => number; flag?: (r: WarmupRow) => boolean; label: string; unit?: string }) {
  const W = 760;
  const H = 190;
  const pad = { l: 44, r: 8, t: 10, b: 22 };
  const max = Math.max(1, ...rows.map((r) => Math.max(value(r), line ? line(r) : 0)));
  const nice = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / nice) * nice;
  const bw = (W - pad.l - pad.r) / Math.max(1, rows.length);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const x = (i: number) => pad.l + i * bw;
  const path = line ? rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(line(r)).toFixed(1)} L${(x(i) + bw).toFixed(1)} ${y(line(r)).toFixed(1)}`).join(" ") : "";
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full text-muted">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={pad.l} x2={W - pad.r} y1={y(top * f)} y2={y(top * f)} stroke="var(--line)" />
          <text x={pad.l - 6} y={y(top * f) + 3.5} textAnchor="end" fontSize="10" fill="currentColor">
            {fmtNum(top * f)}
          </text>
        </g>
      ))}
      {rows.map((r, i) => (
        <rect key={r.date} x={x(i) + 0.5} y={y(value(r))} width={Math.max(1, bw - 1.5)} height={Math.max(0, H - pad.b - y(value(r)))} fill={flag?.(r) ? "var(--bad)" : "var(--brand)"} opacity={r.partial ? 0.55 : 1} rx="1">
          <title>
            {fmtDate(r.date)}: {fmtNum(value(r))} {unit}
            {line ? ` (plan ${fmtNum(line(r))})` : ""}
            {r.partial ? ", today so far" : ""}
          </title>
        </rect>
      ))}
      {line && <path d={path} fill="none" stroke="var(--muted)" strokeWidth="1.6" strokeDasharray="4 3" />}
      {rows.map((r, i) =>
        i % Math.ceil(rows.length / 8) === 0 ? (
          <text key={r.date} x={x(i)} y={H - 6} fontSize="10" fill="currentColor">
            {fmtDate(r.date).slice(0, 5)}
          </text>
        ) : null,
      )}
    </svg>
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

export function WarmupTab({ api }: { api: ReadinessApi }) {
  const r = api.report;
  if (!r || !r.configured || r.error) return <NotConnected api={api} />;
  const w = r.warmup;
  const spike = r.settings.thresholds.spikePct;
  const appr = r.checks.find((c) => c.id.startsWith("wu.appr"));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <DomainPicker api={api} />
        <span className="text-[12px] text-muted">{r.domainNote}</span>
      </div>
      {!w ? (
        <Empty>{r.domain ? `No campaign has been sent from ${r.domain} yet` : "There is no sending domain to look at yet"}, so there is no warm-up history. Start with the healthiest, most engaged contacts and a small volume.</Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-line bg-surface px-5 py-4 shadow-[var(--shadow)]">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.07em] text-muted">
                Stage {w.stage} of {w.stageCount} · day {fmtNum(w.day)} since the first send on {fmtDate(w.firstSend)}
              </p>
              <p className={cn("text-[22px] font-extrabold", w.healthy ? "text-good" : "text-warn")}>{w.next ? (w.healthy ? "Healthy enough to move up" : "Hold at this stage") : w.healthy ? "Ramp complete · hold steady" : "Ramp complete · check the warnings"}</p>
              <p className="text-[12.5px] text-muted">
                {w.next ? (w.healthy ? `Next stage allows ${fmtNum(w.next.max)} a day${w.next.daysToGo > 0 ? ` from day ${w.next.fromDay} (${w.next.daysToGo} day${w.next.daysToGo > 1 ? "s" : ""} to go)` : ""}.` : `Reason: ${w.healthReasons.join(" · ")}.`) : w.healthy ? "Keep daily volume consistent with the last stage." : `Reason: ${w.healthReasons.join(" · ")}.`}
              </p>
            </div>
            <div className="ml-auto max-w-sm text-[12.5px]">
              <p className="font-semibold">Stage {w.stage} approval for {w.domain} (a person decides, not the software)</p>
              {appr?.manualId && <ManualControl manualId={appr.manualId} status={appr.status} confirmedBy={appr.confirmedBy} confirmedAt={appr.confirmedAt} canEdit={r.canEdit} onDone={() => api.reload()} />}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Today's cap" value={fmtNum(w.cap)} sub={`emails a day at stage ${w.stage} of TRITORC's own plan`} />
            <Tile label="Last sending day" value={w.lastDay ? fmtNum(w.lastDay.sent) : "none"} sub={w.lastDay ? `${fmtDate(w.lastDay.date)} · plan ${fmtNum(w.lastDay.plan)}` : undefined} />
            <Tile label="7-day average" value={fmtNum(w.avg7)} sub={w.changePct == null ? "a day, no earlier weeks to compare" : `a day, ${w.changePct >= 0 ? "+" : ""}${w.changePct.toFixed(0)}% vs the 4 weeks before (${fmtNum(w.baseline ?? 0)})`} />
            <Tile label="Bounces · complaints (14 days)" value={fmtPct(w.hardBounce14)} sub={`complaints ${fmtPct(w.complaint14, 3)}`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Daily volume against the ramp plan" hint={`Last 60 days of ${w.domain}. Red: more than ${spike}% above the plan. Dashed line: the plan's daily maximum.`} />
              <Bars rows={w.rows} value={(x) => x.sent} line={(x) => x.plan} flag={(x) => x.sent > x.plan * (1 + spike / 100)} label="Emails sent per day against the ramp plan" />
              {!!w.spikes.length && <p className="mt-1 text-[12px] text-warn">{w.spikes.map((s) => `${fmtDate(s.date)}: ${fmtNum(s.sent)} sent vs plan ${fmtNum(s.plan)}`).join(" · ")}</p>}
            </Card>
            <Card>
              <CardHeader title="Hard bounces per day" hint="From Brevo's campaign statistics, by the day each campaign was sent." />
              <Bars rows={w.rows} value={(x) => x.hardBounces} label="Hard bounces per day" unit="hard bounces" />
            </Card>
          </div>

          <Card>
            <CardHeader title={`Ramp plan · ${w.domain}`} hint="TRITORC's own plan, not a limit set by Gmail, Outlook or Brevo. Change it under Setup." />
            <table className="w-full max-w-xl text-left text-[13px]">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-1">Stage</th>
                  <th>From day</th>
                  <th>To day</th>
                  <th className="text-right">Max emails a day</th>
                </tr>
              </thead>
              <tbody>
                {r.settings.ramp.map((s, i) => (
                  <tr key={s.from} className={cn("border-t border-line", i + 1 === w.stage && "bg-brand-soft/60 font-bold")}>
                    <td className="py-1">
                      {i + 1} {i + 1 === w.stage && <Badge tone="brand">now</Badge>}
                    </td>
                    <td>{s.from}</td>
                    <td>{s.to >= 99999 ? "onwards" : s.to}</td>
                    <td className="text-right">{fmtNum(s.max)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Notice tone="blue">
            Warming here means the <b>sending domain</b> ({w.domain}), measured from Brevo campaign volume. It does not include transactional email, which Brevo reports for the whole account. Brevo&apos;s shared IPs are already warm{r.dedicatedIps ? `; the ${r.dedicatedIps} dedicated IP${r.dedicatedIps > 1 ? "s follow" : " follows"} Brevo's own automatic warm-up` : ""}. Sales mailboxes on Microsoft 365 do not send through Brevo, so their warm-up cannot be seen here. This never claims a safe daily volume: it shows actual volume, plan adherence and warning signals. Never use artificial warm-up networks.
          </Notice>
        </>
      )}
    </div>
  );
}

// ---------- Launch gate ----------

const VERDICT = {
  BLOCKED: { label: "Blocked", cls: "text-bad" },
  WARN: { label: "Ready with warnings", cls: "text-warn" },
  READY: { label: "Ready to send", cls: "text-good" },
} as const;

export function GateTab({ api }: { api: ReadinessApi }) {
  const r = api.report;
  const [sel, setSel] = useState<number | null>(null);
  const [gate, setGate] = useState<GateReport | null>(null);
  const [err, setErr] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const stamp = r?.generatedAt;
  const gates = r?.gates;
  const current = gates?.find((g) => g.id === sel) ?? gates?.[0];

  useEffect(() => {
    if (!current) return;
    let live = true;
    fetch(`/api/brevo/readiness/gate?campaign=${current.id}`, { cache: "no-store" })
      .then(async (res) => {
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? "Failed");
        if (live) {
          setGate(j as GateReport);
          setErr("");
        }
      })
      .catch((e: Error) => {
        if (live) {
          setGate(null);
          setErr(e.message);
        }
      });
    return () => {
      live = false;
    };
    // the gate is read again whenever the readiness report was reloaded (after a confirmation, for example)
  }, [current?.id, stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const record = useCallback(
    async (how: "approve" | "override") => {
      if (!current) return;
      setBusy(true);
      setErr("");
      setDone("");
      try {
        const res = await fetch("/api/brevo/readiness/gate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ campaignId: current.id, how, reason }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error ?? "Failed");
        setReason("");
        setDone(how === "approve" ? "Go-ahead recorded in the log. Nothing was sent: sending still happens in Brevo." : "Override recorded in the log with your reason. Nothing was sent: sending still happens in Brevo.");
        await api.reload();
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Failed");
      } finally {
        setBusy(false);
      }
    },
    [current, reason, api],
  );

  if (!r || !r.configured || r.error) return <NotConnected api={api} />;
  if (!r.gates.length) return <Empty>No draft or scheduled campaign in Brevo. The gate opens here as soon as one is created.</Empty>;
  const v = gate ? VERDICT[gate.verdict] : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
          <span className="font-semibold">Campaign</span>
          <select value={current?.id ?? ""} onChange={(e) => (setSel(Number(e.target.value)), setDone(""))} aria-label="Campaign" className="h-8 min-w-0 max-w-xl flex-1 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold">
            {r.gates.map((g) => (
              <option key={g.id} value={g.id}>
                {VERDICT[g.verdict].label} · {g.name} · {g.status}
                {g.date ? ` ${fmtDate(g.date)}` : ""}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[12px] text-muted">{r.gates.length >= 60 ? "The 60 most relevant draft and scheduled campaigns." : `${r.gates.length} draft and scheduled campaigns.`}</p>
      </div>

      {err && <Notice tone="red">{err}</Notice>}
      {done && <Notice tone="blue">{done}</Notice>}
      {!gate && !err && <p className="py-6 text-center text-sm text-muted">Loading the gate…</p>}
      {gate && v && (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className={cn("text-[22px] font-extrabold", v.cls)}>{v.label}</p>
                <p className="text-[12.5px] text-muted">
                  {gate.audienceUpperBound == null ? "Audience size not known from the lists." : `${fmtNum(gate.audienceUpperBound)} contacts on the lists at most.`} Sender {gate.campaign.senderEmail || "not set"} · {gate.domain ?? "no domain"} · {gate.campaign.status}
                  {gate.campaign.date ? ` ${fmtDate(gate.campaign.date)}` : ""}
                </p>
                <p className="text-[12.5px] text-muted">Lists: {gate.campaign.lists.map((l) => `${l.name} (${fmtNum(l.contacts)})`).join(", ") || "none"}</p>
              </div>
              <span className="flex-1" />
              {r.canEdit ? (
                gate.verdict !== "BLOCKED" ? (
                  <Button variant="primary" disabled={busy} onClick={() => void record("approve")}>
                    Record go-ahead
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <input value={reason} onChange={(e) => setReason(e.target.value)} disabled={!r.canAdmin} placeholder="Reason for an override (kept in the log)" aria-label="Reason for an override" maxLength={500} className={cn(inputCls, "w-72 max-w-full")} />
                    <Button disabled={busy || !r.canAdmin || reason.trim().length < 10} onClick={() => void record("override")} title={r.canAdmin ? (reason.trim().length < 10 ? "Write the reason first (at least a short sentence)" : undefined) : "Only an administrator can override a blocked campaign"}>
                      Override and log
                    </Button>
                    {!r.canAdmin && <p className="w-full text-[12px] text-muted">Only an administrator can override a blocked campaign.</p>}
                  </div>
                )
              ) : (
                <p className="text-[12.5px] text-muted">Only an administrator or editor can record a go-ahead, and only an administrator can override a blocked campaign.</p>
              )}
            </div>
          </Card>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">Gate check</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Evidence</th>
                  <th className="px-3 py-2">To fix</th>
                </tr>
              </thead>
              <tbody>
                {gate.items.map((i) => (
                  <tr key={i.id} className="border-t border-line align-top">
                    <td className="min-w-[220px] max-w-[340px] px-3 py-2.5">
                      <p className="font-semibold">
                        {i.label}
                        {!i.required && <span className="ml-1.5 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">optional</span>}
                      </p>
                      <KindChip kind={i.kind} />
                      {i.manualId && <ManualControl manualId={i.manualId} status={i.status} confirmedBy={i.confirmedBy} confirmedAt={i.confirmedAt} canEdit={r.canEdit} onDone={() => api.reload()} />}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusPill status={i.status} />
                    </td>
                    <td className="min-w-[240px] max-w-[460px] px-3 py-2.5">
                      <Evidence text={i.evidence} />
                    </td>
                    <td className="min-w-[160px] px-3 py-2.5 text-[12px] text-muted">{i.status === "PASS" ? "" : i.remediation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-muted">Recording a go-ahead does not send anything; sending still happens in Brevo. A blocked campaign can only go ahead with a written override reason. Unknown counts as not passed. Rules {gate.ruleVersion}.</p>
        </>
      )}

      {!!r.gateLog.length && (
        <div>
          <h2 className="mb-2 text-[15px] font-bold">
            Launch decisions log <span className="text-[12px] font-normal text-muted">{r.gateLog.length < r.gateLogTotal ? `newest ${r.gateLog.length} of ${r.gateLogTotal}` : r.gateLogTotal}</span>
          </h2>
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow)]">
            <table className="w-full min-w-[760px] border-collapse text-left text-[12.5px]">
              <thead className="bg-surface-2 text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  {["When", "Campaign", "Gate said", "Decision", "By", "Reason", "Rules"].map((h) => (
                    <th key={h} className="px-3 py-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.gateLog.map((d) => (
                  <tr key={d.at + d.campaignId} className="border-t border-line align-top">
                    <td className="whitespace-nowrap px-3 py-2">{fmtTime(d.at)}</td>
                    <td className="px-3 py-2">{d.name}</td>
                    <td className="px-3 py-2">{VERDICT[d.verdict].label}</td>
                    <td className="px-3 py-2">{d.how === "override" ? <Badge tone="bad">Override</Badge> : <Badge tone="good">Go-ahead</Badge>}</td>
                    <td className="px-3 py-2">{d.by}</td>
                    <td className="max-w-[320px] px-3 py-2">{d.reason}</td>
                    <td className="px-3 py-2 text-muted">{d.rule}{d.settingsVersion ? ` · thresholds v${d.settingsVersion}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Setup: sources, thresholds, ramp plan ----------

export function SetupTab({ api }: { api: ReadinessApi }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const r = api.report;
  if (!r) return <NotConnected api={api} />;
  // the form restarts from the saved settings whenever their version changes
  return <SetupForm key={r.settings.version} api={api} r={r} msg={msg} setMsg={setMsg} />;
}

function SetupForm({ api, r, msg, setMsg }: { api: ReadinessApi; r: ReadinessReport; msg: { ok: boolean; text: string } | null; setMsg: (m: { ok: boolean; text: string } | null) => void }) {
  const [t, setT] = useState<Thresholds>(r.settings.thresholds);
  const [ramp, setRamp] = useState<RampStage[]>(r.settings.ramp);
  const [busy, setBusy] = useState(false);
  // thresholds and the ramp plan decide what counts as a failure, so only an administrator changes them
  const canEdit = r.canAdmin;

  const save = async (body: unknown, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/brevo/readiness/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Failed");
      setMsg({ ok: true, text: done });
      await api.reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };
  const setStageTo = (i: number, to: number) =>
    setRamp((rs) => rs.map((s, k) => (k === i ? { ...s, to } : k === i + 1 ? { ...s, from: to + 1 } : s)));
  const setStageMax = (i: number, max: number) => setRamp((rs) => rs.map((s, k) => (k === i ? { ...s, max } : s)));
  const addStage = () =>
    setRamp((rs) => {
      const last = rs[rs.length - 1];
      return [...rs.slice(0, -1), { ...last, to: last.from + 13 }, { from: last.from + 14, to: 99999, max: last.max * 2 }];
    });
  const removeStage = () => setRamp((rs) => (rs.length > 1 ? [...rs.slice(0, -2), { ...rs[rs.length - 2], to: 99999 }] : rs));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Sources" hint="Where each check gets its evidence, and what each source needs." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead className="text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="py-1.5">Source</th>
                <th>State</th>
                <th>Now</th>
                <th>What it needs</th>
              </tr>
            </thead>
            <tbody>
              {r.sources.map((s) => (
                <tr key={s.id} className="border-t border-line align-top">
                  <td className="py-2 pr-3 font-semibold">{s.name}</td>
                  <td className="pr-3">
                    <Badge tone={s.state === "connected" ? "good" : s.state === "partial" ? "warn" : "neutral"}>{s.state}</Badge>
                  </td>
                  <td className="max-w-[300px] pr-3 text-[12.5px]">{s.detail}</td>
                  <td className="max-w-[360px] text-[12.5px] text-muted">{s.needs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[12px] text-muted">Read only: nothing here sends email, edits a campaign or changes DNS. The Brevo key stays on the server and is never sent to this page.</p>
      </Card>

      {msg && <Notice tone={msg.ok ? "blue" : "red"}>{msg.text}</Notice>}
      {!canEdit && <Notice tone="amber">{r.canEdit ? "Only an administrator can change the thresholds and the ramp plan. You can read them here." : "Your account is view-only. Only an administrator can change the thresholds and the ramp plan."}</Notice>}

      <Card>
        <CardHeader
          title="Thresholds"
          hint={`From the TRITORC deliverability playbook; change them if the policy changes. Version ${r.settings.version}${r.settings.updatedAt ? `, last changed by ${r.settings.updatedBy} on ${fmtTime(r.settings.updatedAt)}` : ", defaults"}.`}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {THRESHOLD_FIELDS.map((f) => (
            <label key={f.key} className="block text-[12px]">
              <span className="font-semibold">
                {f.label} <span className="font-normal text-muted">({f.unit})</span>
              </span>
              <input type="number" min={f.min} max={f.max} step={f.step} value={t[f.key]} disabled={!canEdit || busy} onChange={(e) => setT({ ...t, [f.key]: e.target.value === "" ? NaN : Number(e.target.value) })} className={cn(inputCls, "mt-1")} />
              <span className="mt-0.5 block text-[11px] leading-snug text-muted">{f.hint}</span>
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" disabled={!canEdit || busy} onClick={() => void save({ thresholds: t }, "Thresholds saved. The checks use them from now on.")}>
            Save thresholds
          </Button>
          <Button disabled={!canEdit || busy} onClick={() => window.confirm("Put the thresholds and the ramp plan back to the playbook defaults?") && void save({ reset: true }, "Thresholds and ramp plan are back to the defaults.")}>
            <RefreshCw className="size-4" /> Reset to defaults
          </Button>
        </div>
        <p className="mt-2 text-[11.5px] text-muted">These are TRITORC&apos;s internal operating levels, not limits set by Gmail, Yahoo, Microsoft or Brevo, and not legal requirements.</p>
      </Card>

      <Card>
        <CardHeader title="Warm-up ramp plan" hint="Maximum emails a day for each stage, counted in days since the domain's first send. TRITORC's own plan." />
        <table className="w-full max-w-xl text-left text-[13px]">
          <thead className="text-[11px] uppercase tracking-wide text-muted">
            <tr>
              <th className="py-1">Stage</th>
              <th>From day</th>
              <th>To day</th>
              <th>Max emails a day</th>
            </tr>
          </thead>
          <tbody>
            {ramp.map((s, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 font-bold">{i + 1}</td>
                <td>{s.from}</td>
                <td className="pr-3">{i === ramp.length - 1 ? "onwards" : <input type="number" min={s.from} value={s.to} disabled={!canEdit || busy} onChange={(e) => setStageTo(i, Number(e.target.value))} className={cn(inputCls, "w-24")} aria-label={`Stage ${i + 1} last day`} />}</td>
                <td>
                  <input type="number" min={1} value={s.max} disabled={!canEdit || busy} onChange={(e) => setStageMax(i, Number(e.target.value))} className={cn(inputCls, "w-28")} aria-label={`Stage ${i + 1} daily maximum`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" disabled={!canEdit || busy} onClick={() => void save({ ramp }, "Ramp plan saved.")}>
            Save ramp plan
          </Button>
          <Button disabled={!canEdit || busy || ramp.length >= 12} onClick={addStage}>
            <Plus className="size-4" /> Add stage
          </Button>
          <Button disabled={!canEdit || busy || ramp.length <= 1} onClick={removeStage}>
            <Trash2 className="size-4" /> Remove last stage
          </Button>
          <Button variant="ghost" disabled={!canEdit || busy} onClick={() => setRamp(DEFAULT_RAMP)}>
            Load default plan
          </Button>
        </div>
        <p className="mt-2 text-[11.5px] text-muted">Move up a stage only when bounces and complaints stay healthy and a person approves the stage (Warm-up tab).</p>
      </Card>

      <Card>
        <CardHeader title="Changes to thresholds and the ramp plan" hint={`Who changed what and when, newest first (${r.settings.historyTotal} in all). Each launch decision records the version in force.`} />
        {r.settings.history.length ? (
          <ul className="divide-y divide-line text-[12.5px]">
            {r.settings.history.map((h) => (
              <li key={h.version + h.at} className="py-2">
                <p className="font-semibold">
                  Version {h.version} · {fmtTime(h.at)} · {h.by}
                </p>
                {h.changes.map((c) => (
                  <p key={c.key} className="break-words text-muted">
                    {c.key}: {c.from ? `${c.from} → ` : ""}
                    {c.to}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-muted">No change yet: the playbook defaults are in force.</p>
        )}
      </Card>
    </div>
  );
}
