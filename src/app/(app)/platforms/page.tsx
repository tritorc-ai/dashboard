"use client";

import { useMemo } from "react";
import { Card, CardHeader, BarList, Empty, PageHeader, PlatformTag } from "@/components/ui";
import { RangeFollowerPanels, RangeTrendChart } from "@/components/charts";
import { DateRangePicker } from "@/components/date-range";
import { PageLoading } from "@/components/loading";
import { EngagementGuide } from "@/components/engagement-guide";
import { useDashboard } from "@/lib/use-dashboard";
import {
  addDays,
  avg,
  coverageNote,
  engagementRate,
  engagements,
  fmtDate,
  fmtNum,
  fmtPct,
  followerCoverage,
  followerSpan,
  followersKnownOn,
  followersOn,
  groupBy,
  postsInBucket,
  sum,
  sumOrNull,
  startOfDay,
  timeBuckets,
} from "@/lib/metrics";
import { PLATFORM_COLOR } from "@/lib/filters";
import { PLATFORMS } from "@/lib/types";

export default function PlatformsPage() {
  const { ds, d } = useDashboard();

  const view = useMemo(() => {
    if (!ds || !d) return null;
    const { range, followerIndex: fi, inPeriod: current } = d;
    const rows = ds.accounts
      .filter((a) => d.accountIds.includes(a.id))
      .map((a) => {
        const ps = current.filter((p) => p.accountId === a.id);
        const end = followersOn(fi, [a.id], range.to);
        const start = followersOn(fi, [a.id], addDays(range.from, -1));
        // growth is only known when the follower history reaches back to the start of the range and has data inside it
        const cov = followerCoverage(fi, [a.id], range.from, range.to);
        const measured = cov.ids.length > 0;
        return {
          account: a,
          followers: end,
          net: measured ? end - start : null,
          // a percentage on a tiny starting base (e.g. 6 followers) says nothing, so it is shown as n/m
          growth: measured && start >= 30 ? ((end - start) / start) * 100 : null,
          netWhy: measured ? undefined : coverageNote(cov),
          netUntil: [...cov.endsEarly.values()][0],
          posts: ps.length,
          reach: avg(ps, (p) => p.reach),
          er: avg(ps, engagementRate),
          engagements: sum(ps, engagements),
          clicks: sumOrNull(ps, (p) => p.clicks),
          leads: sumOrNull(ps, (p) => p.leads),
        };
      })
      // accounts without a rate keep a fixed order (most followers first), so the table reads the same wherever the data came from
      .sort((a, b) => (b.er ?? -1) - (a.er ?? -1) || b.followers - a.followers || a.account.name.localeCompare(b.account.name));

    const platforms = PLATFORMS.filter((p) => rows.some((r) => r.account.platform === p));
    const buckets = timeBuckets(range.from, range.to);
    const chart = {
      from: range.from,
      to: range.to,
      max: d.today,
      min: ds.posts.length ? startOfDay(new Date(ds.posts[0].publishedAt)) : range.from,
      matching: d.matching,
      fi,
    };
    // followers: one panel per account, each on its own scale, grouped by platform and biggest first
    const followers = {
      min: fi.firstDate < fi.lastDate ? new Date(`${fi.firstDate}T00:00:00Z`) : range.from,
      panels: rows
        .map((r) => r.account)
        .sort((a, b) => PLATFORMS.indexOf(a.platform) - PLATFORMS.indexOf(b.platform) || followersOn(fi, [b.id], range.to) - followersOn(fi, [a.id], range.to))
        .map((a) => ({
          key: a.id,
          label: a.name,
          sub: a.platform,
          color: PLATFORM_COLOR[a.platform],
          span: followerSpan(fi, [a.id]),
          fill: a.platform === "LinkedIn" ? "Import a newer LinkedIn export in Settings to add the later days." : undefined,
        })),
    };
    const byPlatform = [...groupBy(current, (p) => p.platform)].map(([label, ps]) => ({
      label,
      er: avg(ps, engagementRate),
      posts: ps.length,
      reach: avg(ps, (p) => p.reach),
    }));
    const cadence = buckets.map((b) => ({ label: b.label, posts: postsInBucket(current, b).length }));
    return { rows, platforms, chart, followers, byPlatform, cadence };
  }, [ds, d]);

  if (!ds || !d || !view) return <PageLoading />;

  return (
    <>
      <PageHeader
        title="Platforms & accounts"
        description="Accounts are compared on per-post averages, so a bigger or busier account isn’t automatically ranked higher. “N/A” means the platform doesn’t expose that metric — it is not zero."
      />

      <DateRangePicker />

      <div className="mb-4">
        <EngagementGuide />
      </div>

      <Card className="overflow-x-auto">
        <CardHeader title="Account comparison" hint="Sorted by average engagement rate" />
        {view.rows.length ? (
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3 font-medium">Account</th>
                <th className="py-2 pr-3 text-right font-medium">Followers</th>
                <th className="py-2 pr-3 text-right font-medium">Net new</th>
                <th className="py-2 pr-3 text-right font-medium">Posts</th>
                <th className="py-2 pr-3 text-right font-medium">Avg reach</th>
                <th className="py-2 pr-3 text-right font-medium">Eng. rate</th>
                <th className="py-2 pr-3 text-right font-medium">Clicks</th>
                <th className="py-2 text-right font-medium">Leads</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {view.rows.map((r) => (
                <tr key={r.account.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium">{r.account.name}</div>
                    <PlatformTag platform={r.account.platform} />
                  </td>
                  <td className="py-2.5 pr-3 text-right">{fmtNum(r.followers)}</td>
                  <td className="py-2.5 pr-3 text-right">
                    {r.net == null ? (
                      <span className="text-muted" title={r.netWhy ?? "No follower history for this period"}>N/A</span>
                    ) : (
                      <>
                        {r.net >= 0 ? "+" : ""}
                        {fmtNum(r.net)}{" "}
                        <span className="text-xs text-muted" title={r.growth == null ? "Too few followers at the start of the period for a percentage to be meaningful" : undefined}>
                          ({r.growth == null ? "n/m" : fmtPct(r.growth, 1)})
                        </span>
                        {r.netUntil && (
                          <div className="text-[11px] text-muted" title="The follower data for this account stops here: import a newer export to fill the rest of the period">
                            to {fmtDate(`${r.netUntil}T00:00:00Z`, { year: undefined })}
                          </div>
                        )}
                      </>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-right">{r.posts}</td>
                  <td className="py-2.5 pr-3 text-right">{fmtNum(r.reach)}</td>
                  <td className="py-2.5 pr-3 text-right font-semibold">{fmtPct(r.er)}</td>
                  <td className="py-2.5 pr-3 text-right">{fmtNum(r.clicks)}</td>
                  <td className="py-2.5 text-right">{fmtNum(r.leads)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No accounts match these filters.</Empty>
        )}
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4">
        <Card>
          <CardHeader
            title="Followers over time"
            hint="Total followers at the end of each day, each account on its own scale. Instagram's earlier days are counted back from Meta's daily follows and unfollows, so they are close rather than exact."
          />
          <RangeFollowerPanels
            initialFrom={view.chart.from}
            initialTo={view.chart.to}
            min={view.followers.min}
            max={view.chart.max}
            panels={view.followers.panels}
            className="sm:grid-cols-2 xl:grid-cols-3"
            valueOn={(key, date) => followersKnownOn(view.chart.fi, [key], date)}
          />
        </Card>
        <Card>
          <CardHeader title="Engagement rate over time" hint="Average per post by platform, counting every post from the start of the range up to each day" />
          <RangeTrendChart
            running
            initialFrom={view.chart.from}
            initialTo={view.chart.to}
            min={view.chart.min}
            max={view.chart.max}
            series={view.platforms.map((p) => ({ key: p, label: p, color: PLATFORM_COLOR[p] }))}
            format={(n) => `${n.toFixed(1)}%`}
            height={260}
            build={(bs) =>
              bs.map((b) => {
                const row: Record<string, string | number | null> = {};
                for (const p of view.platforms) row[p] = avg(postsInBucket(view.chart.matching, b).filter((x) => x.platform === p), engagementRate);
                return row;
              })
            }
          />
        </Card>
        <Card>
          <CardHeader title="Average engagement rate" hint="Per post, selected period" />
          <BarList items={view.byPlatform.map((b) => ({ label: b.label, value: b.er, sub: `${b.posts} post${b.posts === 1 ? "" : "s"}` }))} format={(n) => `${n.toFixed(2)}%`} />
        </Card>
        <Card>
          <CardHeader title="Posts published" hint="Running total from the start of the range, by platform" />
          <RangeTrendChart
            running
            initialFrom={view.chart.from}
            initialTo={view.chart.to}
            min={view.chart.min}
            max={view.chart.max}
            series={view.platforms.map((p) => ({ key: p, label: p, color: PLATFORM_COLOR[p] }))}
            format={(n) => fmtNum(n)}
            height={260}
            build={(bs) =>
              bs.map((b) => {
                const ps = postsInBucket(view.chart.matching, b);
                const row: Record<string, string | number | null> = {};
                for (const p of view.platforms) row[p] = ps.filter((x) => x.platform === p).length;
                return row;
              })
            }
          />
        </Card>
      </div>
    </>
  );
}
