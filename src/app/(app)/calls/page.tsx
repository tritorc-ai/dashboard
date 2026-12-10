"use client";

import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { BarList, Button, Card, CardHeader, Empty, PageHeader } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { MiniBars } from "@/components/mini-bars";
import { usePeriod } from "@/components/period-bar";
import { downloadCsv, toCsv } from "@/lib/csv";
import type { RunoCall, RunoData } from "@/lib/server/runo";

const n = (v: number) => v.toLocaleString("en-IN");
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "-");
const dur = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`;
};
const ist = (t: number) => new Date((t + 19800) * 1000);
const dayOf = (t: number) => ist(t).toISOString().slice(0, 10);
const fmtDate = (d: string) => d.split("-").reverse().join("-");
const connected = (c: RunoCall) => c.type !== "missed" && c.d > 0;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CallsPage() {
  const { range, bar } = usePeriod(30, [7, 30, 90]);
  const [data, setData] = useState<RunoData | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr("");
    fetch(`/api/runo?from=${range.from}&to=${range.to}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Could not reach Runo.");
        return j as RunoData;
      })
      .then((j) => {
        if (!alive) return;
        setData(j);
        // Runo is read one day at a time in the background: ask again until every day is in
        if (j.pending > 0) setTimeout(() => alive && setTick((x) => x + 1), 6000);
      })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : "Could not reach Runo."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [range.from, range.to, tick]);

  const calls = useMemo(() => data?.calls ?? [], [data]);

  const s = useMemo(() => {
    const talk = calls.filter(connected);
    const talkSecs = talk.reduce((a, c) => a + c.d, 0);
    const out = calls.filter((c) => c.type === "outgoing");
    const inc = calls.filter((c) => c.type === "incoming");
    const missed = calls.filter((c) => c.type === "missed");
    const perDay = new Map<string, number>();
    const hours = Array.from({ length: 24 }, () => 0);
    const wd = Array.from({ length: 7 }, () => 0);
    for (const c of calls) {
      perDay.set(dayOf(c.t), (perDay.get(dayOf(c.t)) ?? 0) + 1);
      hours[ist(c.t).getUTCHours()]++;
      wd[(ist(c.t).getUTCDay() + 6) % 7]++;
    }
    const agents = new Map<string, RunoCall[]>();
    for (const c of calls) agents.set(c.agent, [...(agents.get(c.agent) ?? []), c]);
    // a missed call is "to return" when nobody spoke to that number afterwards
    const spoke = new Map<string, number>();
    for (const c of calls) if (connected(c) || c.type === "outgoing") spoke.set(c.who + c.name, Math.max(spoke.get(c.who + c.name) ?? 0, c.t));
    const toReturn = missed.filter((c) => (spoke.get(c.who + c.name) ?? 0) < c.t).sort((a, b) => b.t - a.t);
    return {
      out,
      inc,
      missed,
      talk,
      talkSecs,
      avgTalk: talk.length ? talkSecs / talk.length : 0,
      people: new Set(calls.map((c) => c.who + c.name)).size,
      days: [...perDay].sort((a, b) => a[0].localeCompare(b[0])),
      hours,
      wd,
      agents: [...agents].map(([name, list]) => ({ name, list, talk: list.filter(connected) })).sort((a, b) => b.list.length - a.list.length),
      toReturn,
      reached: out.filter(connected).length,
    };
  }, [calls]);

  const exportCsv = () =>
    downloadCsv(
      `tritorc-calls-${range.from}-to-${range.to}.csv`,
      toCsv(["Date", "Time (IST)", "Agent", "Type", "Talk time (s)", "Customer", "Number ending"], calls.map((c) => [dayOf(c.t), ist(c.t).toISOString().slice(11, 16), c.agent, c.type, c.d, c.name, c.who])),
    );

  return (
    <>
      <PageHeader
        title="Calls (Runo)"
        description="Calls made and received through Runo: how many, how many connected, talk time and missed calls still to return. Runo only gives finished days, so today is not included. Phone numbers are shown by their last four digits only."
        actions={
          <Button size="sm" onClick={exportCsv} disabled={!calls.length}>
            <Download className="size-4" /> CSV
          </Button>
        }
      />
      {err && (
        <p role="alert" className="mb-4 rounded-[4px] border-2 border-ink bg-[#ffb4ab] px-3 py-2 text-[13px] text-[#111]">
          {err}
        </p>
      )}
      {data && !data.configured && (
        <Card>
          <CardHeader title="Runo is not connected yet" />
          <p className="text-sm text-muted">
            Add <code>RUNO_API_KEY</code> to the dashboard&apos;s <code>.env.local</code> (and the server copy), then reload this page.
          </p>
        </Card>
      )}
      {(!data || data.configured) && (
        <div className="space-y-4">
          {bar}
          {loading && !data && <PageLoading />}
          {data && data.pending > 0 && <p className="text-sm text-muted">Still reading {data.pending} day{data.pending === 1 ? "" : "s"} from Runo (it allows about one a second). The numbers below fill in as they arrive, and the next visit is instant.</p>}
          {data?.configured && (
            <>
              {data.failedDays.length > 0 && (
                <p role="alert" className="text-sm text-bad">
                  Runo could not give {data.failedDays.length} day{data.failedDays.length === 1 ? "" : "s"} ({data.failedDays.slice(0, 5).map(fmtDate).join(", ")}
                  {data.failedDays.length > 5 ? "…" : ""}). Those days are missing from the numbers; reload to try again.
                </p>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                {[
                  { label: "Calls", value: n(calls.length), sub: `${n(s.people)} different people` },
                  { label: "Outgoing", value: n(s.out.length), sub: `${pct(s.reached, s.out.length)} picked up` },
                  { label: "Incoming", value: n(s.inc.length), sub: "answered by us" },
                  { label: "Missed", value: n(s.missed.length), sub: `${pct(s.missed.length, s.missed.length + s.inc.length)} of calls coming in` },
                  { label: "Talk time", value: dur(s.talkSecs), sub: `${n(s.talk.length)} connected calls` },
                  { label: "Average call", value: s.talk.length ? dur(s.avgTalk) : "-", sub: "connected calls only" },
                ].map((k) => (
                  <Card key={k.label}>
                    <p className="text-xs font-semibold text-muted">{k.label}</p>
                    <p className="mt-1 text-2xl font-semibold tabular">{k.value}</p>
                    <p className="mt-1 text-xs text-muted">{k.sub}</p>
                  </Card>
                ))}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Calls per day" />
                  {s.days.length ? <MiniBars label="Calls per day" items={s.days.map(([d, v]) => ({ label: d.slice(8) + "/" + d.slice(5, 7), value: v, title: `${fmtDate(d)}: ${v}` }))} /> : <Empty>No calls in this period</Empty>}
                </Card>
                <Card>
                  <CardHeader title="When calls happen" hint="Hour of the day, India time" />
                  <MiniBars label="Calls by hour" items={s.hours.map((v, h) => ({ label: String(h), value: v, title: `${h}:00 to ${h}:59 — ${v}` }))} />
                </Card>
                <Card>
                  <CardHeader title="Call outcome" />
                  <BarList
                    items={[
                      { label: "Outgoing, picked up", value: s.reached },
                      { label: "Outgoing, not picked up", value: s.out.length - s.reached },
                      { label: "Incoming, answered", value: s.inc.length },
                      { label: "Missed", value: s.missed.length },
                    ]}
                    format={(v) => String(v)}
                  />
                </Card>
                <Card>
                  <CardHeader title="Busiest weekdays" />
                  <MiniBars label="Calls by weekday" items={s.wd.map((v, i) => ({ label: WEEKDAYS[i], value: v }))} />
                </Card>
              </div>

              <Card className="overflow-x-auto">
                <CardHeader title="By person" />
                {s.agents.length ? (
                  <table className="w-full min-w-[620px] text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                        <th className="py-2 pr-3 font-medium">Name</th>
                        {["Calls", "Outgoing", "Incoming", "Missed", "Picked up", "Talk time", "Average"].map((h) => (
                          <th key={h} className="py-2 pr-3 text-right font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="tabular">
                      {s.agents.map((a) => {
                        const o = a.list.filter((c) => c.type === "outgoing");
                        const secs = a.talk.reduce((t, c) => t + c.d, 0);
                        return (
                          <tr key={a.name} className="border-b border-line last:border-0 hover:bg-surface-2">
                            <td className="py-2 pr-3 font-medium">{a.name}</td>
                            <td className="py-2 pr-3 text-right">{n(a.list.length)}</td>
                            <td className="py-2 pr-3 text-right">{n(o.length)}</td>
                            <td className="py-2 pr-3 text-right">{n(a.list.filter((c) => c.type === "incoming").length)}</td>
                            <td className="py-2 pr-3 text-right">{n(a.list.filter((c) => c.type === "missed").length)}</td>
                            <td className="py-2 pr-3 text-right">{pct(o.filter(connected).length, o.length)}</td>
                            <td className="py-2 pr-3 text-right">{dur(secs)}</td>
                            <td className="py-2 pr-3 text-right">{a.talk.length ? dur(secs / a.talk.length) : "-"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <Empty>No calls in this period</Empty>
                )}
              </Card>

              <Card className="overflow-x-auto">
                <CardHeader title="Missed calls still to return" hint="Missed calls where nobody has spoken to that number since, newest first." />
                {s.toReturn.length ? (
                  <table className="w-full min-w-[480px] text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                        <th className="py-2 pr-3 font-medium">When (India time)</th>
                        <th className="py-2 pr-3 font-medium">Customer</th>
                        <th className="py-2 pr-3 font-medium">Number ending</th>
                        <th className="py-2 font-medium">Rang on the line of</th>
                      </tr>
                    </thead>
                    <tbody className="tabular">
                      {s.toReturn.slice(0, 40).map((c, i) => (
                        <tr key={i} className="border-b border-line last:border-0 hover:bg-surface-2">
                          <td className="whitespace-nowrap py-2 pr-3">{fmtDate(dayOf(c.t))} {ist(c.t).toISOString().slice(11, 16)}</td>
                          <td className="py-2 pr-3">{c.name || "Unknown"}</td>
                          <td className="py-2 pr-3">{c.who ? `…${c.who}` : ""}</td>
                          <td className="py-2">{c.agent}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <Empty>No missed calls waiting in this period</Empty>
                )}
              </Card>
            </>
          )}
        </div>
      )}
    </>
  );
}
