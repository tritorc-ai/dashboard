import type { Dataset, Platform, Post } from "./types";
import { PLATFORMS } from "./types";
import { buildHighlights, buildKpis, fmtKpi, prevCovered, type Derived, type Highlight, type Kpi } from "./analytics";
import { accountIdsFor, inRange, matchesFilters, type Filters } from "./filters";
import { addDays, avg, engagementRate, engagements, fmtDate, fmtNum, fmtPct, indexFollowers, startOfDay, sum, sumOrNull } from "./metrics";
import type { ReportEmailInput } from "./report-email";

/** What the monthly report needs from the current view (the Reports page passes useDashboard's; the server builds one). */
export type ReportBase = Pick<Derived, "today" | "accountIds" | "matching" | "followerIndex">;

export interface MonthReport {
  label: string;
  period: string;
  prevLabel: string;
  inPeriod: Post[];
  kpis: Kpi[];
  highlights: Highlight[];
  byPlatform: { p: Platform; posts: number; impressions: number | null; eng: number; er: number | null; clicks: number | null; leads: number | null }[];
  top: Post[];
}

/** The view for a set of filters, as useDashboard works it out in the browser (dates aside). */
export function reportBase(ds: Dataset, f: Filters, now = new Date()): ReportBase {
  const accountIds = accountIdsFor(ds, f);
  const idSet = new Set(accountIds);
  return { today: startOfDay(now), accountIds, matching: ds.posts.filter((p) => matchesFilters(p, f, idSet)), followerIndex: indexFollowers(ds) };
}

export const monthLabel = (from: Date) => from.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

/** The report for the calendar month starting on `from` (a UTC date), compared with the month before. */
export function buildMonthReport(ds: Dataset, base: ReportBase, from: Date): MonthReport {
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
  const prevTo = addDays(from, -1);
  const prevFrom = new Date(Date.UTC(prevTo.getUTCFullYear(), prevTo.getUTCMonth(), 1));
  const current = base.matching.filter((p) => inRange(p, from, to));
  const previous = base.matching.filter((p) => inRange(p, prevFrom, prevTo));
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const fake: Derived = {
    today: base.today,
    range: { from, to, prevFrom, prevTo, days },
    accountIds: base.accountIds,
    matching: base.matching,
    inPeriod: current,
    prevPeriod: previous,
    prevAvailable: prevCovered(ds, base.accountIds, prevFrom),
    followerIndex: base.followerIndex,
  };
  const dm = (x: Date, o: Intl.DateTimeFormatOptions) => x.toLocaleDateString("en-IN", { timeZone: "UTC", ...o });
  return {
    label: monthLabel(from),
    period: `${dm(from, { day: "numeric" })} – ${dm(to, { day: "numeric", month: "long", year: "numeric" })}`,
    prevLabel: dm(prevFrom, { month: "long", year: "numeric" }),
    inPeriod: current,
    kpis: buildKpis(fake),
    highlights: buildHighlights({ ...fake, today: to }, ds),
    byPlatform: PLATFORMS.map((p) => {
      const ps = current.filter((x) => x.platform === p);
      return { p, posts: ps.length, impressions: sumOrNull(ps, (x) => x.impressions), eng: sum(ps, engagements), er: avg(ps, engagementRate), clicks: sumOrNull(ps, (x) => x.clicks), leads: sumOrNull(ps, (x) => x.leads) };
    }).filter((r) => r.posts),
    top: [...current]
      .filter((p) => engagementRate(p) != null && (p.reach ?? p.impressions ?? 0) > 500)
      .sort((a, b) => (engagementRate(b) ?? 0) - (engagementRate(a) ?? 0))
      .slice(0, 5),
  };
}

/** The report as the email (src/lib/report-email.ts) shows it. */
export function reportEmailInput(r: MonthReport): ReportEmailInput {
  return {
    label: r.label,
    kpis: r.kpis.map((k) => ({
      label: k.label,
      value: fmtKpi(k, k.value),
      change: k.prev && k.value != null ? ((k.value - k.prev) / Math.abs(k.prev)) * 100 : null,
    })),
    platforms: r.byPlatform.map((x) => ({ name: x.p, posts: String(x.posts), eng: fmtNum(x.eng), er: fmtPct(x.er), leads: fmtNum(x.leads) })),
    top: r.top.map((p) => ({ caption: p.caption, meta: `${p.platform} · ${fmtDate(p.publishedAt, { year: undefined })}`, er: fmtPct(engagementRate(p)) })),
    notes: r.highlights.map((h) => ({ title: h.title, detail: h.detail })),
  };
}
