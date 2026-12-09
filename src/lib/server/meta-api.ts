import type { AudienceRow, DailyPoint, Format, Post } from "../types";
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

async function fetchFacebook(pageId: string, userToken: string, r: Redactor, warnings: Set<string>) {
  // Page endpoints (posts, insights) want a Page token. With a user token that has access to the
  // page, Meta hands one out here; if that fails (the token already is a Page token) keep using it.
  let token = userToken;
  try {
    const t = await graph<{ access_token?: string }>(pageId, { fields: "access_token" }, userToken, r);
    if (t.access_token) token = t.access_token;
  } catch {
    /* fall back to the token as given */
  }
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
      impressions: views,
      reach,
      likes: m.like_count ?? 0,
      comments: m.comments_count ?? 0,
      shares: shares ?? 0,
      saves: saved,
      clicks: null,
      videoViews: format === "Reel" || format === "Video" ? views : null,
    };
  });

  const followers = await followersP;
  const [history, daily] = await Promise.all([followers != null ? igFollowerHistory(igId, followers, token, r, warnings) : Promise.resolve([] as FollowerDay[]), igDaily(igId, token, r, warnings)]);
  return { followers, posts, history, daily };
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
  for (const x of top(country, 10)) out.push({ accountId: "ig-group", dimension: "Top countries", label: x.dimension_values[0], value: pc(x.value), unit: "percent" });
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

  const [facebook, instagram, audience] = await Promise.all([
    pageId ? fetchFacebook(pageId, token, r, fbWarnings).catch(fail("Facebook")) : undefined,
    igId ? fetchInstagram(igId, token, r, igWarnings).catch(fail("Instagram")) : undefined,
    igId ? fetchIgAudience(igId, token, r, igWarnings).catch(() => [] as AudienceRow[]) : ([] as AudienceRow[]),
  ]);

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
