"use client";

import { useMemo } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Info } from "lucide-react";
import Link from "next/link";
import { Badge, Card, CardHeader, Delta, Empty, PageHeader, PlatformTag } from "@/components/ui";
import { Donut, RangeFollowerPanels, RangeTrendChart, Sparkline } from "@/components/charts";
import { DateRangePicker } from "@/components/date-range";
import { PageLoading } from "@/components/loading";
import { AlertsCard } from "@/components/alerts-card";
import { TodayStrip } from "@/components/today-strip";
import { EngagementGuide } from "@/components/engagement-guide";
import { usePostDrawer } from "@/components/post-drawer";
import { useDashboard } from "@/lib/use-dashboard";
import { buildHighlights, buildKpis, fmtKpi, monthActual } from "@/lib/analytics";
import {
  addDays,
  engagementRate,
  engagements,
  fmtCompact,
  fmtDate,
  fmtNum,
  fmtPct,
  followerSpan,
  followersKnownOn,
  postsInBucket,
  sum,
  startOfDay,
} from "@/lib/metrics";
import { PLATFORM_COLOR } from "@/lib/filters";
import { PLATFORMS, type DailyPoint, type Platform } from "@/lib/types";
import { dailySumInBucket } from "@/lib/daily";
import { cn } from "@/lib/cn";

export default function OverviewPage() {
  const { ds, d, filters } = useDashboard();
  const drawer = usePostDrawer();

  const view = useMemo(() => {
    if (!ds || !d) return null;
    const kpis = buildKpis(d);
    const platforms = PLATFORMS.filter((p) => d.inPeriod.some((x) => x.platform === p && engagements(x) > 0));
    const chartPlatforms = PLATFORMS.filter((p) => d.matching.some((x) => x.platform === p && engagements(x) > 0));
    // Daily account-level numbers (Instagram, Facebook): they keep moving between posts, so the trend charts use them up to today.
    const platformOf = new Map(ds.accounts.map((a) => [a.id, a.platform]));
    const dailyBy: Partial<Record<Platform, DailyPoint[]>> = {};
    for (const x of ds.daily ?? []) {
      const p = platformOf.get(x.accountId);
      if (p && d.accountIds.includes(x.accountId)) (dailyBy[p] ??= []).push(x);
    }
    const dailyEng = PLATFORMS.filter((p) => dailyBy[p]?.some((x) => x.engagements != null));
    const dailyReach = PLATFORMS.filter((p) => dailyBy[p]?.some((x) => x.reach != null));
    const firstDaily = (ds.daily ?? []).map((x) => x.date).sort()[0];
    // the first day each platform has daily engagement figures (its running total starts there)
    const dailyFrom = (p: Platform) => (dailyBy[p] ?? []).filter((x) => x.engagements != null).map((x) => x.date).sort()[0];
    // followers: one panel per platform, each on its own scale
    const fi = d.followerIndex;
    const followerIds = Object.fromEntries(PLATFORMS.map((p) => [p, d.accountIds.filter((id) => platformOf.get(id) === p)])) as Record<Platform, string[]>;
    const followers = {
      fi,
      ids: followerIds,
      min: fi.firstDate < fi.lastDate ? new Date(`${fi.firstDate}T00:00:00Z`) : d.range.from,
      panels: PLATFORMS.filter((p) => followerIds[p].length).map((p) => ({
        key: p,
        label: p,
        color: PLATFORM_COLOR[p],
        span: followerSpan(fi, followerIds[p]),
        fill: p === "LinkedIn" ? "Import a newer LinkedIn export in Settings to add the later days." : undefined,
      })),
    };
    const chart = {
      from: d.range.from,
      to: d.range.to,
      max: d.today,
      min: ds.posts.length ? startOfDay(new Date(ds.posts[0].publishedAt)) : d.range.from,
      platforms: PLATFORMS.filter((p) => chartPlatforms.includes(p) || dailyEng.includes(p)),
      matching: d.matching,
      dailyBy,
      dailyEng,
      dailyNote: dailyEng.map((p) => `${p} (from ${fmtDate(`${dailyFrom(p)}T00:00:00Z`)})`).join(" and "),
    };
    const reach = {
      platforms: dailyReach,
      dailyBy,
      min: firstDaily ? startOfDay(new Date(firstDaily)) : d.range.from,
    };
    const split = platforms
      .map((p) => ({
      name: p,
      value: sum(d.inPeriod.filter((x) => x.platform === p), engagements),
      color: PLATFORM_COLOR[p],
    }))
      .filter((s) => s.value > 0);
    const top =[...d.inPeriod]
      .filter((p) => engagementRate(p) != null && (p.reach ?? p.impressions ?? 0) > 500)
      .sort((a, b) => (engagementRate(b) ?? 0) - (engagementRate(a) ?? 0))
      .slice(0, 5);

    // targets are for the current calendar month, using the active platform/account filters
    const now = d.today;
    const mStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const mEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    const daysInMonth = mEnd.getUTCDate();
    const elapsed = now.getUTCDate() / daysInMonth;
    const targets = ds.targets.map((t) => {
      const actual = monthActual(t.metric, d.matching, d.followerIndex, d.accountIds, mStart, addDays(now, 0));
      return { ...t, actual, pct: t.monthly ? actual / t.monthly : 0 };
    });
    return {
      kpis,
      platforms,
      chart,
      followers,
      reach,
      split,
      top,
      targets,
      elapsed,
      monthLabel: mStart.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }),
      highlights: buildHighlights(d, ds),
    };
  }, [ds, d]);

  if (!ds || !d || !view) return <PageLoading />;

  return (
    <>
      <PageHeader
        title="Overview"
        description={`${fmtDate(d.range.from.toISOString())} – ${fmtDate(d.range.to.toISOString())}${
          filters.days && d.prevAvailable ? ", compared with the previous " + d.range.days + " days" : filters.days ? " (no earlier period in the reports to compare with)" : ""
        }.`}
      />

      <DateRangePicker />

      <TodayStrip />

      <AlertsCard />

      <div className="mb-4">
        <EngagementGuide />
      </div>

      <div className="kpis grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {view.kpis.map((k) => (
          <Card key={k.id} className="flex flex-col">
            <div className="text-xs font-medium uppercase tracking-wide text-muted">{k.label}</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="tabular text-2xl font-semibold tracking-tight">{fmtKpi(k, k.value)}</span>
              {filters.days > 0 && <Delta value={k.prev && k.value != null ? ((k.value - k.prev) / Math.abs(k.prev)) * 100 : null} />}
            </div>
            <Sparkline values={k.spark} className="mt-2" />
            {k.note && <div className="mt-1 text-[11px] text-muted">{k.note}</div>}
          </Card>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4">
        <Card>
          <CardHeader
            title="Followers over time"
            hint="Total followers at the end of each day, each platform on its own scale. Instagram's earlier days are counted back from Meta's daily follows and unfollows, so they are close rather than exact."
          />
          <RangeFollowerPanels
            initialFrom={view.chart.from}
            initialTo={view.chart.to}
            min={view.followers.min}
            max={view.chart.max}
            panels={view.followers.panels}
            valueOn={(key, date) => followersKnownOn(view.followers.fi, view.followers.ids[key as Platform] ?? [], date)}
          />
        </Card>
        <Card>
          <CardHeader
            title="Engagements over time"
            hint={`Running total from the start of the range. ${
              view.chart.dailyEng.length
                ? `${view.chart.dailyNote}: everything people did on the account each day, older posts and ads included. Other platforms: engagements on the posts published so far.`
                : "Likes, comments, shares and saves on the posts published so far, by platform."
            }`}
          />
          <RangeTrendChart
            running
            initialFrom={view.chart.from}
            initialTo={view.chart.to}
            min={view.chart.min}
            max={view.chart.max}
            series={view.chart.platforms.map((p) => ({ key: p, label: p, color: PLATFORM_COLOR[p] }))}
            build={(bs) =>
              bs.map((b) => {
                const ps = postsInBucket(view.chart.matching, b);
                const row: Record<string, string | number | null> = {};
                for (const p of view.chart.platforms) {
                  row[p] = view.chart.dailyEng.includes(p)
                    ? dailySumInBucket(view.chart.dailyBy[p] ?? [], b, "engagements")
                    : sum(ps.filter((x) => x.platform === p), engagements);
                }
                return row;
              })
            }
          />
        </Card>
        {view.reach.platforms.length > 0 && (
          <Card>
            <CardHeader
              title="Reach over time"
              hint="Running total of each day's reach from the start of the range (Instagram: reach, Facebook: unique viewers). The days are added up, so one person can count more than once."
            />
            <RangeTrendChart
              running
              initialFrom={view.chart.from}
              initialTo={view.chart.to}
              min={view.reach.min}
              max={view.chart.max}
              series={view.reach.platforms.map((p) => ({ key: p, label: p, color: PLATFORM_COLOR[p] }))}
              build={(bs) =>
                bs.map((b) => {
                  const row: Record<string, string | number | null> = {};
                  for (const p of view.reach.platforms) row[p] = dailySumInBucket(view.reach.dailyBy[p] ?? [], b, "reach");
                  return row;
                })
              }
            />
          </Card>
        )}
        <Card>
          <CardHeader title="Engagement share" hint="By platform, selected period" />
          <Donut data={view.split} />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title={`Targets · ${view.monthLabel}`} hint="Pace compares progress with how much of the month has passed" />
          <ul className="space-y-4">
            {view.targets.map((t) => {
              const onTrack = t.pct >= view.elapsed * 0.95;
              return (
                <li key={t.id}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">{t.label}</span>
                    <span className="tabular text-muted">
                      {fmtNum(t.actual)} / {fmtNum(t.monthly)}
                    </span>
                  </div>
                  <div
                    className="relative mt-1.5 h-2 rounded-full bg-surface-2"
                    role="progressbar"
                    aria-label={t.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.min(100, Math.round(t.pct * 100))}
                  >
                    <div className={cn("h-full rounded-full", onTrack ? "bg-good" : "bg-brand")} style={{ width: `${Math.min(100, t.pct * 100)}%` }} />
                    <div className="absolute -top-0.5 h-3 w-0.5 bg-ink/50" style={{ left: `${view.elapsed * 100}%` }} title="Where you should be today" />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-muted">
                    <span>{Math.round(t.pct * 100)}% of target</span>
                    <Badge tone={onTrack ? "good" : "warn"}>{onTrack ? "On pace" : "Behind pace"}</Badge>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-muted">Edit targets under Settings.</p>
        </Card>

        <Card>
          <CardHeader title="Highlights" hint="Automatic callouts from simple rules" />
          {view.highlights.length ? (
            <ul className="space-y-3">
              {view.highlights.map((h, i) => {
                const Icon = h.tone === "good" ? CheckCircle2 : h.tone === "warn" ? AlertTriangle : Info;
                return (
                  <li key={i} className="flex gap-2.5 text-sm">
                    <Icon className={cn("mt-0.5 size-4 shrink-0", h.tone === "good" && "text-good", h.tone === "warn" && "text-warn", h.tone === "neutral" && "text-muted")} />
                    <div>
                      <div className="font-medium">
                        {h.postId ? (
                          <button className="text-left hover:underline" onClick={() => drawer.open(h.postId!)}>
                            {h.title}
                          </button>
                        ) : (
                          h.title
                        )}
                      </div>
                      <div className="text-muted">{h.detail}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>Not enough posts in this selection to highlight anything yet.</Empty>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Top posts"
            hint="By engagement rate"
            action={
              <Link href="/posts" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
                All posts <ArrowRight className="size-3" />
              </Link>
            }
          />
          {view.top.length ? (
            <ol className="space-y-3">
              {view.top.map((p, i) => (
                <li key={p.id}>
                  <button className="flex w-full gap-3 rounded-lg p-1.5 text-left hover:bg-surface-2" onClick={() => drawer.open(p.id)}>
                    <span className="tabular w-4 pt-0.5 text-sm text-muted">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-sm font-medium">{p.caption}</span>
                      <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                        <PlatformTag platform={p.platform} />· {fmtDate(p.publishedAt, { year: undefined })}
                      </span>
                    </span>
                    <span className="tabular pt-0.5 text-sm font-semibold">{fmtPct(engagementRate(p))}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <Empty>No posts in this selection.</Empty>
          )}
          <p className="mt-3 text-xs text-muted">Total reach is not summed across posts: audiences overlap, so “unique people” would be overstated. Impressions total {fmtCompact(view.kpis.find((k) => k.id === "impressions")?.value ?? null)}.</p>
        </Card>
      </div>
    </>
  );
}
