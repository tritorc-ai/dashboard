import type { Dataset, Post } from "./types";

/* ---------- per-post metrics ---------- */

/** Engagements = likes + comments + shares + saves (saves only exist on Instagram). */
export const engagements = (p: Post) =>
  p.likes + p.comments + p.shares + (p.saves ?? 0);

/**
 * Engagement rate in % = engagements ÷ reach. LinkedIn doesn't report reach, so
 * impressions are the base there. YouTube uses (likes + comments) ÷ views, and only for
 * videos whose like/comment counts came from the live API.
 */
export const engagementRate = (p: Post) => {
  if (p.platform === "YouTube") {
    if (!p.engagementKnown) return null;
    return p.videoViews ? (engagements(p) / p.videoViews) * 100 : null;
  }
  const base = p.reach ?? p.impressions;
  return base ? (engagements(p) / base) * 100 : null;
};

/* ---------- aggregation (null-safe: missing metrics are N/A, never 0) ---------- */

export function sum<T>(arr: T[], f: (x: T) => number | null | undefined): number {
  return arr.reduce((s, x) => s + (f(x) ?? 0), 0);
}

/** Sum that returns null when no item has the metric at all. */
export function sumOrNull<T>(arr: T[], f: (x: T) => number | null | undefined): number | null {
  let seen = false;
  let total = 0;
  for (const x of arr) {
    const v = f(x);
    if (v != null) {
      seen = true;
      total += v;
    }
  }
  return seen ? total : null;
}

export function avg<T>(arr: T[], f: (x: T) => number | null | undefined): number | null {
  let n = 0;
  let total = 0;
  for (const x of arr) {
    const v = f(x);
    if (v != null) {
      n++;
      total += v;
    }
  }
  return n ? total / n : null;
}

export function median(values: (number | null | undefined)[]): number | null {
  const v = values.filter((x): x is number => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function groupBy<T>(arr: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of arr) {
    const k = key(x);
    const g = m.get(k);
    if (g) g.push(x);
    else m.set(k, [x]);
  }
  return m;
}

/** Percentage change vs previous period; null when there is nothing to compare. */
export function delta(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}

/* ---------- formatting ---------- */

const NA = "N/A";
export const fmtNum = (n: number | null | undefined) =>
  n == null ? NA : Math.round(n).toLocaleString("en-IN");

export function fmtCompact(n: number | null | undefined) {
  if (n == null) return NA;
  const a = Math.abs(n);
  if (a >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}

export const fmtPct = (n: number | null | undefined, digits = 2) =>
  n == null ? NA : `${n.toFixed(digits)}%`;

export const fmtMoney = (n: number | null | undefined) =>
  n == null ? NA : `₹${Math.round(n).toLocaleString("en-IN")}`;

export function fmtDate(iso: string, opts?: Intl.DateTimeFormatOptions) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
    ...opts,
  });
}

/* ---------- dates & time buckets ---------- */

export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x;
};
export const startOfDay = (d: Date) => new Date(`${ymd(d)}T00:00:00Z`);

export interface Bucket {
  key: string;
  label: string;
  start: Date;
  end: Date; // inclusive end-of-bucket (start of next day - 1ms)
}

/** Daily buckets for short ranges, weekly for medium, monthly for long. */
export function timeBuckets(from: Date, to: Date): Bucket[] {
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const out: Bucket[] = [];
  if (days <= 45) {
    for (let d = new Date(from); d <= to; d = addDays(d, 1)) {
      out.push({
        key: ymd(d),
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
        start: d,
        end: new Date(addDays(d, 1).getTime() - 1),
      });
    }
  } else if (days <= 150) {
    const dow = (from.getUTCDay() + 6) % 7; // Monday start
    for (let d = addDays(from, -dow); d <= to; d = addDays(d, 7)) {
      out.push({
        key: ymd(d),
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
        start: d,
        end: new Date(addDays(d, 7).getTime() - 1),
      });
    }
  } else {
    for (
      let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
      d <= to;
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
    ) {
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      out.push({
        key: ymd(d),
        label: d.toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }),
        start: d,
        end: new Date(next.getTime() - 1),
      });
    }
  }
  return out;
}

export type Gran = "day" | "week" | "month" | "quarter" | "year";

/** The bucket size timeBuckets() picks on its own for a range. */
export function autoGran(from: Date, to: Date): Gran {
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  return days <= 45 ? "day" : days <= 150 ? "week" : "month";
}

/** Chart label for a bucket starting on `d`, e.g. 01-11-2026 (day / week) or Nov 2026 (month). */
export function bucketLabel(d: Date, gran: Gran): string {
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  if (gran === "day" || gran === "week") return `${dd}-${mm}-${d.getUTCFullYear()}`;
  if (gran === "month") return d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  if (gran === "quarter") return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${d.getUTCFullYear()}`;
  return String(d.getUTCFullYear());
}

/** Buckets of a chosen size (day, week from Monday, month, quarter, year) covering from..to. */
export function bucketsBy(from: Date, to: Date, gran: Gran): Bucket[] {
  const out: Bucket[] = [];
  const push = (start: Date, next: Date) =>
    out.push({ key: ymd(start), label: bucketLabel(start, gran), start, end: new Date(next.getTime() - 1) });
  if (gran === "day") {
    for (let d = new Date(from); d <= to; d = addDays(d, 1)) push(d, addDays(d, 1));
  } else if (gran === "week") {
    const dow = (from.getUTCDay() + 6) % 7;
    for (let d = addDays(from, -dow); d <= to; d = addDays(d, 7)) push(d, addDays(d, 7));
  } else if (gran === "month") {
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1)); d <= to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)))
      push(d, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
  } else if (gran === "quarter") {
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), Math.floor(from.getUTCMonth() / 3) * 3, 1)); d <= to; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1)))
      push(d, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1)));
  } else {
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), 0, 1)); d <= to; d = new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1)))
      push(d, new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1)));
  }
  return out;
}

/**
 * Points for a running chart (a total so far): each one spans from the first day of the range up to the point, and is
 * labelled with that day. One point a day up to about 13 months, then one a week, then one a month.
 */
export function runningBuckets(from: Date, to: Date): Bucket[] {
  const days = Math.round((to.getTime() - from.getTime()) / 86400000) + 1;
  const gran: Gran = days <= 400 ? "day" : days <= 1500 ? "week" : "month";
  const last = new Date(addDays(to, 1).getTime() - 1);
  return bucketsBy(from, to, gran).map((b) => {
    const end = b.end > last ? last : b.end;
    return { key: ymd(end), label: bucketLabel(end, "day"), start: from, end };
  });
}

export function postsInBucket(posts: Post[], b: Bucket) {
  const s = b.start.getTime();
  const e = b.end.getTime();
  return posts.filter((p) => {
    const t = new Date(p.publishedAt).getTime();
    return t >= s && t <= e;
  });
}

/* ---------- followers ---------- */

export interface FollowerIndex {
  /** accountId -> (date -> followers) */
  byAccount: Map<string, Map<string, number>>;
  /** accountId -> its oldest snapshot, used before an account's history begins */
  earliest: Map<string, { date: string; value: number }>;
  /** accountId -> the newest day it has a count for (LinkedIn: the end of the last export) */
  latest: Map<string, string>;
  /** accountId -> platform name, for notes about missing history */
  platform: Map<string, string>;
  firstDate: string;
  lastDate: string;
}

export function indexFollowers(ds: Dataset): FollowerIndex {
  const byAccount = new Map<string, Map<string, number>>();
  const earliest = new Map<string, { date: string; value: number }>();
  const latest = new Map<string, string>();
  let first = "9999";
  let last = "0000";
  for (const f of ds.followers) {
    let m = byAccount.get(f.accountId);
    if (!m) byAccount.set(f.accountId, (m = new Map()));
    m.set(f.date, f.followers);
    const e = earliest.get(f.accountId);
    if (!e || f.date < e.date) earliest.set(f.accountId, { date: f.date, value: f.followers });
    if (f.date > (latest.get(f.accountId) ?? "")) latest.set(f.accountId, f.date);
    if (f.date < first) first = f.date;
    if (f.date > last) last = f.date;
  }
  const platform = new Map(ds.accounts.map((a) => [a.id, a.platform as string]));
  return { byAccount, earliest, latest, platform, firstDate: first, lastDate: last };
}

export interface FollowerCoverage {
  /** Accounts whose growth over the period is measured: their history starts by the day before it and has data inside it. */
  ids: string[];
  /** Left out because their history starts after the period does: platform -> the day it starts */
  startsLate: Map<string, string>;
  /** Left out because their data stops before the period starts: platform -> the last day there is */
  noData: Map<string, string>;
  /** Measured, but only up to this day (platform -> last day), because their data stops before the period ends */
  endsEarly: Map<string, string>;
}

/**
 * Which accounts' follower growth over [from, to] is known rather than assumed. Before an account's history starts or after
 * its data stops, `followersOn` can only repeat the nearest count, which would show growth as zero.
 */
export function followerCoverage(idx: FollowerIndex, accountIds: string[], from: Date, to: Date): FollowerCoverage {
  const before = ymd(addDays(from, -1));
  const start = ymd(from);
  const lateEnd = ymd(addDays(to, -2)); // live accounts are saved daily: a missed sync is not a gap
  const out: FollowerCoverage = { ids: [], startsLate: new Map(), noData: new Map(), endsEarly: new Map() };
  const keep = (m: Map<string, string>, p: string, d: string, pick: (a: string, b: string) => boolean) => {
    const cur = m.get(p);
    if (cur == null || pick(d, cur)) m.set(p, d);
  };
  for (const id of accountIds) {
    const first = idx.earliest.get(id);
    const last = idx.latest.get(id);
    if (!first || !last) continue; // no follower data at all
    const p = idx.platform.get(id) ?? id;
    if (first.date > before) keep(out.startsLate, p, first.date, (a, b) => a < b);
    else if (last < start) keep(out.noData, p, last, (a, b) => a > b);
    else {
      out.ids.push(id);
      if (last < lateEnd) keep(out.endsEarly, p, last, (a, b) => a < b);
    }
  }
  return out;
}

/** A short note naming what a follower-growth figure leaves out, or undefined when it covers every account. */
export function coverageNote(c: FollowerCoverage): string | undefined {
  const day = (d: string) => fmtDate(`${d}T00:00:00Z`, { year: undefined });
  const parts = [
    ...[...c.endsEarly].map(([p, d]) => `${p} counted to ${day(d)} (last data)`),
    ...[...c.noData].map(([p, d]) => `${p} not counted: no data after ${day(d)}`),
    ...[...c.startsLate].map(([p, d]) => `${p} not counted: history starts ${day(d)}`),
  ];
  return parts.length ? parts.join(" · ") : undefined;
}

/** Total followers across accounts on (or just before) a date. */
export function followersOn(idx: FollowerIndex, accountIds: string[], date: Date): number {
  let d = ymd(date);
  if (d > idx.lastDate) d = idx.lastDate;
  let total = 0;
  for (const id of accountIds) {
    const m = idx.byAccount.get(id);
    if (!m) continue;
    // before an account's history starts, assume its first known count (no growth is invented)
    const first = idx.earliest.get(id);
    if (first && d < first.date) {
      total += first.value;
      continue;
    }
    let cursor = new Date(`${d}T00:00:00Z`);
    for (let i = 0; i < 800; i++) {
      const v = m.get(ymd(cursor));
      if (v != null) {
        total += v;
        break;
      }
      cursor = addDays(cursor, -1);
    }
  }
  return total;
}

/**
 * Followers of a group of accounts on a day, only where their history has a count: null before every account's history
 * has begun and after all of them have stopped (an account whose data stops earlier keeps its last count).
 */
export function followersKnownOn(idx: FollowerIndex, accountIds: string[], date: Date): number | null {
  const d = ymd(date);
  const ids = accountIds.filter((id) => idx.byAccount.has(id));
  if (!ids.length) return null;
  if (ids.some((id) => d < (idx.earliest.get(id)?.date ?? "")) || ids.every((id) => d > (idx.latest.get(id) ?? ""))) return null;
  return followersOn(idx, ids, date);
}

/** First and last day followersKnownOn has a count for a group of accounts, or null when none of them has history. */
export function followerSpan(idx: FollowerIndex, accountIds: string[]): { first: string; last: string } | null {
  const ids = accountIds.filter((id) => idx.byAccount.has(id));
  if (!ids.length) return null;
  const first = ids.reduce((m, id) => {
    const e = idx.earliest.get(id)?.date ?? "";
    return e > m ? e : m;
  }, "");
  const last = ids.reduce((m, id) => {
    const l = idx.latest.get(id) ?? "";
    return l > m ? l : m;
  }, "");
  return { first, last };
}
