import fs from "node:fs";
import path from "node:path";
import type { Dataset, Post } from "../types";
import { getDataset } from "./dataset-cache";
import { readCal } from "./cal-store";
import { engagementRate, engagements } from "../metrics";
import { postDay, shiftDay } from "../plan-match";
import { classifyChannel } from "../web";

/**
 * Ask Claude: questions about the dashboard's numbers, answered by Claude.
 * The server calls Anthropic's API itself (the key never reaches a browser). Claude only gets read-only tools that run here on
 * the dashboard's own data, so it can never change anything. E-mail addresses and phone numbers are removed before anything is sent.
 * Settings, the key and the usage log live in data/ (git-ignored). ANTHROPIC_API_KEY in the server settings wins over a saved key.
 */

const DIR = () => path.join(process.cwd(), "data");
const SETTINGS = () => path.join(DIR(), "ask-claude.json");
const SECRET = () => path.join(DIR(), "ask-claude-key.json");
const LOG = () => path.join(DIR(), "ask-claude-log.jsonl");

export const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"];
export interface AskConfig {
  enabled: boolean;
  model: string;
  /** questions per day for the whole team (the sign-in does not tell this app who is asking) */
  dailyLimit: number;
}
const DEFAULTS: AskConfig = { enabled: true, model: "claude-sonnet-5-5", dailyLimit: 100 };
interface Stored {
  config: AskConfig;
  usage: { date: string; count: number };
}

export class AskError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ settings, key, usage */

const istDay = (now = Date.now()) => new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);

function readJson<T>(file: string): Partial<T> | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function writeJson(file: string, v: unknown, mode?: number) {
  fs.mkdirSync(DIR(), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), { encoding: "utf8", mode });
  fs.renameSync(tmp, file);
}

function readStored(): Stored {
  const v = readJson<Stored>(SETTINGS());
  const c: Partial<AskConfig> = v?.config ?? {};
  const lim = Number(c.dailyLimit);
  return {
    config: {
      enabled: c.enabled !== false,
      model: typeof c.model === "string" && /^[\w.:-]{3,60}$/.test(c.model) ? c.model : DEFAULTS.model,
      dailyLimit: Number.isFinite(lim) ? Math.min(5000, Math.max(0, Math.round(lim))) : DEFAULTS.dailyLimit,
    },
    usage: v?.usage?.date === istDay() ? { date: istDay(), count: Math.max(0, Number(v.usage.count) || 0) } : { date: istDay(), count: 0 },
  };
}

const savedKey = () => String(readJson<{ key: string }>(SECRET())?.key ?? "").trim();
const apiKey = () => (process.env.ANTHROPIC_API_KEY?.trim() || savedKey());
const keySource = (): "environment" | "saved" | "" => (process.env.ANTHROPIC_API_KEY?.trim() ? "environment" : savedKey() ? "saved" : "");
const keyHint = () => {
  const k = apiKey();
  return k ? "…" + k.slice(-4) : "";
};

export function askStatus() {
  const s = readStored();
  return {
    configured: !!apiKey(),
    source: keySource(),
    keyHint: keyHint(),
    enabled: s.config.enabled,
    model: s.config.model,
    models: MODELS,
    dailyLimit: s.config.dailyLimit,
    usedToday: s.usage.count,
  };
}

export function saveAskSettings(input: { key?: string; clearKey?: boolean; model?: string; dailyLimit?: number; enabled?: boolean }) {
  const s = readStored();
  if (typeof input.model === "string" && input.model.trim()) {
    if (!/^[\w.:-]{3,60}$/.test(input.model.trim())) throw new AskError("That model name does not look right.", 400);
    s.config.model = input.model.trim();
  }
  if (input.dailyLimit !== undefined) {
    const n = Number(input.dailyLimit);
    if (!Number.isFinite(n) || n < 0 || n > 5000) throw new AskError("Questions per day must be a number from 0 to 5000.", 400);
    s.config.dailyLimit = Math.round(n);
  }
  if (typeof input.enabled === "boolean") s.config.enabled = input.enabled;
  if (input.clearKey) {
    try {
      fs.unlinkSync(SECRET());
    } catch {
      /* nothing saved */
    }
  }
  const key = typeof input.key === "string" ? input.key.trim() : "";
  if (key) {
    if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw new AskError("That does not look like an Anthropic API key (it starts with sk-ant-).", 400);
    writeJson(SECRET(), { key }, 0o600);
  }
  writeJson(SETTINGS(), s);
  return askStatus();
}

function bump() {
  const s = readStored();
  s.usage = { date: istDay(), count: s.usage.count + 1 };
  writeJson(SETTINGS(), s);
}

function log(entry: Record<string, unknown>) {
  try {
    fs.mkdirSync(DIR(), { recursive: true });
    if (fs.existsSync(LOG()) && fs.statSync(LOG()).size > 5e6) fs.renameSync(LOG(), LOG() + ".old");
    fs.appendFileSync(LOG(), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  } catch {
    /* logging must never stop an answer */
  }
}
export function askLog(limit = 40) {
  try {
    const lines = fs.readFileSync(LOG(), "utf8").trim().split("\n").filter(Boolean).slice(-limit);
    return lines.map((l) => JSON.parse(l)).reverse();
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ what leaves the server */

function mask(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => (/^\d{4}-\d{2}-\d{2}/.test(m.trim()) || m.replace(/\D/g, "").length < 9 ? m : "[phone]"));
}
function maskDeep<T>(o: T): T {
  if (typeof o === "string") return mask(o) as T;
  if (Array.isArray(o)) return o.map(maskDeep) as T;
  // ids and links are long numbers that look like phone numbers; they are not personal data
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "id" || k === "url" ? v : maskDeep(v)])) as T;
  return o;
}

/* ------------------------------------------------------------------ read-only tools */

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown, d: number, lo = 1, hi = 50) => Math.min(hi, Math.max(lo, Math.round(Number(v) || d)));
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const round = (n: number, d = 0) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : 0);
const trunc = (s: string, n: number) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

function period(a: Args) {
  const today = istDay();
  let to = DAY_RE.test(str(a.to)) ? str(a.to) : today;
  let from = DAY_RE.test(str(a.from)) ? str(a.from) : shiftDay(to, -29);
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

function livePosts(ds: Dataset, a: Args) {
  const { from, to } = period(a);
  const platform = str(a.platform).toLowerCase();
  const account = str(a.account_id);
  const paid = a.include_paid === true;
  return ds.posts.filter((p) => {
    const d = postDay(p);
    if (d < from || d > to) return false;
    if (platform && p.platform.toLowerCase() !== platform) return false;
    if (account && p.accountId !== account) return false;
    if (!paid && p.paid) return false;
    return true;
  });
}

const accountName = (ds: Dataset, id: string) => ds.accounts.find((x) => x.id === id)?.name ?? id;

function compactPost(ds: Dataset, p: Post) {
  const er = engagementRate(p);
  return {
    id: p.id,
    date: postDay(p),
    platform: p.platform,
    account: accountName(ds, p.accountId),
    format: p.format,
    caption: trunc(p.caption, 140),
    product: p.product || undefined,
    category: p.category || undefined,
    paid: p.paid || undefined,
    impressions: p.impressions,
    reach: p.reach,
    likes: p.likes,
    comments: p.comments,
    shares: p.shares,
    saves: p.saves,
    clicks: p.clicks,
    video_views: p.videoViews,
    engagements: engagements(p),
    engagement_rate_pct: er === null ? null : round(er, 2),
    url: p.url,
  };
}

const sumOf = (ps: Post[], f: (p: Post) => number | null | undefined) => ps.reduce((t, p) => t + (f(p) ?? 0), 0);
const hasAny = (ps: Post[], f: (p: Post) => number | null | undefined) => ps.some((p) => f(p) != null);

function metricTotals(ps: Post[]) {
  const er = ps.map(engagementRate).filter((x): x is number => x !== null);
  return {
    posts: ps.length,
    impressions: hasAny(ps, (p) => p.impressions) ? sumOf(ps, (p) => p.impressions) : null,
    reach_sum_of_posts: hasAny(ps, (p) => p.reach) ? sumOf(ps, (p) => p.reach) : null,
    engagements: sumOf(ps, engagements),
    likes: sumOf(ps, (p) => p.likes),
    comments: sumOf(ps, (p) => p.comments),
    shares: sumOf(ps, (p) => p.shares),
    clicks: hasAny(ps, (p) => p.clicks) ? sumOf(ps, (p) => p.clicks) : null,
    video_views: hasAny(ps, (p) => p.videoViews) ? sumOf(ps, (p) => p.videoViews) : null,
    avg_engagement_rate_pct: er.length ? round(er.reduce((t, x) => t + x, 0) / er.length, 2) : null,
  };
}

async function dataset(): Promise<Dataset> {
  const { ds } = await getDataset();
  if (!ds) throw new AskError("The dashboard has no data loaded yet.", 503);
  return ds;
}

const POST_FILTERS = {
  from: { type: "string", description: "first day, YYYY-MM-DD (default: 30 days ago)" },
  to: { type: "string", description: "last day, YYYY-MM-DD (default: today)" },
  platform: { type: "string", enum: ["LinkedIn", "Instagram", "Facebook", "YouTube"] },
  account_id: { type: "string", description: "an account id from the accounts tool" },
  include_paid: { type: "boolean", description: "also count paid (boosted) posts; default is organic only, like the dashboard" },
};

const SORTS: Record<string, (p: Post) => number> = {
  engagements: (p) => engagements(p),
  impressions: (p) => p.impressions ?? -1,
  reach: (p) => p.reach ?? -1,
  clicks: (p) => p.clicks ?? -1,
  likes: (p) => p.likes,
  comments: (p) => p.comments,
  shares: (p) => p.shares,
  video_views: (p) => p.videoViews ?? -1,
  engagement_rate: (p) => engagementRate(p) ?? -1,
  date: (p) => Date.parse(p.publishedAt),
};

const GROUPS: Record<string, (ds: Dataset, p: Post) => string> = {
  platform: (_, p) => p.platform,
  account: (ds, p) => accountName(ds, p.accountId),
  format: (_, p) => p.format,
  product: (_, p) => p.product || "(none)",
  category: (_, p) => p.category || "(none)",
  objective: (_, p) => p.objective,
  month: (_, p) => postDay(p).slice(0, 7),
  week: (_, p) => {
    const d = new Date(`${postDay(p)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  },
  weekday: (_, p) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${postDay(p)}T00:00:00Z`).getUTCDay()],
  campaign: (ds, p) => ds.campaigns.find((c) => c.id === p.campaignId)?.name ?? "(none)",
};

const TOOLS = [
  {
    name: "data_status",
    description: "The accounts (ids, platform, name), the first and last day each account's data covers, when the data was last refreshed and which live connections have a problem. Call this first when you need an account id or are unsure how fresh the data is.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "overview",
    description: "Headline numbers for a period: number of posts, impressions, reach, engagements, likes, comments, shares, clicks, video views and average engagement rate, plus follower counts and new followers per account. Organic posts only unless include_paid is true.",
    input_schema: { type: "object", properties: POST_FILTERS },
  },
  {
    name: "top_posts",
    description: "Individual posts ranked by a metric (best first, or worst first with order=asc). Returns up to 25 compact rows with the numbers and the link.",
    input_schema: {
      type: "object",
      properties: {
        ...POST_FILTERS,
        format: { type: "string", description: "e.g. Image, Carousel, Video, Reel, Document, Poll, Text, Short" },
        product: { type: "string" },
        text: { type: "string", description: "words that must appear in the caption" },
        sort_by: { type: "string", enum: Object.keys(SORTS) },
        order: { type: "string", enum: ["desc", "asc"] },
        limit: { type: "integer", description: "1 to 25, default 10" },
      },
    },
  },
  {
    name: "breakdown",
    description: "Posts grouped by platform, account, format, product, category, objective, campaign, month, week or weekday, with posts, impressions, engagements, clicks and average engagement rate per group. Use it for 'which format works best', 'posts per month', 'best weekday'.",
    input_schema: {
      type: "object",
      properties: { ...POST_FILTERS, group_by: { type: "string", enum: Object.keys(GROUPS) }, sort_by: { type: "string", enum: ["posts", "impressions", "engagements", "clicks", "avg_engagement_rate_pct", "key"] } },
      required: ["group_by"],
    },
  },
  {
    name: "followers",
    description: "Follower counts per account at the start and end of a period, and the new followers reported day by day (where the platform gives them).",
    input_schema: { type: "object", properties: { from: POST_FILTERS.from, to: POST_FILTERS.to, account_id: POST_FILTERS.account_id } },
  },
  {
    name: "website_traffic",
    description: "Website visits from Google Analytics for a period: sessions, new users, engaged sessions and key events (enquiries), grouped by channel, source, medium, campaign, landing_page, day or month. Set social_only to see only visits that came from social platforms.",
    input_schema: {
      type: "object",
      properties: {
        from: POST_FILTERS.from,
        to: POST_FILTERS.to,
        group_by: { type: "string", enum: ["channel", "source", "medium", "campaign", "landing_page", "day", "month"] },
        social_only: { type: "boolean" },
        limit: { type: "integer", description: "1 to 40, default 15" },
      },
      required: ["group_by"],
    },
  },
  {
    name: "ads",
    description: "Meta ad results for a period, grouped by campaign, day or month: spend, impressions, clicks, link clicks and leads, in the ad account's currency. Reach is not added up because it cannot be summed across days.",
    input_schema: { type: "object", properties: { from: POST_FILTERS.from, to: POST_FILTERS.to, group_by: { type: "string", enum: ["campaign", "day", "month"] } } },
  },
  {
    name: "leads",
    description: "Enquiries, quotations and orders from Lead Desk for a period (by enquiry date), grouped by source, industry, product_line, country or month: counts, quoted value and won value in rupees. Not available until Lead Desk is connected.",
    input_schema: { type: "object", properties: { from: POST_FILTERS.from, to: POST_FILTERS.to, group_by: { type: "string", enum: ["source", "industry", "product_line", "country", "month"] } }, required: ["group_by"] },
  },
  {
    name: "planning_calendar",
    description: "What the team has planned to post (the planning calendar): date, topic, format, platforms, accounts (the pages it is for) and status, for a period. Also the content calendar (blogs, newsletters) when kind is content.",
    input_schema: { type: "object", properties: { from: POST_FILTERS.from, to: POST_FILTERS.to, kind: { type: "string", enum: ["plan", "content"] } } },
  },
];

async function runTool(name: string, a: Args): Promise<unknown> {
  const ds = await dataset();
  switch (name) {
    case "data_status": {
      return {
        today: istDay(),
        data_refreshed_at: ds.updatedAt,
        source: ds.source,
        accounts: ds.accounts.map((x) => ({ id: x.id, platform: x.platform, name: x.name, data_from: ds.coverage?.[x.id]?.from, data_to: ds.coverage?.[x.id]?.to })),
        live_connections: Object.fromEntries(Object.entries(ds.live ?? {}).map(([k, v]) => [k, v.error ? `problem: ${trunc(v.error, 120)}` : `ok${v.syncedAt ? ", synced " + v.syncedAt : ""}${v.note ? " (" + trunc(v.note, 100) + ")" : ""}`])),
        lead_desk_connected: !!ds.leads?.length,
        ads_connected: !!ds.ads?.length,
        ads_currency: ds.adsCurrency,
      };
    }
    case "overview": {
      const ps = livePosts(ds, a);
      const { from, to } = period(a);
      return { period: { from, to }, organic_only: a.include_paid !== true, ...metricTotals(ps), followers: followerRows(ds, from, to, str(a.account_id), str(a.platform)) };
    }
    case "top_posts": {
      let ps = livePosts(ds, a);
      const f = str(a.format).toLowerCase();
      const pr = str(a.product).toLowerCase();
      const tx = str(a.text).toLowerCase();
      if (f) ps = ps.filter((p) => p.format.toLowerCase() === f);
      if (pr) ps = ps.filter((p) => p.product.toLowerCase().includes(pr));
      if (tx) ps = ps.filter((p) => p.caption.toLowerCase().includes(tx));
      const key = SORTS[str(a.sort_by)] ?? SORTS.engagements;
      const dir = str(a.order) === "asc" ? 1 : -1;
      ps = [...ps].sort((x, y) => dir * (key(x) - key(y)));
      return { matches: ps.length, rows: ps.slice(0, num(a.limit, 10, 1, 25)).map((p) => compactPost(ds, p)) };
    }
    case "breakdown": {
      const g = GROUPS[str(a.group_by)];
      if (!g) return { error: "group_by must be one of: " + Object.keys(GROUPS).join(", ") };
      const groups = new Map<string, Post[]>();
      for (const p of livePosts(ds, a)) {
        const k = g(ds, p);
        groups.set(k, [...(groups.get(k) ?? []), p]);
      }
      const rows = [...groups].map(([key, ps]) => {
        const t = metricTotals(ps);
        return { key, posts: t.posts, impressions: t.impressions, engagements: t.engagements, clicks: t.clicks, avg_engagement_rate_pct: t.avg_engagement_rate_pct };
      });
      const sort = str(a.sort_by);
      const chrono = ["month", "week"].includes(str(a.group_by));
      rows.sort((x, y) => (chrono || sort === "key" ? (x.key < y.key ? -1 : 1) : ((y[(sort || "posts") as "posts"] as number) ?? -1) - ((x[(sort || "posts") as "posts"] as number) ?? -1)));
      return { group_by: a.group_by, groups: rows.length, rows: rows.slice(0, 40) };
    }
    case "followers": {
      const { from, to } = period(a);
      return { period: { from, to }, accounts: followerRows(ds, from, to, str(a.account_id), "") };
    }
    case "website_traffic": {
      const { from, to } = period(a);
      const by = str(a.group_by);
      const keyOf: Record<string, (r: Dataset["web"][number]) => string> = {
        channel: (r) => classifyChannel(r),
        source: (r) => r.source || "(none)",
        medium: (r) => r.medium || "(none)",
        campaign: (r) => r.campaign || "(none)",
        landing_page: (r) => r.landingPage || "(none)",
        day: (r) => r.date,
        month: (r) => r.date.slice(0, 7),
      };
      if (!keyOf[by]) return { error: "group_by must be one of: " + Object.keys(keyOf).join(", ") };
      const rows = new Map<string, { key: string; sessions: number; new_users: number; engaged_sessions: number; key_events: number }>();
      let total = 0;
      for (const r of ds.web) {
        if (r.date < from || r.date > to) continue;
        if (a.social_only === true && !["Social", "Paid social"].includes(classifyChannel(r))) continue;
        const k = keyOf[by](r);
        const o = rows.get(k) ?? { key: k, sessions: 0, new_users: 0, engaged_sessions: 0, key_events: 0 };
        o.sessions += r.sessions;
        o.new_users += r.newUsers;
        o.engaged_sessions += r.engagedSessions;
        o.key_events += r.keyEvents;
        rows.set(k, o);
        total += r.sessions;
      }
      const all = [...rows.values()].sort((x, y) => (by === "day" || by === "month" ? (x.key < y.key ? -1 : 1) : y.sessions - x.sessions));
      return { period: { from, to }, total_sessions: total, groups: all.length, rows: all.slice(0, num(a.limit, 15, 1, 40) + (by === "day" ? 60 : 0)).map((o) => ({ ...o, key: mask(o.key) })) };
    }
    case "ads": {
      if (!ds.ads?.length) return { error: "Meta ads data is not connected." };
      const { from, to } = period(a);
      const by = str(a.group_by) || "campaign";
      const rows = new Map<string, { key: string; spend: number; impressions: number; clicks: number; link_clicks: number; leads: number }>();
      for (const r of ds.ads) {
        if (r.date < from || r.date > to) continue;
        const k = by === "day" ? r.date : by === "month" ? r.date.slice(0, 7) : r.campaignName;
        const o = rows.get(k) ?? { key: k, spend: 0, impressions: 0, clicks: 0, link_clicks: 0, leads: 0 };
        o.spend += r.spend;
        o.impressions += r.impressions;
        o.clicks += r.clicks;
        o.link_clicks += r.linkClicks;
        o.leads += r.leads;
        rows.set(k, o);
      }
      const all = [...rows.values()].map((o) => ({ ...o, spend: round(o.spend, 2) }));
      all.sort((x, y) => (by === "campaign" ? y.spend - x.spend : x.key < y.key ? -1 : 1));
      return { period: { from, to }, currency: ds.adsCurrency, rows: all.slice(0, 60), total_spend: round(all.reduce((t, o) => t + o.spend, 0), 2) };
    }
    case "leads": {
      if (!ds.leads?.length) return { error: "Lead Desk is not connected yet." };
      const { from, to } = period(a);
      const by = str(a.group_by);
      const keyOf: Record<string, (l: NonNullable<Dataset["leads"]>[number]) => string> = {
        source: (l) => l.source,
        industry: (l) => l.industry,
        product_line: (l) => l.productLine,
        country: (l) => l.country,
        month: (l) => l.date.slice(0, 7),
      };
      if (!keyOf[by]) return { error: "group_by must be one of: " + Object.keys(keyOf).join(", ") };
      const rows = new Map<string, { key: string; enquiries: number; quoted: number; quoted_inr: number; won: number; won_inr: number }>();
      for (const l of ds.leads) {
        if (l.date < from || l.date > to) continue;
        const k = keyOf[by](l) || "(blank)";
        const o = rows.get(k) ?? { key: k, enquiries: 0, quoted: 0, quoted_inr: 0, won: 0, won_inr: 0 };
        o.enquiries++;
        if (l.quotedOn || l.quotationValue) {
          o.quoted++;
          o.quoted_inr += l.quotationValue ?? 0;
        }
        if (l.wonOn || l.saleValue) {
          o.won++;
          o.won_inr += l.saleValue ?? 0;
        }
        rows.set(k, o);
      }
      const all = [...rows.values()].sort((x, y) => (by === "month" ? (x.key < y.key ? -1 : 1) : y.enquiries - x.enquiries));
      return { period: { from, to }, date_basis: "enquiry date", rows: all.slice(0, 30).map((o) => ({ ...o, quoted_inr: Math.round(o.quoted_inr), won_inr: Math.round(o.won_inr) })) };
    }
    case "planning_calendar": {
      const { from, to } = period({ from: a.from, to: a.to ?? shiftDay(istDay(), 45) });
      const kind = str(a.kind) === "content" ? "content" : "plan";
      const names = new Map(((await getDataset().catch(() => null))?.ds?.accounts ?? []).map((x) => [x.id, x.name]));
      const rows = (await readCal(kind))
        .filter((r) => String(r.date) >= from && String(r.date) <= to)
        .sort((x, y) => String(x.date).localeCompare(String(y.date)))
        .slice(0, 60)
        .map((r) => (kind === "plan" ? { date: r.date, topic: trunc(String(r.topic), 120), format: r.format, platforms: r.platforms, accounts: (Array.isArray(r.accounts) ? r.accounts : []).map((id) => names.get(id) ?? id), status: r.status } : { date: r.date, type: r.type, title: trunc(String(r.title), 120), owner: r.owner, status: r.status }));
      return { period: { from, to }, kind, rows };
    }
    default:
      return { error: "Unknown tool " + name };
  }
}

function followerRows(ds: Dataset, from: string, to: string, account: string, platform: string) {
  const accounts = ds.accounts.filter((x) => (!account || x.id === account) && (!platform || x.platform.toLowerCase() === platform.toLowerCase()));
  return accounts.map((acc) => {
    const pts = ds.followers.filter((f) => f.accountId === acc.id).sort((x, y) => x.date.localeCompare(y.date));
    const upTo = (d: string) => [...pts].reverse().find((f) => f.date <= d);
    const start = upTo(shiftDay(from, -1));
    const end = upTo(to);
    const daily = (ds.daily ?? []).filter((d) => d.accountId === acc.id && d.date >= from && d.date <= to);
    const hasNew = daily.some((d) => d.newFollowers != null);
    return {
      account_id: acc.id,
      account: acc.name,
      platform: acc.platform,
      followers_at_start: start ? { date: start.date, followers: start.followers } : null,
      followers_at_end: end ? { date: end.date, followers: end.followers } : null,
      change: start && end ? end.followers - start.followers : null,
      new_followers_reported: hasNew ? daily.reduce((t, d) => t + (d.newFollowers ?? 0), 0) : null,
    };
  });
}

/* ------------------------------------------------------------------ talking to Anthropic */

function upstream(status: number, body: { error?: { message?: string } } | null, model: string): AskError {
  const m = body?.error?.message ?? "";
  if (status === 401 || status === 403) return new AskError(`Claude did not accept the API key (${m || "authentication failed"}). Check the key in Settings, Ask Claude.`);
  if (status === 404) return new AskError(`Claude does not know the model "${model}". Choose another model in Settings, Ask Claude. ${m ? `(${m})` : ""}`.trim());
  if (status === 429) return new AskError("Anthropic is limiting requests right now. Please try again in a minute.");
  if (status === 400 && /credit|billing/i.test(m)) return new AskError(`The Anthropic account has no credit left. Add credit at console.anthropic.com (Plans and billing). ${m}`);
  if (status >= 500) return new AskError(`Anthropic is busy or having a problem (${status}). Please try again shortly.`);
  return new AskError(`Claude returned an error: ${m || "status " + status}`);
}

interface Block {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Args;
}
interface ApiReply {
  content: Block[];
  stop_reason: string;
  usage?: { input_tokens?: number; output_tokens?: number };
  model?: string;
}

async function callOnce(body: unknown, model: string): Promise<ApiReply> {
  const base = (process.env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey(), "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    const code = (e as { cause?: { code?: string } })?.cause?.code ?? (e as Error).name;
    throw new AskError(`Could not reach Anthropic (api.anthropic.com). The server needs internet access. (${code})`);
  }
  const json = (await res.json().catch(() => null)) as (ApiReply & { error?: { message?: string } }) | null;
  if (!res.ok || !json) throw upstream(res.status, json, model);
  return json;
}
async function callApi(body: unknown, model: string) {
  try {
    return await callOnce(body, model);
  } catch (e) {
    if (e instanceof AskError && /busy or having/.test(e.message)) {
      await new Promise((r) => setTimeout(r, 1500));
      return callOnce(body, model);
    }
    throw e;
  }
}

const SYSTEM = (today: string) => `You are the assistant inside TRITORC's internal social media and website analytics dashboard. TRITORC makes industrial bolting, on-site machining and pipeline tools.
Today is ${today} (India time). Answer only from the tools: they read the dashboard's own data. Call a tool for every number you quote; never guess or invent numbers, and quote numbers exactly as the tools return them.
Rules of the data: the dashboard counts organic posts only unless asked otherwise; LinkedIn does not report reach (impressions are its base); engagement = likes + comments + shares + saves; follower history may start later than post history; a null value means the platform does not report it (say "not reported", never 0). Money from Lead Desk is in Indian rupees; ad spend is in the currency the tool returns.
If the data is missing, old or does not cover the period asked, say so plainly (the data_status tool tells you how fresh it is). Keep answers short and in plain English, lead with the answer, use a short list or a few lines of numbers when it helps, and mention the period you used. You cannot change anything in the dashboard; if asked to, explain where in the dashboard the person can do it.`;

export interface AskTurn {
  role: "user" | "assistant";
  content: string;
}

export async function askClaude(history: AskTurn[]): Promise<{ answer: string; tools: string[]; used: number; limit: number }> {
  const s = readStored();
  if (!s.config.enabled) throw new AskError("Ask Claude is switched off. An administrator can switch it on in Settings.", 403);
  if (!apiKey()) throw new AskError("Ask Claude is not set up yet. An administrator needs to add the API key in Settings.", 503);
  if (s.config.dailyLimit && s.usage.count >= s.config.dailyLimit) throw new AskError(`The team has used today's ${s.config.dailyLimit} questions. It resets at midnight India time, or an administrator can raise the limit in Settings.`, 429);

  const turns = history
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length || turns[turns.length - 1].role !== "user") throw new AskError("Type a question first.", 400);

  const model = s.config.model;
  const question = turns[turns.length - 1].content;
  const messages: { role: string; content: unknown }[] = turns;
  const used: string[] = [];
  let tokensIn = 0;
  let tokensOut = 0;
  bump();
  try {
    for (let round = 0; round < 8; round++) {
      const reply = await callApi({ model, max_tokens: 1800, system: SYSTEM(istDay()), tools: TOOLS, messages }, model);
      tokensIn += reply.usage?.input_tokens ?? 0;
      tokensOut += reply.usage?.output_tokens ?? 0;
      const calls = reply.content.filter((b) => b.type === "tool_use");
      if (reply.stop_reason === "tool_use" && calls.length) {
        messages.push({ role: "assistant", content: reply.content });
        const results = [];
        for (const c of calls) {
          used.push(c.name ?? "?");
          let out: unknown;
          try {
            out = maskDeep(await runTool(c.name ?? "", c.input ?? {}));
          } catch (e) {
            out = { error: e instanceof Error ? e.message : "The tool failed" };
          }
          const text = JSON.stringify(out);
          results.push({ type: "tool_result", tool_use_id: c.id, content: text.length > 24_000 ? text.slice(0, 24_000) + "…(cut)" : text });
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      const answer = reply.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (!answer) throw new AskError("Claude gave an empty answer. Please ask again.");
      log({ q: trunc(mask(question), 200), tools: [...new Set(used)], in: tokensIn, out: tokensOut, model, ok: true });
      return { answer, tools: [...new Set(used)], used: readStored().usage.count, limit: s.config.dailyLimit };
    }
    throw new AskError("That question needed too many steps. Try asking it in a narrower way.");
  } catch (e) {
    log({ q: trunc(mask(question), 200), tools: [...new Set(used)], in: tokensIn, out: tokensOut, model, ok: false, error: e instanceof Error ? trunc(e.message, 160) : "failed" });
    throw e;
  }
}

/** Settings > Test the connection: a tiny question with no data. */
export async function testAsk(): Promise<{ model: string; reply: string; ms: number }> {
  if (!apiKey()) throw new AskError("Add an API key first.", 400);
  const model = readStored().config.model;
  const t0 = Date.now();
  const r = await callApi({ model, max_tokens: 20, messages: [{ role: "user", content: "Reply with the single word OK." }] }, model);
  return { model, reply: r.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim().slice(0, 40), ms: Date.now() - t0 };
}
