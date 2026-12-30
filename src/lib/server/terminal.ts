import crypto from "node:crypto";
import type { Dataset } from "../types";
import { readActivity, readResponsible } from "./activity-store";
import { loadBrevo, type BrevoLive } from "./brevo-api";
import { getDataset } from "./dataset-cache";
import { readPlan } from "./brevo-plan-store";
import { mongoConfigured, readState } from "./mongo";
import { readLinks } from "./utm-store";

/**
 * Read-only "Marketing Terminal" API for the Social dashboard (see src/app/api/terminal). It only reads, through the same
 * loaders the dashboard pages use, and strips secrets from every row.
 *   TERMINAL_API_KEY  the key callers send in the "x-api-key" header (the API refuses everything while it is unset)
 *   TERMINAL_ORIGIN   optional: the only browser origin allowed by CORS; empty = no browser access (server-to-server only)
 * nginx also only lets the terminal server's address reach /api/terminal/.
 */
type Row = Record<string, unknown>;
type Groups = { dataset: Dataset | null; activity: Row[]; responsible: Record<string, string>; plan: Row[]; utm: Row[]; overlay: unknown; web: unknown; brevo: BrevoLive | null };
type Group = keyof Groups;

const asRows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const one = (key: string, value: unknown): Row[] => (value == null ? [] : [{ key, value }]);

/** collection name -> where its rows come from, and the date field that ?from / ?to filter on */
const COLLECTIONS: Record<string, { group: Group; date?: string; rows: (g: Groups) => Row[] }> = {
  accounts: { group: "dataset", rows: (g) => asRows(g.dataset?.accounts) },
  posts: { group: "dataset", date: "publishedAt", rows: (g) => asRows(g.dataset?.posts) },
  followers: { group: "dataset", date: "date", rows: (g) => asRows(g.dataset?.followers) },
  campaigns: { group: "dataset", rows: (g) => asRows(g.dataset?.campaigns) },
  targets: { group: "dataset", rows: (g) => asRows(g.dataset?.targets) },
  website_daily: { group: "dataset", date: "date", rows: (g) => asRows(g.dataset?.web) },
  audience: { group: "dataset", rows: (g) => asRows(g.dataset?.audience) },
  ads_daily: { group: "dataset", date: "date", rows: (g) => asRows(g.dataset?.ads) },
  dataset_info: {
    group: "dataset",
    rows: (g) => (g.dataset ? [{ updatedAt: g.dataset.updatedAt, source: g.dataset.source, adsCurrency: g.dataset.adsCurrency, coverage: g.dataset.coverage, live: g.dataset.live }] : []),
  },
  utm_links: { group: "utm", rows: (g) => g.utm },
  activity_calendar: { group: "activity", date: "date", rows: (g) => g.activity },
  activity_responsible: { group: "responsible", rows: (g) => Object.entries(g.responsible).map(([postId, name]) => ({ postId, name })) },
  brevo_plan: { group: "plan", date: "date", rows: (g) => g.plan },
  ui_overlay: { group: "overlay", rows: (g) => one("overlay", g.overlay) },
  ui_web_imports: { group: "web", rows: (g) => one("web", g.web) },
  brevo_account: { group: "brevo", rows: (g) => (g.brevo ? [{ ...g.brevo.account, syncedAt: g.brevo.syncedAt, blockedTotal: g.brevo.blockedTotal, contactsTotal: g.brevo.contacts.total, warnings: g.brevo.warnings }] : []) },
  brevo_campaigns: { group: "brevo", date: "date", rows: (g) => asRows(g.brevo?.campaigns) },
  brevo_lists: { group: "brevo", rows: (g) => asRows(g.brevo?.lists) },
  brevo_folders: { group: "brevo", rows: (g) => asRows(g.brevo?.folders) },
  brevo_segments: { group: "brevo", rows: (g) => asRows(g.brevo?.segments) },
  brevo_contacts_recent: { group: "brevo", date: "createdAt", rows: (g) => asRows(g.brevo?.contacts.recent) },
  brevo_blocked: { group: "brevo", date: "blockedAt", rows: (g) => asRows(g.brevo?.blocked) },
  brevo_companies: { group: "brevo", date: "createdAt", rows: (g) => asRows(g.brevo?.companies) },
  brevo_templates: { group: "brevo", date: "modifiedAt", rows: (g) => asRows(g.brevo?.templates) },
  brevo_senders: { group: "brevo", rows: (g) => asRows(g.brevo?.senders) },
  brevo_domains: { group: "brevo", rows: (g) => asRows(g.brevo?.domains) },
  brevo_transactional_daily: { group: "brevo", date: "date", rows: (g) => asRows(g.brevo?.transactional.daily) },
  brevo_transactional_events: { group: "brevo", date: "date", rows: (g) => asRows(g.brevo?.transactional.events) },
};
export const COLLECTION_NAMES = Object.keys(COLLECTIONS);

// ---- secrets never leave ----
const SECRET_KEY = /password|passwd|hash|token|secret|api_?key|authorization|credential|private_?key|bearer|^pass$/i;
const SECRET_VALUE = /mongodb(\+srv)?:\/\/[^@\s/]+@|Bearer\s+[A-Za-z0-9._~+/-]{12,}|[?&]access_token=/i;
export function redact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redact);
  if (v instanceof Date) return v.toISOString();
  if (v && typeof v === "object") {
    const o: Row = {};
    for (const [k, x] of Object.entries(v as Row)) if (!SECRET_KEY.test(k)) o[k] = redact(x);
    return o;
  }
  return typeof v === "string" && SECRET_VALUE.test(v) ? "[removed]" : v;
}

// ---- auth + CORS ----
const sha = (s: string) => crypto.createHash("sha256").update(s).digest();
export function keyState(request: Request): "ok" | "unauthorized" | "not-configured" {
  const want = process.env.TERMINAL_API_KEY?.trim();
  if (!want || want.length < 24) return "not-configured"; // a short key counts as no key, so a weak one can never open the API
  const given = request.headers.get("x-api-key");
  return given && crypto.timingSafeEqual(sha(given), sha(want)) ? "ok" : "unauthorized";
}
export function corsHeaders(request: Request): Record<string, string> {
  const origin = (process.env.TERMINAL_ORIGIN || "").replace(/\/+$/, "");
  const base = { Vary: "Origin", "Cache-Control": "no-store" };
  const allow = { "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "x-api-key, Content-Type", "Access-Control-Max-Age": "600" };
  if (origin && request.headers.get("origin") === origin) return { ...base, ...allow, "Access-Control-Allow-Origin": origin };
  return base;
}
export const json = (request: Request, body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders(request) });

// ---- loading (reuses the dashboard's own loaders; a source that fails only empties its own collections) ----
async function load(group: Group): Promise<{ value: Groups[Group]; note?: string }> {
  try {
    switch (group) {
      case "dataset": return { value: (await getDataset()).ds }; // the cached copy the pages use, so callers cannot make the server rebuild it on every request
      case "activity": return { value: asRows(await readActivity()) };
      case "responsible": return { value: await readResponsible() };
      case "plan": return { value: asRows(await readPlan()) };
      case "utm": return { value: asRows(await readLinks()) };
      case "overlay": return { value: mongoConfigured() ? await readState("overlay") : null, note: mongoConfigured() ? undefined : "shared database not connected" };
      case "web": return { value: mongoConfigured() ? await readState("web") : null, note: mongoConfigured() ? undefined : "shared database not connected" };
      case "brevo": {
        const r = await loadBrevo();
        return { value: r.data ?? null, note: r.configured ? r.error : "Brevo is not connected" };
      }
    }
  } catch (e) {
    return { value: group === "dataset" || group === "brevo" || group === "overlay" || group === "web" ? null : group === "responsible" ? {} : [], note: e instanceof Error ? e.message.replace(/mongodb(\+srv)?:\/\/\S+/gi, "[URI]") : "failed" };
  }
}

export interface FullOptions { collection?: string | null; page: number; limit: number; from: string; to: string }
export async function readFull(o: FullOptions) {
  const names = o.collection ? [o.collection] : COLLECTION_NAMES;
  const wanted = [...new Set(names.map((n) => COLLECTIONS[n].group))];
  const loaded = await Promise.all(wanted.map(async (g) => [g, await load(g)] as const));
  const groups: Partial<Record<Group, unknown>> = {};
  const notes: Partial<Record<Group, string | undefined>> = {};
  for (const [g, r] of loaded) { groups[g] = r.value; notes[g] = r.note; }
  const collections: Record<string, { total: number; page: number; limit: number; rows: unknown[]; note?: string }> = {};
  for (const n of names) {
    const c = COLLECTIONS[n];
    let rows = c.rows(groups as Groups);
    if (c.date && (o.from || o.to)) {
      const f = c.date;
      rows = rows.filter((r) => {
        const d = String(r[f] ?? "").slice(0, 10);
        return d && (!o.from || d >= o.from) && (!o.to || d <= o.to);
      });
    }
    const note = notes[c.group];
    collections[n] = { total: rows.length, page: o.page, limit: o.limit, rows: redact(rows.slice((o.page - 1) * o.limit, o.page * o.limit)) as unknown[], ...(note ? { note } : {}) };
  }
  return { source: "", generatedAt: new Date().toISOString(), collections };
}

// ---- summary ----
const n0 = (n: number) => Math.round(n).toLocaleString("en-US");
const fmtPct = (c: number, p: number) => (p ? `${c >= p ? "+" : ""}${(((c - p) / p) * 100).toFixed(1)}%` : "–");
const dayStr = (d: Date) => d.toISOString().slice(0, 10);

export async function summarise(name: string) {
  const [ds, act, brevo] = await Promise.all([load("dataset"), load("activity"), load("brevo")]);
  const d = ds.value as Dataset | null, b = brevo.value as BrevoLive | null, activity = act.value as Row[];
  const now = Date.now(), ago = (n: number) => new Date(now - n * 864e5).toISOString();
  const posts = d?.posts ?? [];
  const cur = posts.filter((p) => p.publishedAt >= ago(30)), prev = posts.filter((p) => p.publishedAt >= ago(60) && p.publishedAt < ago(30));
  const sum = (a: typeof posts, f: (p: (typeof posts)[number]) => number | null) => a.reduce((t, p) => t + (f(p) ?? 0), 0);
  const eng = (p: (typeof posts)[number]) => p.likes + p.comments + p.shares + (p.saves ?? 0);
  const latest = new Map<string, number>();
  const lastDate = new Map<string, string>();
  for (const f of d?.followers ?? []) if (!lastDate.has(f.accountId) || f.date > lastDate.get(f.accountId)!) { lastDate.set(f.accountId, f.date); latest.set(f.accountId, f.followers); }
  const followers = [...latest.values()].reduce((a, v) => a + v, 0);
  const upcoming = activity.filter((r) => String(r.date ?? "") >= dayStr(new Date())).length;
  const sent = (b?.campaigns ?? []).filter((c) => /sent/i.test(c.status) && c.date >= dayStr(new Date(now - 30 * 864e5))).length;
  const failed = Object.values(d?.live ?? {}).filter((x) => x.error).length;

  const k: [string, string, string, 0 | 1][] = [
    ["Posts (30d)", n0(cur.length), fmtPct(cur.length, prev.length), cur.length >= prev.length ? 1 : 0],
    ["Engagement (30d)", n0(sum(cur, eng)), fmtPct(sum(cur, eng), sum(prev, eng)), sum(cur, eng) >= sum(prev, eng) ? 1 : 0],
    ["Impressions (30d)", n0(sum(cur, (p) => p.impressions)), fmtPct(sum(cur, (p) => p.impressions), sum(prev, (p) => p.impressions)), sum(cur, (p) => p.impressions) >= sum(prev, (p) => p.impressions) ? 1 : 0],
    ["Followers (all accounts)", n0(followers), "", 1],
    ["Planned activities ahead", String(upcoming), "", 1],
    ["Email campaigns sent (30d)", b ? String(sent) : "–", b ? `${n0(b.contacts.total)} contacts` : "Brevo not connected", b ? 1 : 0],
  ];
  const rows = [...cur].sort((a, z) => eng(z) - eng(a)).slice(0, 10).map((p) => [p.platform, (p.caption || "").replace(/\s+/g, " ").slice(0, 70), p.publishedAt.slice(0, 10), n0(p.impressions ?? 0), n0(eng(p)), n0(p.clicks ?? 0)]);
  return {
    n: name,
    d: `TRITORC social media: posts, engagement, followers, planning and email for the last 30 days${d?.updatedAt ? ` (data as of ${d.updatedAt.slice(0, 10)})` : ""}`,
    st: !d ? "b" : failed ? "w" : "g",
    k,
    t: { title: "Top posts by engagement (last 30 days)", c: ["Platform", "Post", "Published", "Impressions", "Engagement", "Clicks"], r: rows },
  };
}
