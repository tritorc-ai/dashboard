/**
 * Live Brevo (email) data: campaigns (sent, scheduled, draft) with statistics, contacts, lists, folders, segments,
 * blocked contacts, companies, templates, senders, domains and transactional email (summary, daily, event log).
 * Server-only: the key comes from the environment and is sent in a header, never to the browser.
 *
 * Environment:
 *   BREVO_API_KEY  Brevo -> top-right menu -> SMTP & API -> API keys tab -> Generate a new API key (starts with xkeysib-)
 *
 * Not in Brevo's public API, so not here: automations (workflows), forms, landing pages, web push, conversations.
 */
const API = "https://api.brevo.com/v3";
/** after this the copy counts as old: it is still returned at once, and a fresh one is fetched in the background */
const TTL_MS = 10 * 60 * 1000;
/** while someone has looked at Brevo data within this time, the copy is kept fresh in the background */
const KEEP_WARM_MS = 2 * 60 * 60 * 1000;
/** most Brevo calls in flight at once (Brevo answers 429 when pushed too hard) */
const MAX_PARALLEL = 8;

export interface BrevoCampaign {
  id: number;
  name: string;
  subject: string;
  type: string;
  status: string;
  /** sent date for sent campaigns, planned date for scheduled ones, "" for drafts */
  date: string;
  sender: string;
  /** the sender's address (`sender` above is the display name when there is one) */
  senderEmail: string;
  replyTo: string;
  /** audience: list ids, exclusion list ids and segment ids */
  listIds: number[];
  exclusionListIds: number[];
  segmentIds: number[];
  tag: string;
  sent: number;
  delivered: number;
  opens: number;
  totalOpens: number;
  clickers: number;
  clicks: number;
  softBounces: number;
  hardBounces: number;
  unsubscribes: number;
  complaints: number;
  appleMpp: number;
}
export interface BrevoList {
  id: number;
  name: string;
  folder: string;
  /** the Brevo folder the list sits in (0 when unknown) */
  folderId: number;
  contacts: number;
  unsubscribed: number;
}
export interface BrevoContact {
  id: number;
  email: string;
  name: string;
  company: string;
  country: string;
  industry: string;
  lists: string;
  blocked: boolean;
  createdAt: string;
  modifiedAt: string;
}
export interface BrevoLive {
  syncedAt: string;
  account: {
    name: string;
    email: string;
    timezone: string;
    planCredits: number;
    planType: string;
    planEnds: string;
  };
  campaigns: BrevoCampaign[];
  lists: BrevoList[];
  folders: { id: number; name: string; contacts: number }[];
  segments: { id: number; name: string; category: string; updatedAt: string }[];
  contacts: {
    total: number;
    recent: BrevoContact[];
    /** the account's own attribute names for country, industry and company; null when the account has none (or the attribute list could not be read) */
    fields: { country: string | null; industry: string | null; company: string | null };
  };
  blocked: { email: string; reason: string; blockedAt: string; sender: string }[];
  blockedTotal: number;
  companies: { id: string; name: string; domain: string; contacts: number; createdAt: string }[];
  templates: { id: number; name: string; subject: string; sender: string; active: boolean; tag: string; modifiedAt: string }[];
  senders: { id: number; name: string; email: string; active: boolean }[];
  domains: { domain: string; authenticated: boolean; verified: boolean; provider: string }[];
  transactional: {
    summary: Record<string, number>;
    daily: { date: string; requests: number; delivered: number; opens: number; clicks: number; bounces: number; blocked: number; spam: number }[];
    events: { date: string; email: string; event: string; subject: string; from: string; templateId: number }[];
  };
  /** sections that could not be loaded, one line each */
  warnings: string[];
}
export interface BrevoResult {
  configured: boolean;
  data?: BrevoLive;
  error?: string;
  /** the copy is older than 10 minutes and a fresh one is being fetched; asking again shortly gets it */
  stale?: boolean;
}

/**
 * One copy for the whole server. It lives on globalThis because the startup code (instrumentation) and the API route
 * are bundled separately and would otherwise each get their own.
 */
interface State {
  at: number;
  data: BrevoLive | null;
  running: Promise<BrevoResult> | null;
  asked: number;
  warm: boolean;
}
const g = globalThis as unknown as { __tritorcBrevo?: State };
const state = (): State => (g.__tritorcBrevo ??= { at: 0, data: null, running: null, asked: 0, warm: false });

let active = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function brevo<T>(path: string, key: string, params: Record<string, string | string[]> = {}): Promise<T> {
  const u = new URL(`${API}/${path}`);
  // an array becomes a repeated parameter (listIds=1&listIds=2)
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) for (const x of v) u.searchParams.append(k, x);
    else u.searchParams.set(k, v);
  }
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await slot(() => fetch(u, { cache: "no-store", headers: { "api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(60_000) }));
    if (res.status !== 429 || attempt >= 3) break;
    await wait(Math.min(10, Number(res.headers.get("retry-after")) || 1 + attempt) * 1000);
  }
  if (!res.ok) {
    let detail = "";
    try {
      detail = ((await res.json()) as { message?: string }).message ?? "";
    } catch {
      /* no body */
    }
    throw new Error(`Brevo API ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return (await res.json()) as T;
}

/**
 * One read-only Brevo call for other server modules (the readiness checks). Throws "Brevo is not connected" without a key
 * and "Brevo API <status>: <message>" on an error answer; neither message ever contains the key.
 */
export async function brevoRead<T>(path: string, params: Record<string, string | string[]> = {}): Promise<T> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) throw new Error("Brevo is not connected");
  return brevo<T>(path, key, params);
}

/**
 * The pages of a Brevo list endpoint, up to `max` rows. `pageParam` is for endpoints that use page numbers instead of
 * offsets. When the first page says how many rows there are, the other pages are fetched side by side.
 */
async function paged<T>(path: string, key: string, field: string, params: Record<string, string>, max: number, limit = 100, pageParam = false): Promise<T[]> {
  const page = async (i: number) => {
    const p = await brevo<Record<string, unknown>>(path, key, { ...params, limit: String(limit), ...(pageParam ? { page: String(i + 1) } : { offset: String(i * limit) }) });
    return { rows: (p[field] as T[] | undefined) ?? [], count: typeof p.count === "number" ? p.count : null };
  };
  const first = await page(0);
  const out = [...first.rows];
  if (first.rows.length < limit) return out;
  const pages = Math.ceil(Math.min(max, first.count ?? 0) / limit);
  if (pages > 1) {
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, k) => page(k + 1)));
    for (const r of rest) out.push(...r.rows);
    return out;
  }
  // no total given: carry on one page at a time
  for (let i = 1; i * limit < max; i++) {
    const { rows } = await page(i);
    out.push(...rows);
    if (rows.length < limit) break;
  }
  return out;
}

interface RawStats {
  sent?: number;
  delivered?: number;
  uniqueViews?: number;
  viewed?: number;
  clickers?: number;
  uniqueClicks?: number;
  hardBounces?: number;
  softBounces?: number;
  unsubscriptions?: number;
  complaints?: number;
  appleMppOpens?: number;
}
interface RawCampaign {
  id: number;
  name?: string;
  subject?: string;
  type?: string;
  status?: string;
  sentDate?: string;
  scheduledAt?: string;
  tag?: string;
  replyTo?: string;
  sender?: { name?: string; email?: string };
  recipients?: { lists?: number[]; exclusionLists?: number[]; segments?: number[] };
  statistics?: { globalStats?: RawStats };
}
interface RawContact {
  id: number;
  email?: string;
  emailBlacklisted?: boolean;
  createdAt?: string;
  modifiedAt?: string;
  listIds?: number[];
  attributes?: Record<string, string | number | boolean>;
}
export interface RawAttribute {
  name: string;
  enumeration?: { value: number; label: string }[];
}

/**
 * Which contact attributes hold country, industry and company: found in the account's own attribute list (or named by
 * BREVO_ATTR_COUNTRY / BREVO_ATTR_INDUSTRY / BREVO_ATTR_COMPANY), never assumed. Null when the account has none, or when
 * the attribute list could not be read.
 */
export function detectContactFields(attributes: { name: string }[] | undefined): { country: string | null; industry: string | null; company: string | null } {
  if (!attributes) return { country: null, industry: null, company: null };
  const names = new Set(attributes.map((a) => a.name.toUpperCase()));
  const detect = (envName: string, candidates: string[]): string | null => {
    const set = process.env[envName]?.trim().toUpperCase();
    if (set) return names.has(set) ? set : null;
    return candidates.find((c) => names.has(c)) ?? null;
  };
  return {
    country: detect("BREVO_ATTR_COUNTRY", ["COUNTRY", "COUNTRY_NAME"]),
    industry: detect("BREVO_ATTR_INDUSTRY", ["SELECT_YOUR_INDUSTRY", "INDUSTRY", "VERTICAL", "SECTOR"]),
    company: detect("BREVO_ATTR_COMPANY", ["COMPANY_NAME", "COMPANY", "ORGANIZATION", "ORGANISATION"]),
  };
}

const day = (s?: string) => (s ?? "").slice(0, 10);

/**
 * Brevo data for the pages. A full load takes several seconds, so nobody waits for it after the first one: the last copy
 * is returned at once and, when it is older than 10 minutes, a fresh one is fetched in the background. Only `force`
 * (the Refresh button) waits for new data.
 */
export async function loadBrevo(force = false): Promise<BrevoResult> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) return { configured: false };
  const s = state();
  s.asked = Date.now();
  if (force || !s.data) return refresh(s, key);
  if (Date.now() - s.at < TTL_MS) return { configured: true, data: s.data };
  void refresh(s, key);
  return { configured: true, data: s.data, stale: true };
}

/** One load at a time: callers that arrive while it runs share it. A failed load keeps the previous copy. */
function refresh(s: State, key: string): Promise<BrevoResult> {
  s.running ??= fetchAll(key)
    .then((r) => {
      if (r.data) {
        s.data = r.data;
        s.at = Date.now();
      }
      return r;
    })
    .finally(() => {
      s.running = null;
    });
  return s.running;
}

/** Called when the server starts: loads Brevo once, then keeps it fresh while people are using it. */
export function warmBrevo() {
  const s = state();
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key || s.warm) return;
  s.warm = true;
  void refresh(s, key);
  const timer = setInterval(() => {
    if (Date.now() - s.asked < KEEP_WARM_MS && Date.now() - s.at > TTL_MS - 60_000) void refresh(s, key);
  }, 60_000);
  timer.unref?.();
}

async function fetchAll(key: string): Promise<BrevoResult> {
  const warnings: string[] = [];
  /** one section failing must not hide the rest */
  const safe = async <T,>(name: string, p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      warnings.push(`${name}: ${e instanceof Error ? e.message : "failed"}`);
      return fallback;
    }
  };

  try {
    // the account call doubles as the key check: a bad key stops here with one clear error
    const acct = await brevo<{
      companyName?: string;
      email?: string;
      dateTimePreferences?: { timezone?: string };
      plan?: { type?: string; credits?: number; endDate?: string }[];
    }>("account", key);

    const [rawCampaigns, rawLists, rawFolders, segs, contactPage, attrs, rawBlocked, rawCompanies, rawTemplates, senders, domains, summary, reports, events] = await Promise.all([
      // without the email HTML a page of 100 campaigns is about 0.5 MB instead of 2.5 MB
      safe("Campaigns", paged<RawCampaign>("emailCampaigns", key, "campaigns", { statistics: "globalStats", sort: "desc", excludeHtmlContent: "true" }, 5000), []),
      safe("Lists", paged<{ id: number; name: string; folderId?: number; uniqueSubscribers?: number; totalSubscribers?: number; totalBlacklisted?: number }>("contacts/lists", key, "lists", {}, 1000, 50), []),
      safe("Folders", paged<{ id: number; name: string; uniqueSubscribers?: number; totalSubscribers?: number }>("contacts/folders", key, "folders", {}, 500, 50), []),
      safe("Segments", brevo<{ segments?: { id: number; segmentName: string; categoryName?: string; updatedAt?: string }[] }>("contacts/segments", key), {}),
      safe("Contacts", brevo<{ contacts?: RawContact[]; count?: number }>("contacts", key, { limit: "1000", sort: "desc" }), {}),
      safe("Contact attributes", brevo<{ attributes?: RawAttribute[] }>("contacts/attributes", key), {}),
      safe("Blocked contacts", paged<{ email: string; reason?: { message?: string }; blockedAt?: string; senderEmail?: string }>("smtp/blockedContacts", key, "contacts", {}, 2000), []),
      safe("Companies", paged<{ id: string; attributes?: { name?: string; domain?: string; number_of_contacts?: number; created_at?: string } }>("companies", key, "items", {}, 5000, 1000, true), []),
      safe("Templates", brevo<{ templates?: { id: number; name: string; subject?: string; isActive?: boolean; tag?: string; modifiedAt?: string; sender?: { name?: string; email?: string } }[] }>("smtp/templates", key, { limit: "1000" }), {}),
      safe("Senders", brevo<{ senders?: { id: number; name: string; email: string; active: boolean }[] }>("senders", key), {}),
      safe("Domains", brevo<{ domains?: { domain_name: string; authenticated?: boolean; verified?: boolean; provider?: string }[] }>("senders/domains", key), {}),
      safe("Transactional summary", brevo<Record<string, number | string>>("smtp/statistics/aggregatedReport", key, { days: "90" }), {}),
      // Brevo allows at most 30 days per call here
      safe("Transactional daily report", brevo<{ reports?: Record<string, number | string>[] }>("smtp/statistics/reports", key, { days: "30" }), {}),
      safe("Transactional event log", brevo<{ events?: { date: string; email: string; event: string; subject?: string; from?: string; templateId?: number }[] }>("smtp/statistics/events", key, { limit: "500", days: "30" }), {}),
    ]);

    // which attribute holds the country, industry and company: read from the account's attribute list, never assumed
    const fields = detectContactFields(attrs.attributes);
    const folderName = new Map(rawFolders.map((f) => [f.id, f.name]));
    const listName = new Map(rawLists.map((l) => [l.id, l.name]));
    const enumLabel = (attr: string, v: unknown) => {
      const e = attrs.attributes?.find((a) => a.name === attr)?.enumeration?.find((x) => String(x.value) === String(v));
      return e?.label ?? String(v ?? "");
    };

    const campaigns: BrevoCampaign[] = rawCampaigns.map((c) => {
      const s = c.statistics?.globalStats ?? {};
      const sent = s.sent ?? 0;
      const soft = s.softBounces ?? 0;
      const hard = s.hardBounces ?? 0;
      return {
        id: c.id,
        name: c.name ?? "",
        subject: c.subject ?? "",
        type: c.type ?? "",
        status: c.status ?? "",
        date: day(c.sentDate || c.scheduledAt),
        sender: c.sender?.name ?? c.sender?.email ?? "",
        senderEmail: (c.sender?.email ?? "").trim().toLowerCase(),
        replyTo: (c.replyTo ?? "").trim().toLowerCase(),
        listIds: (c.recipients?.lists ?? []).filter((x) => typeof x === "number"),
        exclusionListIds: (c.recipients?.exclusionLists ?? []).filter((x) => typeof x === "number"),
        segmentIds: (c.recipients?.segments ?? []).filter((x) => typeof x === "number"),
        tag: c.tag ?? "",
        sent,
        delivered: s.delivered ?? Math.max(0, sent - soft - hard),
        opens: s.uniqueViews ?? 0,
        totalOpens: s.viewed ?? 0,
        clickers: s.clickers ?? 0,
        clicks: s.uniqueClicks ?? 0,
        softBounces: soft,
        hardBounces: hard,
        unsubscribes: s.unsubscriptions ?? 0,
        complaints: s.complaints ?? 0,
        appleMpp: s.appleMppOpens ?? 0,
      };
    });

    const num = (v: unknown) => (typeof v === "number" ? v : Number(v) || 0);
    const summaryNums: Record<string, number> = {};
    for (const [k, v] of Object.entries(summary)) if (k !== "range" && typeof v === "number") summaryNums[k] = v;

    const data: BrevoLive = {
      syncedAt: new Date().toISOString(),
      account: {
        name: acct.companyName || acct.email || "Brevo",
        email: acct.email ?? "",
        timezone: acct.dateTimePreferences?.timezone ?? "",
        planCredits: acct.plan?.[0]?.credits ?? 0,
        planType: acct.plan?.[0]?.type ?? "",
        planEnds: day(acct.plan?.[0]?.endDate),
      },
      campaigns,
      lists: rawLists.map((l) => ({
        id: l.id,
        name: l.name,
        folder: folderName.get(l.folderId ?? -1) ?? "",
        folderId: l.folderId ?? 0,
        contacts: l.uniqueSubscribers ?? l.totalSubscribers ?? 0,
        unsubscribed: l.totalBlacklisted ?? 0,
      })),
      folders: rawFolders.map((f) => ({ id: f.id, name: f.name, contacts: f.uniqueSubscribers ?? f.totalSubscribers ?? 0 })),
      segments: (segs.segments ?? []).map((s) => ({ id: s.id, name: s.segmentName, category: s.categoryName ?? "", updatedAt: day(s.updatedAt) })),
      contacts: {
        total: contactPage.count ?? 0,
        fields,
        recent: (contactPage.contacts ?? []).map((c) => {
          const a = c.attributes ?? {};
          return {
            id: c.id,
            email: c.email ?? "",
            name: String(a.NAME ?? ([a.FIRSTNAME, a.LASTNAME].filter(Boolean).join(" ") || "")),
            company: String(a[fields.company ?? "COMPANY_NAME"] ?? ""),
            country: a[fields.country ?? "COUNTRY"] != null ? enumLabel(fields.country ?? "COUNTRY", a[fields.country ?? "COUNTRY"]) : "",
            industry: a[fields.industry ?? "SELECT_YOUR_INDUSTRY"] != null ? enumLabel(fields.industry ?? "SELECT_YOUR_INDUSTRY", a[fields.industry ?? "SELECT_YOUR_INDUSTRY"]) : "",
            lists: (c.listIds ?? []).map((id) => listName.get(id) ?? String(id)).join(", "),
            blocked: !!c.emailBlacklisted,
            createdAt: day(c.createdAt),
            modifiedAt: day(c.modifiedAt),
          };
        }),
      },
      blocked: rawBlocked.map((b) => ({ email: b.email, reason: b.reason?.message ?? "", blockedAt: day(b.blockedAt), sender: b.senderEmail ?? "" })),
      blockedTotal: rawBlocked.length,
      companies: rawCompanies.map((c) => ({
        id: c.id,
        name: c.attributes?.name ?? "",
        domain: c.attributes?.domain ?? "",
        contacts: c.attributes?.number_of_contacts ?? 0,
        createdAt: day(c.attributes?.created_at),
      })),
      templates: (rawTemplates.templates ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        subject: t.subject ?? "",
        sender: t.sender?.name ?? t.sender?.email ?? "",
        active: !!t.isActive,
        tag: t.tag ?? "",
        modifiedAt: day(t.modifiedAt),
      })),
      senders: (senders.senders ?? []).map((s) => ({ id: s.id, name: s.name, email: s.email, active: s.active })),
      domains: (domains.domains ?? []).map((d) => ({ domain: d.domain_name, authenticated: !!d.authenticated, verified: !!d.verified, provider: d.provider ?? "" })),
      transactional: {
        summary: summaryNums,
        daily: (reports.reports ?? []).map((d) => ({
          date: String(d.date),
          requests: num(d.requests),
          delivered: num(d.delivered),
          opens: num(d.uniqueOpens ?? d.opens),
          clicks: num(d.uniqueClicks ?? d.clicks),
          bounces: num(d.hardBounces) + num(d.softBounces),
          blocked: num(d.blocked),
          spam: num(d.spamReports),
        })),
        events: (events.events ?? []).map((e) => ({ date: e.date, email: e.email, event: e.event, subject: e.subject ?? "", from: e.from ?? "", templateId: e.templateId ?? 0 })),
      },
      warnings,
    };
    return { configured: true, data };
  } catch (e) {
    return { configured: true, error: e instanceof Error ? e.message : "Brevo request failed" };
  }
}

export interface BrevoCampaignDetail {
  id: number;
  name: string;
  subject: string;
  previewText: string;
  status: string;
  type: string;
  sentDate: string;
  scheduledAt: string;
  createdAt: string;
  modifiedAt: string;
  sender: string;
  replyTo: string;
  tag: string;
  shareLink: string;
  listIds: number[];
  /** per list */
  byList: { listId: number; sent: number; delivered: number; opens: number; clicks: number; unsubscribes: number }[];
  links: { url: string; clicks: number }[];
  devices: { name: string; opens: number; clicks: number }[];
  browsers: { name: string; opens: number; clicks: number }[];
  domains: { name: string; sent: number; delivered: number; opens: number; clicks: number }[];
}

/** One campaign's detail: links, devices, browsers, domains and numbers per list. */
export async function loadBrevoCampaign(id: number): Promise<BrevoCampaignDetail> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) throw new Error("Brevo is not connected");
  const c = await brevo<Record<string, unknown>>(`emailCampaigns/${id}`, key, { statistics: "globalStats" });
  const st = (c.statistics ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, Record<string, unknown>>) : {});
  const sender = (c.sender ?? {}) as { name?: string; email?: string };
  const flat = (o: Record<string, Record<string, unknown>>) =>
    Object.entries(o)
      .map(([name, v]) => ({ name, opens: n(v.uniqueViews), clicks: n(v.uniqueClicks) }))
      .filter((x) => x.opens || x.clicks);
  const devices = Object.values(obj(st.statsByDevice)).flatMap((group) => flat(group as Record<string, Record<string, unknown>>));
  return {
    id,
    name: s(c.name),
    subject: s(c.subject),
    previewText: s(c.previewText),
    status: s(c.status),
    type: s(c.type),
    sentDate: s(c.sentDate),
    scheduledAt: s(c.scheduledAt),
    createdAt: s(c.createdAt),
    modifiedAt: s(c.modifiedAt),
    sender: sender.name ?? sender.email ?? "",
    replyTo: s(c.replyTo),
    tag: s(c.tag),
    shareLink: s(c.shareLink),
    listIds: (((c.recipients ?? {}) as { lists?: number[] }).lists ?? []).filter((x) => typeof x === "number"),
    byList: ((st.campaignStats as Record<string, unknown>[] | undefined) ?? []).map((l) => ({
      listId: n(l.listId),
      sent: n(l.sent),
      delivered: n(l.delivered),
      opens: n(l.uniqueViews),
      clicks: n(l.uniqueClicks),
      unsubscribes: n(l.unsubscriptions),
    })),
    links: Object.entries((st.linksStats ?? {}) as Record<string, number>)
      .map(([url, clicks]) => ({ url, clicks: n(clicks) }))
      .sort((a, b) => b.clicks - a.clicks),
    devices: devices.sort((a, b) => b.opens - a.opens),
    browsers: flat(obj(st.statsByBrowser)).sort((a, b) => b.opens - a.opens),
    domains: Object.entries(obj(st.statsByDomain)).map(([name, v]) => ({ name, sent: n(v.sent), delivered: n(v.delivered), opens: n(v.uniqueViews), clicks: n(v.uniqueClicks) })),
  };
}
