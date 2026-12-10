"use client";

import { useMemo, useState } from "react";
import { Badge, Card, CardHeader, Empty, PageHeader, Segmented, Select } from "@/components/ui";
import { FunnelChart, Stat, type FunnelStep } from "@/components/funnel-ui";
import { EmailFunnel } from "@/components/email-funnel";
import { PageLoading } from "@/components/loading";
import { useDashboard } from "@/lib/use-dashboard";
import { fmtCompact, fmtNum, fmtPct, ymd } from "@/lib/metrics";
import {
  contentFunnel,
  GENERAL_LINE,
  INDUSTRIES,
  PRODUCT_LINES,
  productLineOf,
  salesBy,
  salesFunnel,
  SOCIAL_SOURCES,
  STAGE_CONTENT,
  STAGES,
  stageOf,
  type SalesStats,
  type StageStats,
} from "@/lib/funnel";
import { buildSampleLeads } from "@/lib/sample-leads";
import type { FunnelStage } from "@/lib/types";

type Tab = "content" | "sales";
type ContentKind = "social" | "email";

/** Two date boxes that replace the page period on the funnels. */
function DateRangeBar({ custom, setCustom, pageFrom, pageTo }: { custom: { on: boolean; from: string; to: string }; setCustom: (c: { on: boolean; from: string; to: string }) => void; pageFrom: string; pageTo: string }) {
  const box = "h-8 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold outline-none focus:border-brand";
  const bad = custom.on && custom.from > custom.to;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Segmented
        label="Period"
        value={custom.on ? "custom" : "page"}
        onChange={(v) => setCustom({ ...custom, on: v === "custom", from: custom.from || pageFrom, to: custom.to || pageTo })}
        options={[
          { value: "page", label: "Page period" },
          { value: "custom", label: "Custom dates" },
        ]}
      />
      {custom.on ? (
        <>
          <input type="date" aria-label="From date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className={box} />
          <span className="text-sm text-muted">to</span>
          <input type="date" aria-label="To date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className={box} />
          {bad && <span role="alert" className="text-sm text-bad">The start date is after the end date.</span>}
        </>
      ) : (
        <span className="text-sm text-muted">
          {pageFrom.split("-").reverse().join("-")} to {pageTo.split("-").reverse().join("-")} (from the filter at the top of the page)
        </span>
      )}
    </div>
  );
}

const inr = (n: number | null) => (n == null ? "N/A" : `₹${fmtCompact(n)}`);
const SLATE = ["#1e2a3d", "#3a4a63", "#5b6b82"];
const STAGE_COLOR: Record<FunnelStage, string> = { Awareness: SLATE[0], Consideration: SLATE[1], Decision: SLATE[2] };
const ENGAGEMENT_COLORS = ["#1e2a3d", "#2f3e55", "#3f5069", "#4f607a", "#5b6b82", "#66758c"];

/* ---------- content funnel ---------- */

function StageAside({ s }: { s: StageStats }) {
  const ref = STAGE_CONTENT[s.stage];
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted">{ref.goal}</p>
      {s.posts ? (
        <>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
            <Stat label="Posts" value={fmtNum(s.posts)} />
            <Stat label="Reach" value={fmtCompact(s.reach)} />
            <Stat label="Eng. rate" value={fmtPct(s.rate)} />
            <Stat label="Clicks" value={fmtCompact(s.clicks)} />
            <Stat label="Leads" value={fmtNum(s.leads)} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {s.formats.map((f) => (
              <Badge key={f.format} tone="neutral" className="gap-1">
                {f.format} · {f.posts} · {fmtPct(f.rate, 1)}
              </Badge>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">No posts at this stage in the selected period.</p>
      )}
      <p className="text-[11px] leading-snug text-muted">
        <span className="font-semibold">Qualifies:</span> {ref.examples.join(" · ")}
      </p>
    </div>
  );
}

function ContentTab({ stages, total }: { stages: StageStats[]; total: StageStats }) {
  const steps: FunnelStep[] = stages.map((s) => ({
    label: s.stage,
    value: s.posts,
    text: `${fmtNum(s.posts)} posts`,
    color: STAGE_COLOR[s.stage],
    aside: <StageAside s={s} />,
  }));

  // what the audience did with those same posts, step by step (numbers differ by orders of magnitude, hence the log shape)
  const journey = [
    { label: "Reach / impressions", value: total.reach },
    { label: "Engagements", value: total.engagements },
    { label: "Link clicks", value: total.clicks },
    { label: "Website sessions", value: total.sessions },
    { label: "Leads", value: total.leads },
  ].filter((j): j is { label: string; value: number } => j.value != null && j.value > 0);
  const journeySteps: FunnelStep[] = journey.map((j, i) => ({ ...j, color: ENGAGEMENT_COLORS[i] }));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Content funnel by stage"
          hint="Every post in the selected period, sorted into awareness, consideration or decision from its category and format. Change a post's stage in its detail drawer."
        />
        <FunnelChart steps={steps} scale="even" rowHeight="h-28" showConversion={false} />
      </Card>

      <Card>
        <CardHeader
          title="Engagement funnel"
          hint="What the audience did with these posts: from seeing them to becoming a lead. The shape only shows the order of the steps; the widths are not to scale, so read the numbers. A step can be larger than the one above it (for example link clicks, which also count clicks that are not engagements)."
        />
        {journeySteps.length > 1 ? (
          <FunnelChart steps={journeySteps} scale="even" rowHeight="h-24" />
        ) : (
          <Empty>Not enough engagement data for this selection</Empty>
        )}
        <p className="mt-3 text-xs text-muted">
          Reach is added up across posts, so the same person can be counted twice. LinkedIn does not report reach, so its impressions are used. Clicks, sessions and leads appear only where the platform, Google Analytics or a manual entry supplies them.
        </p>
      </Card>
    </div>
  );
}

/* ---------- sales funnel ---------- */

function Breakdown({ title, rows }: { title: string; rows: { label: string; stats: SalesStats }[] }) {
  return (
    <Card className="overflow-x-auto">
      <CardHeader title={title} />
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
            <th className="py-2 pr-3 font-medium">&nbsp;</th>
            <th className="py-2 pr-3 text-right font-medium">Leads</th>
            <th className="py-2 pr-3 text-right font-medium">Quotations</th>
            <th className="py-2 pr-3 text-right font-medium">Sales</th>
            <th className="py-2 pr-3 text-right font-medium">Lead → sale</th>
            <th className="py-2 text-right font-medium">Sales value</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-line last:border-0 hover:bg-surface-2">
              <td className="py-2 pr-3 font-medium">{r.label}</td>
              <td className="py-2 pr-3 text-right">{fmtNum(r.stats.leads)}</td>
              <td className="py-2 pr-3 text-right">{fmtNum(r.stats.quotations)}</td>
              <td className="py-2 pr-3 text-right">{fmtNum(r.stats.sales)}</td>
              <td className="py-2 pr-3 text-right">{fmtPct(r.stats.leadToSale, 1)}</td>
              <td className="py-2 text-right">{inr(r.stats.salesValue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function SalesTab({
  stats,
  filtered,
  stageByLine,
  breakdowns,
  hasLeads,
}: {
  stats: SalesStats;
  filtered: boolean;
  stageByLine: { line: string; posts: Record<FunnelStage, number>; sales: SalesStats }[];
  breakdowns: { industry: ReturnType<typeof salesBy>; source: ReturnType<typeof salesBy> };
  hasLeads: boolean;
}) {
  const kpis = [
    { label: "Leads", value: fmtNum(stats.leads) },
    { label: "Quotations", value: fmtNum(stats.quotations), sub: inr(stats.quotedValue) },
    { label: "Sales", value: fmtNum(stats.sales), sub: inr(stats.salesValue) },
    { label: "Lead → quotation", value: fmtPct(stats.leadToQuote, 1) },
    { label: "Quotation → sale", value: fmtPct(stats.quoteToSale, 1) },
    { label: "Lead → sale", value: fmtPct(stats.leadToSale, 1) },
  ];
  const steps: FunnelStep[] = [
    {
      label: "Leads",
      value: stats.leads,
      color: "#1e2a3d",
      aside: <span className="text-muted">Enquiries received in the selected period</span>,
    },
    {
      label: "Quotations",
      value: stats.quotations,
      color: "#2563eb",
      aside: (
        <span className="text-muted">
          <b className="tabular text-ink">{fmtPct(stats.leadToQuote, 1)}</b> of leads · worth <b className="tabular text-ink">{inr(stats.quotedValue)}</b>
        </span>
      ),
    },
    {
      label: "Sales",
      value: stats.sales,
      color: "#059669",
      aside: (
        <span className="text-muted">
          <b className="tabular text-ink">{fmtPct(stats.quoteToSale, 1)}</b> of quotations · worth <b className="tabular text-ink">{inr(stats.salesValue)}</b>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow)]">
            <div className="text-xs text-muted">{k.label}</div>
            <div className="tabular mt-1 text-xl font-semibold">{k.value}</div>
            {k.sub && <div className="tabular text-xs text-muted">{k.sub}</div>}
          </div>
        ))}
      </div>

      <Card>
        <CardHeader
          title="Sales funnel"
          hint={`Leads received in the period and how far they got, so recent leads may still be moving.${filtered ? " Filtered." : ""}`}
        />
        {hasLeads ? <FunnelChart steps={steps} scale="data" rowHeight="h-24" /> : <Empty>No leads for this selection</Empty>}
      </Card>

      <Card className="overflow-x-auto">
        <CardHeader
          title="Product lines: content to sales"
          hint="Posts by funnel stage (awareness / consideration / decision) next to the leads, quotations and sales for the same product line. Posts follow the page filters at the top."
        />
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-2 pr-3 font-medium">Product line</th>
              <th className="py-2 pr-3 text-right font-medium" title="Awareness / Consideration / Decision posts">Posts A / C / D</th>
              <th className="py-2 pr-3 text-right font-medium">Leads</th>
              <th className="py-2 pr-3 text-right font-medium">Quotations</th>
              <th className="py-2 pr-3 text-right font-medium">Sales</th>
              <th className="py-2 pr-3 text-right font-medium">Lead → sale</th>
              <th className="py-2 text-right font-medium">Sales value</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {stageByLine.map((r) => (
              <tr key={r.line} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className="py-2.5 pr-3 font-medium">{r.line}</td>
                <td className="py-2.5 pr-3 text-right">
                  {STAGES.map((s) => r.posts[s]).join(" / ")}
                </td>
                <td className="py-2.5 pr-3 text-right">{fmtNum(r.sales.leads)}</td>
                <td className="py-2.5 pr-3 text-right">{fmtNum(r.sales.quotations)}</td>
                <td className="py-2.5 pr-3 text-right">{fmtNum(r.sales.sales)}</td>
                <td className="py-2.5 pr-3 text-right">{fmtPct(r.sales.leadToSale, 1)}</td>
                <td className="py-2.5 text-right">{inr(r.sales.salesValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Breakdown title="By industry" rows={breakdowns.industry} />
        <Breakdown title="By lead source" rows={breakdowns.source} />
      </div>
    </div>
  );
}

/* ---------- page ---------- */

export default function FunnelsPage() {
  const { ds, d } = useDashboard();
  const [tab, setTab] = useState<Tab>("content");
  const [industry, setIndustry] = useState("all");
  const [line, setLine] = useState("all");
  const [source, setSource] = useState("all");
  const [contentKind, setContentKind] = useState<ContentKind>("social");
  const [custom, setCustom] = useState({ on: false, from: "", to: "" });

  const todayKey = d ? ymd(d.today) : "";
  const sampleLeads = useMemo(() => (todayKey ? buildSampleLeads(new Date(`${todayKey}T00:00:00Z`)) : []), [todayKey]);
  const isSample = !ds?.leads;
  const leads = ds?.leads ?? sampleLeads;

  const sourceOptions = useMemo(() => [...new Set([...["LinkedIn", "Instagram", "Facebook", "YouTube", "Website", "Email", "Event", "Referral"], ...leads.map((l) => l.source)])].filter(Boolean), [leads]);

  const view = useMemo(() => {
    if (!ds || !d) return null;
    const useCustom = custom.on && !!custom.from && !!custom.to && custom.from <= custom.to;
    const postsInRange = useCustom ? d.matching.filter((p) => p.publishedAt.slice(0, 10) >= custom.from && p.publishedAt.slice(0, 10) <= custom.to) : d.inPeriod;
    const stages = contentFunnel(postsInRange);
    const total = {
      ...stages[0],
      reach: stages.reduce((s, x) => s + x.reach, 0),
      engagements: stages.reduce((s, x) => s + x.engagements, 0),
      clicks: stages.some((x) => x.clicks != null) ? stages.reduce((s, x) => s + (x.clicks ?? 0), 0) : null,
      sessions: stages.some((x) => x.sessions != null) ? stages.reduce((s, x) => s + (x.sessions ?? 0), 0) : null,
      leads: stages.some((x) => x.leads != null) ? stages.reduce((s, x) => s + (x.leads ?? 0), 0) : null,
    };

    const from = useCustom ? custom.from : ymd(d.range.from);
    const to = useCustom ? custom.to : ymd(d.range.to);
    const inPeriod = leads.filter((l) => l.date >= from && l.date <= to);
    // the product-line table always lists every line, so it ignores the product-line filter but honours the other two
    const sideLeads = inPeriod.filter(
      (l) =>
        (industry === "all" || l.industry === industry) &&
        (source === "all" || (source === "social" ? SOCIAL_SOURCES.includes(l.source) : l.source === source)),
    );
    const picked = line === "all" ? sideLeads : sideLeads.filter((l) => l.productLine === line);

    const linesWithPosts = [...PRODUCT_LINES, GENERAL_LINE];
    const stageByLine = linesWithPosts
      .map((name) => {
        const posts = { Awareness: 0, Consideration: 0, Decision: 0 } as Record<FunnelStage, number>;
        for (const p of postsInRange) if (productLineOf(p) === name) posts[stageOf(p)]++;
        return { line: name, posts, sales: salesFunnel(sideLeads.filter((l) => l.productLine === name)) };
      })
      .filter((r) => r.line !== GENERAL_LINE || STAGES.some((s) => r.posts[s] > 0) || r.sales.leads > 0);

    return {
      stages,
      total,
      stats: salesFunnel(picked),
      picked,
      stageByLine,
      breakdowns: {
        industry: salesBy(picked, (l) => l.industry),
        source: salesBy(picked, (l) => l.source),
      },
    };
  }, [ds, d, leads, industry, line, source, custom]);

  if (!ds || !d || !view) return <PageLoading />;

  const pageFrom = ymd(d.range.from);
  const pageTo = ymd(d.range.to);
  const rangeOk = custom.on && !!custom.from && !!custom.to && custom.from <= custom.to;
  const effFrom = rangeOk ? custom.from : pageFrom;
  const effTo = rangeOk ? custom.to : pageTo;

  const filtered = industry !== "all" || line !== "all" || source !== "all";

  return (
    <>
      <PageHeader
        title="Funnels"
        description="How content moves people from awareness to a decision, and how many of them end up as leads, quotations and sales."
        actions={
          <Segmented
            label="Funnel"
            value={tab}
            onChange={setTab}
            options={[
              { value: "content", label: "Content funnel" },
              { value: "sales", label: "Sales funnel" },
            ]}
          />
        }
      />

      <DateRangeBar custom={custom} setCustom={setCustom} pageFrom={pageFrom} pageTo={pageTo} />

      {tab === "content" && (
        <div className="mb-4">
          <Segmented
            label="Content funnel type"
            value={contentKind}
            onChange={setContentKind}
            options={[
              { value: "social", label: "Social content" },
              { value: "email", label: "Email (Brevo)" },
            ]}
          />
        </div>
      )}

      {tab === "sales" && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {isSample && <Badge tone="warn">{ds?.live?.leadDesk?.error ? `Sample leads · ${ds.live.leadDesk.error}` : "Sample leads · Lead Desk not connected yet"}</Badge>}
          {!isSample && ds?.live?.leadDesk?.syncedAt && <Badge tone="neutral">Live from Lead Desk · {leads.length.toLocaleString("en-IN")} leads</Badge>}
          <Select aria-label="Industry" value={industry} onChange={(e) => setIndustry(e.target.value)}>
            <option value="all">All industries</option>
            {INDUSTRIES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
          <Select aria-label="Product line" value={line} onChange={(e) => setLine(e.target.value)}>
            <option value="all">All product lines</option>
            {PRODUCT_LINES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
          <Select aria-label="Lead source" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="all">All sources</option>
            <option value="social">Social media only</option>
            {sourceOptions.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
        </div>
      )}

      {tab === "content" ? (
        contentKind === "email" ? (
          <EmailFunnel from={effFrom} to={effTo} />
        ) : (
          <ContentTab stages={view.stages} total={view.total} />
        )
      ) : (
        <SalesTab
          stats={view.stats}
          filtered={filtered}
          stageByLine={view.stageByLine}
          breakdowns={view.breakdowns}
          hasLeads={view.picked.length > 0}
        />
      )}
    </>
  );
}
