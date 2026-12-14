import type { AudienceRow, DailyPoint, FollowerPoint, Format, Post } from "../types";
import { readDaily } from "./daily-store";
import { BASE_POST, clean, hashtags, tag } from "./load-exports";

/**
 * Live Facebook + Instagram data from the Meta Graph API.
 * Server-only: the token is read from the environment and never sent to the browser.
 *
 * Every insight metric is requested on its own and is optional: Meta renames and retires
 * metrics often, and a token may lack the scope for some of them. A metric that fails stays
 * `null` (shown as N/A) and the reason is collected in `warnings`, so one bad metric never
 * breaks the sync. See README -> "Handover: Meta" for the permissions the token needs.
 */

const VERSION = process.env.META_GRAPH_VERSION?.trim() || "v23.0";
const API = `https://graph.facebook.com/${VERSION}`;
const TTL_MS = 10 * 60 * 1000;
const MAX_POSTS = 150; // per platform, newest first
const CONCURRENCY = 5;

/** A past day's follower total (Facebook: reported by Meta; Instagram: worked back from today's count). */
export interface FollowerDay {
  date: string;
  followers: number;
}

export type DailyDay = Omit<DailyPoint, "accountId">;

export interface MetaLive {
  syncedAt: string;
  facebook?: { followers: number | null; posts: Post[]; history: FollowerDay[]; daily: DailyDay[] };
  instagram?: { followers: number | null; posts: Post[]; history: FollowerDay[]; daily: DailyDay[] };
  audience: AudienceRow[];
  /** Non-fatal problems (a metric or breakdown Meta refused) */
  warnings: string[];
}

export interface MetaResult {
  configured: boolean;
  data?: MetaLive;
  error?: string;
}

let cache: { at: number; data: MetaLive; error?: string } | null = null;

interface GraphError {
  error?: { message?: string; code?: number };
}

class Redactor {
  constructor(private secrets: string[]) {}
  clean(s: string) {
    return this.secrets.filter(Boolean).reduce((acc, x) => acc.split(x).join("***"), s);
  }
}

async function graph<T>(path: string, params: Record<string, string>, token: string, r: Redactor): Promise<T> {
  const url = new URL(path.startsWith("http") ? path : `${API}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // the token goes in a header, not the URL, so it can't end up in logs or paging links
  const res = await fetch(url, { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    let detail = "";
    try {
      const e = ((await res.json()) as GraphError).error;
      detail = e?.message ? `${e.message}${e.code ? ` (code ${e.code})` : ""}` : "";
    } catch {
      /* no body */
    }
    throw new Error(r.clean(`Meta API ${res.status}${detail ? `: ${detail}` : ""}`));
  }
  return (await res.json()) as T;
}

/** Runs `fn` over `items` with a small concurrency limit (keeps within Meta's rate limits). */
async function pool<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

interface Paged<T> {
  data?: T[];
  paging?: { next?: string };
}

async function paginate<T>(first: string, params: Record<string, string>, token: string, r: Redactor, max: number): Promise<T[]> {
  const items: T[] = [];
  let page = await graph<Paged<T>>(first, params, token, r);
  for (let i = 0; i < 20; i++) {
    items.push(...(page.data ?? []));
    if (items.length >= max || !page.paging?.next) break;
    page = await graph<Paged<T>>(page.paging.next, {}, token, r);
  }
  return items.slice(0, max);
}

interface InsightsResponse {
  data?: { name: string; values?: { value: number | Record<string, number>; end_time?: string }[]; total_value?: { value: number } }[];
}

/** One insight metric for one object. Returns null when Meta refuses it. */
async function insight(id: string, metric: string, token: string, r: Redactor, warnings: Set<string>, extra: Record<string, string> = {}): Promise<number | null> {
  try {
    const res = await graph<InsightsResponse>(`${id}/insights`, { metric, ...extra }, token, r);
    const d = res.data?.[0];
    const v = d?.total_value?.value ?? d?.values?.[0]?.value;
    return typeof v === "number" ? v : null;
  } catch (e) {
    warnings.add(`${metric}: ${e instanceof Error ? e.message : "failed"}`);
    return null;
  }
}

/* ---------- Facebook ---------- */

/** One daily series from an insights edge, keyed by the day it describes. Empty (with a warning) when Meta refuses the metric. */
async function dailySeries(id: string, metric: string, token: string, r: Redactor, warnings: Set<string>): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const now = Math.floor(Date.now() / 1000);
    const res = await graph<InsightsResponse>(`${id}/insights`, { metric, period: "day", since: String(now - HISTORY_DAYS * 86_400), until: String(now) }, token, r);
    for (const v of res.data?.[0]?.values ?? []) if (typeof v.value === "number" && v.end_time) out.set(dayOf(v.end_time), v.value);
  } catch (e) {
    warnings.add(`daily ${metric}: ${e instanceof Error ? e.message : "failed"}`);
  }
  return out;
}

const toDays = (m: { reach: Map<string, number>; engagements: Map<string, number>; newFollowers: Map<string, number> }): DailyDay[] =>
  [...new Set([...m.reach.keys(), ...m.engagements.keys(), ...m.newFollowers.keys()])]
    .sort()
    .map((date) => ({ date, reach: m.reach.get(date) ?? null, engagements: m.engagements.get(date) ?? null, newFollowers: m.newFollowers.get(date) ?? null }));

/** Facebook: the Page's daily post engagements, unique viewers and new follows, for the last month up to today. */
async function fbDaily(pageId: string, token: string, r: Redactor, warnings: Set<string>): Promise<DailyDay[]> {
  const [engagements, reach, newFollowers] = await Promise.all([
    dailySeries(pageId, "page_post_engagements", token, r, warnings),
    dailySeries(pageId, "page_total_media_view_unique", token, r, warnings),
    dailySeries(pageId, "page_daily_follows", token, r, warnings),
  ]);
  return toDays({ reach, engagements, newFollowers });
}

/**
 * Instagram: daily reach and new followers come as a series. Interactions (likes, comments, shares, saves) do not, so they are
 * asked one day at a time: only for days not saved yet and for the last 3 days (Meta still adjusts those).
 */
async function igDaily(igId: string, token: string, r: Redactor, warnings: Set<string>): Promise<DailyDay[]> {
  const [reach, newFollowers] = await Promise.all([dailySeries(igId, "reach", token, r, warnings), dailySeries(igId, "follower_count", token, r, warnings)]);
  const have = new Set((await readDaily().catch(() => [])).filter((p) => p.accountId === "ig-group" && p.engagements != null).map((p) => p.date));
  const wanted: string[] = [];
  for (let i = 0; i <= HISTORY_DAYS; i++) {
    const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    if (i < 3 || !have.has(d)) wanted.push(d);
  }
  const engagements = new Map<string, number>();
  const now = Math.floor(Date.now() / 1000);
  await pool(wanted, async (d) => {
    const t = Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);
    try {
      const res = await graph<InsightsResponse>(`${igId}/insights`, { metric: "total_interactions", metric_type: "total_value", period: "day", since: String(t), until: String(Math.min(t + 86_400, now)) }, token, r);
      const v = res.data?.[0]?.total_value?.value;
      if (typeof v === "number") engagements.set(d, v);
    } catch (e) {
      warnings.add(`daily interactions: ${e instanceof Error ? e.message : "failed"}`);
    }
  });
  return toDays({ reach, engagements, newFollowers });
}


/** Meta labels a daily value with the END of its day: shift back one day to get the day it describes. */
const dayOf = (endTime: string) => new Date(Date.parse(endTime) - 86_400_000).toISOString().slice(0, 10);
const HISTORY_DAYS = 29;

/** Facebook reports the Page's total follows per day, so the past month can be backfilled exactly. */
async function fbFollowerHistory(pageId: string, token: string, r: Redactor, warnings: Set<string>): Promise<FollowerDay[]> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const res = await graph<InsightsResponse>(`${pageId}/insights`, { metric: "page_follows", period: "day", since: String(now - HISTORY_DAYS * 86_400), until: String(now) }, token, r);
    const today = new Date().toISOString().slice(0, 10);
    return (res.data?.[0]?.values ?? [])
      .filter((v): v is { value: number; end_time: string } => typeof v.value === "number" && !!v.end_time)
      .map((v) => ({ date: dayOf(v.end_time), followers: v.value }))
      .filter((p) => p.date < today);
  } catch (e) {
    warnings.add(`follower history: ${e instanceof Error ? e.message : "failed"}`);
    return [];
  }
}

/**
 * Instagram reports new followers per day, not a total. Work backwards from today's count: the total at the end of a day is
 * the next day's total minus that next day's new followers. Unfollows are not reported, so older days are close, not exact.
 */
async function igFollowerHistory(igId: string, current: number, token: string, r: Redactor, warnings: Set<string>): Promise<FollowerDay[]> {
  try {
    const now = Math.floor(Date.now() / 1000);
    const res = await graph<InsightsResponse>(`${igId}/insights`, { metric: "follower_count", period: "day", since: String(now - HISTORY_DAYS * 86_400), until: String(now) }, token, r);
    const gains = new Map<string, number>();
    for (const v of res.data?.[0]?.values ?? []) if (typeof v.value === "number" && v.end_time) gains.set(dayOf(v.end_time), v.value);
    const today = new Date().toISOString().slice(0, 10);
    const days = [...gains.keys()].filter((d) => d < today).sort().reverse();
    const out: FollowerDay[] = [];
    let total = current;
    let next = today;
    for (const d of days) {
      total -= gains.get(next) ?? 0; // total at the end of day d = the next day's total minus that next day's new followers
      out.push({ date: d, followers: total });
      next = d;
    }
    return out;
  } catch (e) {
    warnings.add(`follower history: ${e instanceof Error ? e.message : "failed"}`);
    return [];
  }
}


interface FbPost {
  id: string;
  message?: string;
  created_time: string;
  permalink_url?: string;
  shares?: { count?: number };
  status_type?: string;
  attachments?: { data?: { media_type?: string }[] };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
}

function fbFormat(p: FbPost): Format {
  const t = `${p.attachments?.data?.[0]?.media_type ?? ""} ${p.status_type ?? ""}`.toLowerCase();
  if (t.includes("reel")) return "Reel";
  if (t.includes("video")) return "Video";
  if (t.includes("photo") || t.includes("album")) return "Image";
  return "Text";
}

/**
 * Page endpoints (posts, insights) want a Page token. With a user token that has access to the
 * page, Meta hands one out here; if that fails (the token already is a Page token) keep using it.
 */
async function pageToken(pageId: string, userToken: string, r: Redactor): Promise<string> {
  try {
    const t = await graph<{ access_token?: string }>(pageId, { fields: "access_token" }, userToken, r);
    return t.access_token || userToken;
  } catch {
    return userToken;
  }
}

async function fetchFacebook(pageId: string, userToken: string, r: Redactor, warnings: Set<string>) {
  const token = await pageToken(pageId, userToken, r);
  const followersP = graph<{ followers_count?: number; fan_count?: number }>(pageId, { fields: "followers_count,fan_count" }, token, r)
    .then((x) => x.followers_count ?? x.fan_count ?? null)
    .catch((e) => {
      warnings.add(`followers: ${e instanceof Error ? e.message : "failed"}`);
      return null;
    });

  const raw = await paginate<FbPost>(
    `${pageId}/posts`,
    {
      fields: "id,message,created_time,permalink_url,shares,status_type,attachments{media_type},reactions.summary(true).limit(0),comments.summary(true).limit(0)",
      limit: "50",
    },
    token,
    r,
    MAX_POSTS,
  );

  const posts = await pool(raw, async (p): Promise<Post> => {
    const [views, viewers, clicks] = await Promise.all([
      insight(p.id, "post_media_view", token, r, warnings),
      insight(p.id, "post_total_media_view_unique", token, r, warnings),
      insight(p.id, "post_clicks", token, r, warnings),
    ]);
    const caption = clean(p.message ?? "");
    const format = fbFormat(p);
    return {
      ...BASE_POST,
      id: `fb-${p.id}`,
      platform: "Facebook",
      accountId: "fb-group",
      url: p.permalink_url || "#",
      publishedAt: new Date(p.created_time).toISOString(),
      timeKnown: true,
      engagementKnown: p.reactions != null && p.comments != null,
      caption: caption.slice(0, 300) || "(no caption)",
      format,
      hashtags: hashtags(caption),
      ...tag(caption),
      impressions: views,
      // Meta retired Facebook reach (31 Oct 2026); unique viewers is its replacement
      reach: viewers,
      likes: p.reactions?.summary?.total_count ?? 0,
      comments: p.comments?.summary?.total_count ?? 0,
      shares: p.shares?.count ?? 0,
      saves: null,
      clicks,
      videoViews: format === "Video" || format === "Reel" ? views : null,
    };
  });

  const [history, daily] = await Promise.all([fbFollowerHistory(pageId, token, r, warnings), fbDaily(pageId, token, r, warnings)]);
  return { followers: await followersP, posts, history, daily };
}

/* ---------- Instagram ---------- */

interface IgMedia {
  id: string;
  caption?: string;
  timestamp: string;
  media_type?: string;
  media_product_type?: string;
  permalink?: string;
  like_count?: number;
  comments_count?: number;
}

function igFormat(m: IgMedia): Format {
  if (m.media_product_type === "REELS") return "Reel";
  if (m.media_type === "CAROUSEL_ALBUM") return "Carousel";
  if (m.media_type === "VIDEO") return "Video";
  return "Image";
}

async function fetchInstagram(igId: string, token: string, r: Redactor, warnings: Set<string>) {
  const followersP = graph<{ followers_count?: number }>(igId, { fields: "followers_count" }, token, r)
    .then((x) => x.followers_count ?? null)
    .catch((e) => {
      warnings.add(`followers: ${e instanceof Error ? e.message : "failed"}`);
      return null;
    });

  const raw = await paginate<IgMedia>(
    `${igId}/media`,
    { fields: "id,caption,timestamp,media_type,media_product_type,permalink,like_count,comments_count", limit: "50" },
    token,
    r,
    MAX_POSTS,
  );

  const posts = await pool(raw, async (m): Promise<Post> => {
    const [views, reach, saved, shares] = await Promise.all([
      insight(m.id, "views", token, r, warnings),
      insight(m.id, "reach", token, r, warnings),
      insight(m.id, "saved", token, r, warnings),
      insight(m.id, "shares", token, r, warnings),
    ]);
    const caption = clean(m.caption ?? "");
    const format = igFormat(m);
    // Meta sometimes answers 0 for reach and views while its own like count shows people saw the post: a post with
    // likes or comments was seen, so such a zero means "not available" (and must not overwrite a good earlier value).
    const engaged = (m.like_count ?? 0) + (m.comments_count ?? 0) > 0;
    const seen = (n: number | null) => (n === 0 && engaged ? null : n);
    return {
      ...BASE_POST,
      id: `ig-${m.id}`,
      platform: "Instagram",
      accountId: "ig-group",
      url: m.permalink || "#",
      publishedAt: new Date(m.timestamp).toISOString(),
      timeKnown: true,
      engagementKnown: m.like_count != null,
      caption: caption.slice(0, 300) || "(no caption)",
      format,
      hashtags: hashtags(caption),
      ...tag(caption),
      impressions: seen(views),
      reach: seen(reach),
      likes: m.like_count ?? 0,
      comments: m.comments_count ?? 0,
      shares: shares ?? 0,
      saves: saved,
      clicks: null,
      videoViews: format === "Reel" || format === "Video" ? seen(views) : null,
    };
  });

  const followers = await followersP;
  const [history, daily] = await Promise.all([followers != null ? igFollowerHistory(igId, followers, token, r, warnings) : Promise.resolve([] as FollowerDay[]), igDaily(igId, token, r, warnings)]);
  return { followers, posts, history, daily };
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
/** Meta gives countries as two-letter codes ("IN"); the exports and the Audience page use names ("India"). */
function countryName(code: string): string {
  try {
    return /^[A-Za-z]{2}$/.test(code) ? regionNames.of(code.toUpperCase()) || code : code;
  } catch {
    return code;
  }
}

/**
 * Facebook Page follower demographics -> the same rows the Audience page draws. Meta reports followers by country and by city
 * only: it no longer reports a Page's age and gender, so that card stays as the Business Suite export has it (when one is loaded).
 */
async function fetchFbAudience(pageId: string, userToken: string, r: Redactor, warnings: Set<string>): Promise<AudienceRow[]> {
  const token = await pageToken(pageId, userToken, r);
  const latest = async (metric: string): Promise<Record<string, number>> => {
    try {
      const res = await graph<InsightsResponse>(`${pageId}/insights`, { metric, period: "day" }, token, r);
      const values = res.data?.[0]?.values ?? [];
      for (let i = values.length - 1; i >= 0; i--) {
        const v = values[i].value;
        if (v && typeof v === "object" && Object.keys(v).length) return v;
      }
    } catch (e) {
      warnings.add(`${metric}: ${e instanceof Error ? e.message : "failed"}`);
    }
    return {};
  };
  const [country, city] = await Promise.all([latest("page_follows_country"), latest("page_follows_city")]);
  // Meta lists every country but only the biggest cities, so a city's share is taken of all followers (the country total)
  const everyone = Object.values(country).reduce((s, n) => s + (typeof n === "number" ? n : 0), 0);
  const rows = (counts: Record<string, number>, dimension: string, label: (k: string) => string): AudienceRow[] => {
    const entries = Object.entries(counts).filter(([, n]) => typeof n === "number" && n > 0);
    const total = everyone || entries.reduce((s, [, n]) => s + n, 0);
    return entries
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, n]) => ({ accountId: "fb-group", dimension, label: label(k), value: (n / total) * 100, unit: "percent" as const }));
  };
  return [...rows(country, "Top countries", countryName), ...rows(city, "Top towns/cities", (k) => k)];
}

/** Instagram follower demographics -> the same rows the Audience page already draws. */
async function fetchIgAudience(igId: string, token: string, r: Redactor, warnings: Set<string>): Promise<AudienceRow[]> {
  const out: AudienceRow[] = [];
  const base = { metric: "follower_demographics", period: "lifetime", metric_type: "total_value" };

  interface Breakdown {
    data?: { total_value?: { breakdowns?: { results?: { dimension_values: string[]; value: number }[] }[] } }[];
  }
  const get = async (breakdown: string) => {
    try {
      const res = await graph<Breakdown>(`${igId}/insights`, { ...base, breakdown }, token, r);
      return res.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
    } catch (e) {
      warnings.add(`follower_demographics (${breakdown}): ${e instanceof Error ? e.message : "failed"}`);
      return [];
    }
  };

  const [country, city, age] = await Promise.all([get("country"), get("city"), get("age,gender")]);
  const top = (rows: { dimension_values: string[]; value: number }[], n: number) =>
    [...rows].sort((a, b) => b.value - a.value).slice(0, n);
  const pct = <T extends { value: number }>(rows: T[]) => {
    const total = rows.reduce((s, x) => s + x.value, 0);
    return (v: number) => (total ? (v / total) * 100 : 0);
  };

  const pc = pct(country);
  for (const x of top(country, 10)) out.push({ accountId: "ig-group", dimension: "Top countries", label: countryName(x.dimension_values[0]), value: pc(x.value), unit: "percent" });
  const pt = pct(city);
  for (const x of top(city, 10)) out.push({ accountId: "ig-group", dimension: "Top towns/cities", label: x.dimension_values[0], value: pt(x.value), unit: "percent" });

  // age,gender rows come as ["18-24","F"]; fold into one row per age band: value = men, secondary = women
  const pa = pct(age);
  const bands = new Map<string, { men: number; women: number }>();
  for (const x of age) {
    const [band, g] = x.dimension_values;
    const b = bands.get(band) ?? { men: 0, women: 0 };
    if (g === "M") b.men += x.value;
    else if (g === "F") b.women += x.value;
    bands.set(band, b);
  }
  for (const [band, b] of [...bands].sort((a, z) => a[0].localeCompare(z[0], undefined, { numeric: true }))) {
    out.push({ accountId: "ig-group", dimension: "Age & gender", label: band, value: pa(b.men), secondary: pa(b.women), unit: "percent" });
  }
  return out;
}

/* ---------- two years of follower history ---------- */

/**
 * Meta keeps Page and Instagram insights for two years, so a 30-day or 12-month view (and the period before it) can start
 * from the real count on its first day instead of the first count this dashboard saved. Fetched once: the follower store keeps
 * the days, and later syncs only ask for what is still missing.
 */
const DEEP_DAYS = 729;
const DEEP_RETRY_MS = 60 * 60 * 1000;
const deepState = globalThis as unknown as { __tritorcMetaDeepAt?: number };
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000);

/** Up to 50 GET requests in one call. Each answer is its parsed body, or null when Meta refused that one request. */
async function graphBatch<T>(urls: string[], token: string, r: Redactor): Promise<(T | null)[]> {
  const res = await fetch("https://graph.facebook.com", {
    method: "POST",
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ batch: JSON.stringify(urls.map((u) => ({ method: "GET", relative_url: `${VERSION}/${u}` }))), include_headers: "false" }),
  });
  if (!res.ok) throw new Error(r.clean(`Meta API ${res.status}`));
  const items = (await res.json()) as ({ code?: number; body?: string } | null)[];
  return items.map((x) => {
    if (!x || x.code !== 200 || !x.body) return null;
    try {
      return JSON.parse(x.body) as T;
    } catch {
      return null;
    }
  });
}

/** The days in Meta's two-year window (yesterday back) that `have` has no count for. The oldest week is left out: Meta's edge moves daily. */
function missingDays(have: Set<string>): string[] {
  const out: string[] = [];
  const today = ymdOf(Date.now());
  for (let t = Date.now() - (DEEP_DAYS - 7) * 86_400_000; ymdOf(t) < today; t += 86_400_000) if (!have.has(ymdOf(t))) out.push(ymdOf(t));
  return out;
}

/** Facebook: Meta reports the Page's total follows for every day, so these are the exact counts. Only windows with a missing day are asked for. */
async function fbDeepHistory(pageId: string, token: string, missing: string[], r: Redactor): Promise<FollowerDay[]> {
  const now = Math.floor(Date.now() / 1000);
  const want = new Set(missing);
  const windows: [number, number][] = [];
  for (let s = now - DEEP_DAYS * 86_400; s < now; s += 90 * 86_400) {
    const w: [number, number] = [s, Math.min(s + 90 * 86_400, now)];
    if (missing.some((d) => dayStart(d) + 86_400 > w[0] && dayStart(d) < w[1] + 86_400)) windows.push(w);
  }
  const parts = await pool(windows, ([since, until]) =>
    graph<InsightsResponse>(`${pageId}/insights`, { metric: "page_follows", period: "day", since: String(since), until: String(until) }, token, r),
  );
  const out = new Map<string, number>();
  for (const res of parts)
    for (const v of res.data?.[0]?.values ?? []) if (typeof v.value === "number" && v.end_time && want.has(dayOf(v.end_time))) out.set(dayOf(v.end_time), v.value);
  return [...out].map(([date, followers]) => ({ date, followers }));
}

/**
 * Instagram gives no past totals, only each day's follows and unfollows. Walk back from the newest saved count: the total at
 * the end of a day is the next day's total minus that next day's follows plus its unfollows. Every saved count on the way is
 * kept as it is and the walk restarts from it, so only the days in between are worked out. A day Meta does not answer
 * leaves a gap up to the next saved count, which a later sync fills.
 */
async function igDeepHistory(igId: string, token: string, known: Map<string, number>, r: Redactor): Promise<FollowerDay[]> {
  const latest = [...known.keys()].sort().at(-1);
  if (!latest) return [];
  const oldest = ymdOf(Date.now() - DEEP_DAYS * 86_400_000);
  const before = (d: string) => ymdOf(Date.parse(`${d}T00:00:00Z`) - 86_400_000);
  const days: string[] = []; // the newest saved day, then each day before it
  for (let t = Date.parse(`${latest}T00:00:00Z`); ymdOf(t) > oldest; t -= 86_400_000) days.push(ymdOf(t));
  const needed = days.filter((d) => !known.has(before(d))); // the follows of day d are needed when the day before has no count

  type Breakdown = { data?: { total_value?: { breakdowns?: { results?: { dimension_values?: string[]; value?: number }[] }[] } }[] };
  const chunks: string[][] = [];
  for (let i = 0; i < needed.length; i += 50) chunks.push(needed.slice(i, i + 50));
  const answers = await pool(chunks, (chunk) =>
    graphBatch<Breakdown>(
      chunk.map((d) => `${igId}/insights?metric=follows_and_unfollows&period=day&metric_type=total_value&breakdown=follow_type&since=${dayStart(d)}&until=${dayStart(d) + 86_400}`),
      token,
      r,
    ),
  );
  const net = new Map<string, number>();
  chunks.forEach((chunk, i) =>
    chunk.forEach((d, k) => {
      const res = answers[i][k];
      if (!res?.data) return;
      const rows = res.data[0]?.total_value?.breakdowns?.[0]?.results ?? [];
      const count = (type: string) => rows.find((x) => x.dimension_values?.[0] === type)?.value ?? 0;
      net.set(d, count("FOLLOWER") - count("NON_FOLLOWER"));
    }),
  );

  const out: FollowerDay[] = [];
  let total: number | null = known.get(latest)!;
  for (const d of days) {
    const saved = known.get(before(d));
    if (saved != null) {
      total = saved;
      continue;
    }
    const n = net.get(d);
    total = total == null || n == null ? null : Math.max(0, total - n);
    if (total != null) out.push({ date: before(d), followers: total });
  }
  return out;
}

/**
 * Facebook and Instagram follower counts for the days of Meta's two-year window that `known` has none for. Returns nothing
 * once every day is there, and tries at most once an hour. Never throws.
 */
export async function fetchMetaFollowerBackfill(known: FollowerPoint[]): Promise<FollowerPoint[]> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const pageId = process.env.META_PAGE_ID?.trim();
  const igId = process.env.META_IG_USER_ID?.trim();
  if (!token || (!pageId && !igId)) return [];
  if (Date.now() - (deepState.__tritorcMetaDeepAt ?? 0) < DEEP_RETRY_MS) return [];

  const counts = (id: string) => new Map(known.filter((p) => p.accountId === id).map((p) => [p.date, p.followers]));
  const fbKnown = counts("fb-group");
  const igKnown = counts("ig-group");
  const fbMissing = pageId ? missingDays(new Set(fbKnown.keys())) : [];
  const igMissing = igId && igKnown.size ? missingDays(new Set(igKnown.keys())) : []; // Instagram needs a saved count to work back from
  if (!fbMissing.length && !igMissing.length) return [];
  deepState.__tritorcMetaDeepAt = Date.now();

  const r = new Redactor([token, process.env.META_APP_SECRET?.trim() ?? ""]);
  const failed = (label: string) => (e: unknown) => {
    console.error(`${label} follower history not fetched:`, e instanceof Error ? r.clean(e.message) : e);
    return [] as FollowerDay[];
  };
  const [fb, ig] = await Promise.all([
    fbMissing.length ? pageToken(pageId!, token, r).then((t) => fbDeepHistory(pageId!, t, fbMissing, r)).catch(failed("Facebook")) : [],
    igMissing.length ? igDeepHistory(igId!, token, igKnown, r).catch(failed("Instagram")) : [],
  ]);
  return [...fb.map((h) => ({ accountId: "fb-group", ...h })), ...ig.map((h) => ({ accountId: "ig-group", ...h }))];
}

/* ---------- entry point ---------- */

export async function fetchMeta(force = false): Promise<MetaResult> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  const pageId = process.env.META_PAGE_ID?.trim();
  const igId = process.env.META_IG_USER_ID?.trim();
  if (!token || (!pageId && !igId)) return { configured: false };

  if (!force && cache && Date.now() - cache.at < TTL_MS) return { configured: true, data: cache.data, error: cache.error };

  const r = new Redactor([token, process.env.META_APP_SECRET?.trim() ?? ""]);
  const fbWarnings = new Set<string>();
  const igWarnings = new Set<string>();
  const errors: string[] = [];
  const fail = (label: string) => (e: unknown) => {
    errors.push(`${label}: ${e instanceof Error ? r.clean(e.message) : "sync failed"}`);
    return undefined;
  };

  const [facebook, instagram, igAudience, fbAudience] = await Promise.all([
    pageId ? fetchFacebook(pageId, token, r, fbWarnings).catch(fail("Facebook")) : undefined,
    igId ? fetchInstagram(igId, token, r, igWarnings).catch(fail("Instagram")) : undefined,
    igId ? fetchIgAudience(igId, token, r, igWarnings).catch(() => [] as AudienceRow[]) : ([] as AudienceRow[]),
    pageId ? fetchFbAudience(pageId, token, r, fbWarnings).catch(() => [] as AudienceRow[]) : ([] as AudienceRow[]),
  ]);
  const audience = [...igAudience, ...fbAudience];

  if (!facebook && !instagram) {
    // keep serving the last good copy if there is one
    return { configured: true, data: cache?.data, error: errors.join(" · ") || "Meta sync failed" };
  }

  const data: MetaLive = {
    syncedAt: new Date().toISOString(),
    facebook,
    instagram,
    audience,
    warnings: [
      ...[...fbWarnings].slice(0, 5).map((w) => `Facebook ${r.clean(w)}`),
      ...[...igWarnings].slice(0, 5).map((w) => `Instagram ${r.clean(w)}`),
    ],
  };
  const error = errors.length ? errors.join(" · ") : undefined;
  cache = { at: Date.now(), data, error };
  return { configured: true, data, error };
}
