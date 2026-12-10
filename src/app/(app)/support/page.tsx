"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { BarList, Button, Card, CardHeader, Empty, PageHeader } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { MiniBars } from "@/components/mini-bars";
import { usePeriod } from "@/components/period-bar";
import { cn } from "@/lib/cn";
import type { ZdData, ZdTicket } from "@/lib/server/zendesk";

const n = (v: number) => v.toLocaleString("en-IN");
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "-");
const fmtDate = (d: string) => d.slice(0, 10).split("-").reverse().join("-");
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** minutes as 40 s, 3 min 20 s, 8 min, 3.5 h, 2.1 days */
const span = (m: number | null) =>
  m == null ? "-" : m < 1 ? `${Math.round(m * 60)} s` : m < 10 ? `${Math.floor(Math.round(m * 60) / 60)} min ${Math.round(m * 60) % 60} s` : m < 90 ? `${Math.round(m)} min` : m < 2880 ? `${(m / 60).toFixed(1)} h` : `${(m / 1440).toFixed(1)} days`;
const istHour = (iso: string) => new Date(new Date(iso).getTime() + 19800000).getUTCHours();
const weekStart = (iso: string) => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

export default function SupportPage() {
  const [data, setData] = useState<ZdData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const { range, bar } = usePeriod(365, [30, 90, 180, 365]);

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/zendesk${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not reach Zendesk.");
      setData(j);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach Zendesk.");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const tickets = useMemo<ZdTicket[]>(() => (data?.tickets ?? []).filter((t) => t.createdAt.slice(0, 10) >= range.from && t.createdAt.slice(0, 10) <= range.to), [data, range.from, range.to]);

  const s = useMemo(() => {
    const open = tickets.filter((t) => t.status !== "closed" && t.status !== "solved");
    const measured = tickets.filter((t) => t.hasMetrics);
    const answered = measured.filter((t) => t.replies > 0);
    const weeks = new Map<string, number>();
    const hours = Array.from({ length: 24 }, () => 0);
    for (const t of tickets) {
      weeks.set(weekStart(t.createdAt), (weeks.get(weekStart(t.createdAt)) ?? 0) + 1);
      hours[istHour(t.createdAt)]++;
    }
    const fr = tickets.map((t) => t.firstReplyMin).filter((x): x is number => x != null);
    const bucket = (lo: number, hi: number) => fr.filter((x) => x >= lo && x < hi).length;
    return {
      open,
      answered,
      measured: measured.length,
      idle: tickets.filter((t) => t.reminded).length,
      reopened: tickets.filter((t) => t.reopens > 0).length,
      medReply: median(fr),
      medResolve: median(tickets.map((t) => t.resolveMin).filter((x): x is number => x != null)),
      avgReplies: measured.length ? measured.reduce((a, t) => a + t.replies, 0) / measured.length : 0,
      weeks: [...weeks].sort((a, b) => a[0].localeCompare(b[0])).slice(-26),
      hours,
      speed: [
        { label: "Within 5 minutes", value: bucket(0, 5) },
        { label: "5 to 60 minutes", value: bucket(5, 60) },
        { label: "1 to 24 hours", value: bucket(60, 1440) },
        { label: "Over 1 day", value: bucket(1440, Infinity) },
        { label: "No reply yet", value: measured.length - fr.length },
      ],
      oldestOpen: [...open].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 20),
    };
  }, [tickets]);

  if (!data && !err) return <PageLoading />;
  const total = tickets.length;

  return (
    <>
      <PageHeader
        title="Support (Zendesk)"
        description="Conversations customers start on the website chat: how many, how fast we reply and how many are still open. Names, e-mail addresses and message text are never brought into this dashboard."
        actions={
          <Button size="sm" onClick={() => void load(true)} disabled={busy}>
            <RefreshCw className={cn("size-4", busy && "animate-spin")} /> Refresh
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
          <CardHeader title="Zendesk is not connected yet" />
          <p className="text-sm text-muted">
            Add <code>ZENDESK_SUBDOMAIN</code>, <code>ZENDESK_CLIENT_ID</code> and <code>ZENDESK_CLIENT_SECRET</code> to the dashboard&apos;s <code>.env.local</code> (and the server copy), then reload this page.
          </p>
        </Card>
      )}
      {data?.configured && (
        <div className="space-y-4">
          {bar}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              { label: "Conversations", value: n(total), sub: `${n(data.tickets.length)} since the start` },
              { label: "Still open", value: n(s.open.length), sub: `${pct(s.open.length, total)} of the period` },
              { label: "We replied to", value: pct(s.answered.length, s.measured), sub: `${n(s.answered.length)} of ${n(s.measured)} with reply data` },
              { label: "Median first reply", value: span(s.medReply), sub: "from the customer's first message" },
              { label: "Median time to solve", value: span(s.medResolve), sub: "solved conversations only" },
              { label: "Replies per chat", value: s.avgReplies.toFixed(1), sub: `${n(s.reopened)} reopened` },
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
              <CardHeader title="New conversations per week" />
              {s.weeks.length ? <MiniBars label="Conversations per week" items={s.weeks.map(([w, v]) => ({ label: w.slice(5).split("-").reverse().join("/"), value: v, title: `Week of ${fmtDate(w)}: ${v}` }))} /> : <Empty>No conversations in this period</Empty>}
            </Card>
            <Card>
              <CardHeader title="When customers write" hint="Hour of the day, India time" />
              <MiniBars label="Conversations by hour" items={s.hours.map((v, h) => ({ label: String(h), value: v, title: `${h}:00 to ${h}:59 — ${v}` }))} />
            </Card>
            <Card>
              <CardHeader title="How fast we reply" hint="Time to the first reply from the team" />
              <BarList items={s.speed} format={(v) => String(v)} />
            </Card>
            <Card>
              <CardHeader title="What happened to the conversations" />
              <BarList
                items={[
                  { label: "Solved / closed", value: total - s.open.length },
                  { label: "Still open", value: s.open.length },
                  { label: "Customer went quiet (reminders sent)", value: s.idle },
                  { label: "Reopened", value: s.reopened },
                ]}
                format={(v) => String(v)}
              />
              <p className="mt-3 text-xs text-muted">A conversation can be both open and quiet. Zendesk sends a reminder when a customer stops answering.</p>
            </Card>
          </div>

          <Card>
            <CardHeader title="Oldest open conversations" hint="The ones that have waited longest. Opens the ticket in Zendesk." />
            {s.oldestOpen.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                      <th className="py-2 pr-3 font-medium">Ticket</th>
                      <th className="py-2 pr-3 font-medium">Started</th>
                      <th className="py-2 pr-3 text-right font-medium">Waiting</th>
                      <th className="py-2 pr-3 text-right font-medium">Our replies</th>
                      <th className="py-2 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody className="tabular">
                    {s.oldestOpen.map((t) => (
                      <tr key={t.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                        <td className="py-2 pr-3">
                          <a href={`${data.agentBase}${t.id}`} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">
                            #{t.id}
                          </a>
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3">{fmtDate(t.createdAt)}</td>
                        <td className="py-2 pr-3 text-right">{span((now - new Date(t.createdAt).getTime()) / 60000)}</td>
                        <td className="py-2 pr-3 text-right">{t.replies}</td>
                        <td className="py-2 text-muted">{t.replies === 0 ? "Never replied to" : t.reminded ? "Customer went quiet" : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>Nothing open in this period</Empty>
            )}
          </Card>
          <p className="text-xs text-muted">Satisfaction ratings and per-agent figures are not shown: this connection can read tickets only, and no customer has been asked for a rating yet.</p>
        </div>
      )}
    </>
  );
}
