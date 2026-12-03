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
import { mongoConfigured, readState, writeState } from "./mongo";

const API = "https://api.brevo.com/v3";
const TTL_MS = 10 * 60 * 1000;

export interface BrevoCampaign {
  id: number;
  name: string;
  subject: string;
  type: string;
  status: string;
  /** sent date for sent campaigns, planned date for scheduled ones, "" for drafts */
  date: string;
  sender: string;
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
  contacts: { total: number; recent: BrevoContact[] };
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
  /** the copy shown is older than the refresh interval; a fresh one is being fetched in the background */
  stale?: boolean;
}

// one shared holder: the start-up warm job and the API route are separate modules inside Next, so plain variables would not be shared
type Held = { cache: { at: number; data: BrevoLive } | null; inflight: Promise<BrevoResult> | null; detail: Map<number, { at: number; data: BrevoCampaignDetail }> };
const held = ((globalThis as unknown as { __brevoHeld?: Held }).__brevoHeld ??= { cache: null, inflight: null, detail: new Map() });
const SAVED_KEY = "brevo_cache";

/** The last good copy is also kept in the shared database, so a restart does not start from nothing. */
async function loadSaved() {
  if (!mongoConfigured()) return null;
  try {
    const s = await readState<{ at: number; data: BrevoLive }>(SAVED_KEY);
    return s?.data ? s : null;
  } catch {
    return null;
  }
}
async function saveCopy(c: { at: number; data: BrevoLive }) {
  if (!mongoConfigured()) return;
  try {
    await writeState(SAVED_KEY, c);
  } catch {
    /* the memory copy still works */
  }
}

async function brevo<T>(path: string, key: string, params: Record<string, string> = {}): Promise<T> {
  const u = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const res = await fetch(u, { cache: "no-store", headers: { "api-key": key, accept: "application/json" } });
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

/** The pages of a Brevo list endpoint, up to `max` rows. `pageParam` is for endpoints that use page numbers instead of offsets. */
async function paged<T>(path: string, key: string, field: string, params: Record<string, string>, max: number, limit = 100, pageParam = false): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i * limit < max; i++) {
    const page = await brevo<Record<string, unknown>>(path, key, { ...params, limit: String(limit), ...(pageParam ? { page: String(i + 1) } : { offset: String(i * limit) }) });
    const rows = (page[field] as T[] | undefined) ?? [];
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
  sender?: { name?: string; email?: string };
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
interface RawAttribute {
  name: string;
  enumeration?: { value: number; label: string }[];
}

const day = (s?: string) => (s ?? "").slice(0, 10);

const refresh = (): Promise<BrevoResult> => (held.inflight ??= fetchBrevo().finally(() => (held.inflight = null)));

/**
 * What the Brevo page gets. Normally an instant answer from the saved copy; a copy older than 10 minutes is shown at once
 * and refreshed in the background. "Sync now" (force) waits for fresh numbers.
 */
export async function loadBrevo(force = false): Promise<BrevoResult> {
  if (!process.env.BREVO_API_KEY?.trim()) return { configured: false };
  if (force) return refresh();
  if (!held.cache || Date.now() - held.cache.at >= TTL_MS) {
    // nothing in memory, or an old copy: a newer one may have been saved (by the warm job, or before a restart)
    const saved = await loadSaved();
    if (saved && (!held.cache || saved.at > held.cache.at)) held.cache = saved;
  }
  if (held.cache) {
    const stale = Date.now() - held.cache.at >= TTL_MS;
    if (stale) void refresh();
    return { configured: true, data: held.cache.data, ...(stale ? { stale: true } : {}) };
  }
  return refresh(); // the very first time ever: nothing saved yet
}

/** Called once when the server starts: loads the saved copy and keeps it fresh, so people never wait for Brevo. */
export function warmBrevo() {
  if (!process.env.BREVO_API_KEY?.trim()) return;
  const g = globalThis as { __brevoWarm?: boolean };
  if (g.__brevoWarm) return;
  g.__brevoWarm = true;
  void loadBrevo();
  setInterval(() => void refresh(), TTL_MS - 60_000).unref();
}

async function fetchBrevo(): Promise<BrevoResult> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) return { configured: false };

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
      safe("Campaigns", paged<RawCampaign>("emailCampaigns", key, "campaigns", { statistics: "globalStats", sort: "desc" }, 5000), []),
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
        contacts: l.uniqueSubscribers ?? l.totalSubscribers ?? 0,
        unsubscribed: l.totalBlacklisted ?? 0,
      })),
      folders: rawFolders.map((f) => ({ id: f.id, name: f.name, contacts: f.uniqueSubscribers ?? f.totalSubscribers ?? 0 })),
      segments: (segs.segments ?? []).map((s) => ({ id: s.id, name: s.segmentName, category: s.categoryName ?? "", updatedAt: day(s.updatedAt) })),
      contacts: {
        total: contactPage.count ?? 0,
        recent: (contactPage.contacts ?? []).map((c) => {
          const a = c.attributes ?? {};
          return {
            id: c.id,
            email: c.email ?? "",
            name: String(a.NAME ?? ([a.FIRSTNAME, a.LASTNAME].filter(Boolean).join(" ") || "")),
            company: String(a.COMPANY_NAME ?? ""),
            country: a.COUNTRY != null ? enumLabel("COUNTRY", a.COUNTRY) : "",
            industry: a.SELECT_YOUR_INDUSTRY != null ? enumLabel("SELECT_YOUR_INDUSTRY", a.SELECT_YOUR_INDUSTRY) : "",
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
    held.cache = { at: Date.now(), data };
    void saveCopy(held.cache);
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
const detailCache = held.detail;
export async function loadBrevoCampaign(id: number): Promise<BrevoCampaignDetail> {
  const hit = detailCache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const data = await fetchCampaignDetail(id);
  detailCache.set(id, { at: Date.now(), data });
  if (detailCache.size > 200) detailCache.delete(detailCache.keys().next().value as number);
  return data;
}

async function fetchCampaignDetail(id: number): Promise<BrevoCampaignDetail> {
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
