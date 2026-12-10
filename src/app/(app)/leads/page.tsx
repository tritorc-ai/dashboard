"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { BarList, Button, Card, CardHeader, Empty, PageHeader } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { downloadCsv, toCsv } from "@/lib/csv";
import { cn } from "@/lib/cn";
import type { LeadDesk, LdLead } from "@/lib/server/leaddesk";

const PERIODS = [
  { id: "30", label: "Last 30 days", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
  { id: "365", label: "Last 12 months", days: 365 },
  { id: "all", label: "All time", days: 0 },
];
const inr = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString("en-IN")}`);
const fmtDate = (d: string) => (d ? d.split("-").reverse().join("-") : "");
const isWon = (l: LdLead) => /won|^sale/i.test(l.disposition) || l.revenue > 0;
const isLost = (l: LdLead) => /lost/i.test(l.disposition);
const isRej = (l: LdLead) => /reject|junk|unqual/i.test(l.disposition);

function count(leads: LdLead[], key: (l: LdLead) => string, top = 8) {
  const m = new Map<string, number>();
  for (const l of leads) {
    const k = key(l) || "Not set";
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([label, value]) => ({ label, value }));
}

export default function LeadsPage() {
  const [data, setData] = useState<LeadDesk | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState("90");
  const [q, setQ] = useState("");

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/leaddesk${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not reach Lead Desk.");
      setData(j);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not reach Lead Desk.");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const leads = useMemo(() => {
    const days = PERIODS.find((p) => p.id === period)?.days ?? 0;
    const from = days ? new Date(Date.now() - days * 864e5).toISOString().slice(0, 10) : "";
    const needle = q.trim().toLowerCase();
    return (data?.leads ?? [])
      .filter((l) => (!from || l.date >= from) && (!needle || [l.company, l.name, l.country, l.source, l.salesperson, l.product, l.no].join(" ").toLowerCase().includes(needle)))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [data, period, q]);

  const stats = useMemo(() => {
    const won = leads.filter(isWon).length;
    const lost = leads.filter(isLost).length;
    const quoted = leads.filter((l) => l.quoted);
    const byMonth = new Map<string, number>();
    for (const l of leads) byMonth.set(l.date.slice(0, 7), (byMonth.get(l.date.slice(0, 7)) ?? 0) + 1);
    return {
      won,
      quotedValue: quoted.reduce((s, l) => s + l.quoteInr, 0),
      revenue: leads.reduce((s, l) => s + l.revenue, 0),
      winRate: won + lost ? `${Math.round((won / (won + lost)) * 100)}%` : "-",
      rejected: leads.filter(isRej).length,
      months: [...byMonth].sort((a, b) => a[0].localeCompare(b[0])).slice(-12),
    };
  }, [leads]);

  if (!data && !err) return <PageLoading />;

  const exportCsv = () =>
    downloadCsv(
      `tritorc-leads-${period}.csv`,
      toCsv(["Lead No", "Date", "Company", "Name", "Country", "Source", "Source medium", "Salesperson", "Product", "Disposition", "Quote value (INR)", "Revenue (INR)", "Next follow-up"], leads.map((l) => [l.no, l.date, l.company, l.name, l.country, l.source, l.medium, l.salesperson, l.product, l.disposition, l.quoteInr, l.revenue, l.followUp])),
    );

  const maxMonth = Math.max(...stats.months.map((m) => m[1]), 1);

  return (
    <>
      <PageHeader
        title="Leads (Lead Desk)"
        description="Live from the Marketing CRM, read-only: where leads come from, who is handling them and what they turn into. E-mail addresses and phone numbers are never brought into this dashboard."
        actions={
          <>
            {PERIODS.map((p) => (
              <Button key={p.id} size="sm" variant={period === p.id ? "primary" : "outline"} onClick={() => setPeriod(p.id)}>
                {p.label}
              </Button>
            ))}
            <Button size="sm" onClick={() => void load(true)} disabled={busy}>
              <RefreshCw className={cn("size-4", busy && "animate-spin")} /> Refresh
            </Button>
            <Button size="sm" onClick={exportCsv} disabled={!leads.length}>
              <Download className="size-4" /> CSV
            </Button>
          </>
        }
      />

      {err && (
        <p role="alert" className="mb-4 rounded-[4px] border-2 border-ink bg-[#ffb4ab] px-3 py-2 text-[13px] text-[#111]">
          {err}
        </p>
      )}

      {data && !data.configured && (
        <Card>
          <CardHeader title="Lead Desk is not connected yet" />
          <p className="text-sm text-muted">
            Add <code>LEADDESK_API_URL</code> and <code>LEADDESK_API_KEY</code> to the dashboard&apos;s <code>.env.local</code> (and the server copy), then reload this page. The URL is{" "}
            <code>https://leaddesk.tritorc.com/api/terminal/marketing-crm</code>; the key is the <code>TERMINAL_API_KEY</code> on the Lead Desk server.
          </p>
        </Card>
      )}

      {data?.configured && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "Leads in period", value: String(leads.length), sub: `${data.total.toLocaleString("en-IN")} in Lead Desk overall` },
              { label: "Win rate", value: stats.winRate, sub: `${stats.won} won · ${stats.rejected} rejected or junk` },
              { label: "Quoted value", value: inr(stats.quotedValue), sub: `${leads.filter((l) => l.quoted).length} quotations sent` },
              { label: "Revenue won", value: inr(stats.revenue), sub: "from leads in this period" },
            ].map((k) => (
              <Card key={k.label}>
                <p className="text-xs font-semibold text-muted">{k.label}</p>
                <p className="mt-1 text-2xl font-semibold tabular">{k.value}</p>
                <p className="mt-1 text-xs text-muted">{k.sub}</p>
              </Card>
            ))}
          </div>

          {data.kpis.length > 0 && (
            <Card>
              <CardHeader title="Right now in Lead Desk" hint="Lead Desk's own summary, independent of the period above." />
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {data.kpis.map((k) => (
                  <div key={k.label} className="rounded-xl border border-line p-3">
                    <p className="text-xs font-semibold text-muted">{k.label}</p>
                    <p className="mt-0.5 text-xl font-semibold tabular">{k.value}</p>
                    <p className={cn("text-xs", k.good ? "text-good" : "text-bad")}>{k.sub}</p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Leads per month" />
              {stats.months.length ? (
                <div className="flex h-40 items-end gap-2" role="img" aria-label="Leads per month">
                  {stats.months.map(([m, v]) => (
                    <div key={m} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
                      <span className="text-[11px] tabular text-muted">{v}</span>
                      <span className="w-full rounded-t bg-brand" style={{ height: `${(v / maxMonth) * 100}%`, minHeight: 2 }} />
                      <span className="text-[10.5px] text-muted">{m.slice(5)}/{m.slice(2, 4)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty>No leads in this period</Empty>
              )}
            </Card>
            <Card>
              <CardHeader title="Where leads come from" hint="Lead source, as filled in Lead Desk. Social platforms show up here by name." />
              <BarList items={count(leads, (l) => l.source)} format={(n) => String(n)} />
            </Card>
            <Card>
              <CardHeader title="Top countries" />
              <BarList items={count(leads, (l) => l.country)} format={(n) => String(n)} />
            </Card>
            <Card>
              <CardHeader title="Outcome" />
              <BarList items={count(leads, (l) => l.disposition)} format={(n) => String(n)} />
            </Card>
            <Card>
              <CardHeader title="Products asked about" />
              <BarList items={count(leads, (l) => l.product)} format={(n) => String(n)} />
            </Card>
            <Card>
              <CardHeader title="By salesperson" />
              <BarList items={count(leads, (l) => l.salesperson)} format={(n) => String(n)} />
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Leads"
              hint={`${leads.length.toLocaleString("en-IN")} in this period`}
              action={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search leads" className="h-8 w-48 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold outline-none focus:border-brand" />}
            />
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-[13px]">
                <thead className="sticky top-0 bg-surface-2 text-xs text-muted">
                  <tr>
                    {["Date", "Company", "Name", "Country", "Source", "Salesperson", "Product", "Outcome", "Quote"].map((h) => (
                      <th key={h} className="px-2 py-2 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {leads.slice(0, 300).map((l, i) => (
                    <tr key={l.no || i} className="border-t border-line">
                      <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(l.date)}</td>
                      <td className="px-2 py-1.5 font-medium">{l.company}</td>
                      <td className="px-2 py-1.5">{l.name}</td>
                      <td className="px-2 py-1.5">{l.country}</td>
                      <td className="px-2 py-1.5">{l.source}</td>
                      <td className="px-2 py-1.5">{l.salesperson}</td>
                      <td className="px-2 py-1.5">{l.product}</td>
                      <td className="px-2 py-1.5">{l.disposition}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 tabular">{l.quoteInr ? inr(l.quoteInr) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!leads.length && <Empty>No leads match</Empty>}
              {leads.length > 300 && <p className="px-2 py-2 text-xs text-muted">Showing the latest 300. Use CSV for all {leads.length}.</p>}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
