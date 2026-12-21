import { brevoRead, detectContactFields, loadBrevo, type BrevoLive, type RawAttribute } from "./brevo-api";
import { dbHealth, scrub } from "./brevo-readiness";
import { readReadiness } from "./brevo-readiness-store";
import {
  BLOCKED_CLEAN_SHARE,
  BLOCKED_WATCH_SHARE,
  type CohortQuality,
  type CohortRow,
  type CohortsReport,
  type CohortVerdict,
  type ContactDetail,
  type ContactRow,
  type ContactsFilters,
  type ContactsPage,
  type MissingField,
} from "../brevo-contacts-types";

/**
 * The Brevo contact explorer and the cohort table. Read-only toward Brevo, never loads the whole base: contacts are read
 * a page at a time (Brevo's limit/offset), at most a few thousand rows per request, and kept for a minute.
 * Email addresses are masked on the server unless the caller is an administrator or editor who asked for them: a viewer's
 * response never contains one.
 */

const MINUTE = 60_000;
const PAGE_TTL = MINUTE;
const PAGE_CACHE_MAX = 40;
const QUALITY_TTL = 30 * MINUTE;
const ATTR_TTL = 60 * MINUTE;

// ---------- who may see addresses ----------

export const canRevealEmails = (role: string) => role === "admin" || role === "editor" || role === "local";
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}
/** the same mailbox once case, spaces and a +tag are ignored */
const normEmail = (e: string) => {
  const [l, d] = e.trim().toLowerCase().split("@");
  return d ? `${l.replace(/\+.*$/, "")}@${d}` : e.trim().toLowerCase();
};

// ---------- the account's contact attributes ----------

interface AttrInfo {
  at: number;
  ok: boolean;
  fields: { country: string | null; industry: string | null; company: string | null };
  enums: Map<string, Map<string, string>>;
}
interface State {
  attrs?: AttrInfo;
  pages: Map<string, { at: number; contacts: RawContact[]; count: number }>;
  quality: Map<string, CohortQuality>;
}
const g = globalThis as unknown as { __tritorcBrevoContacts?: State };
const state = (): State => (g.__tritorcBrevoContacts ??= { pages: new Map(), quality: new Map() });

async function attrInfo(): Promise<AttrInfo> {
  const s = state();
  if (s.attrs && Date.now() - s.attrs.at < (s.attrs.ok ? ATTR_TTL : 5 * MINUTE)) return s.attrs;
  try {
    const j = await brevoRead<{ attributes?: RawAttribute[] }>("contacts/attributes");
    const enums = new Map<string, Map<string, string>>();
    for (const a of j.attributes ?? []) if (a.enumeration) enums.set(a.name, new Map(a.enumeration.map((e) => [String(e.value), e.label])));
    s.attrs = { at: Date.now(), ok: true, fields: detectContactFields(j.attributes ?? []), enums };
  } catch {
    s.attrs = { at: Date.now(), ok: false, fields: { country: null, industry: null, company: null }, enums: new Map() };
  }
  return s.attrs;
}

// ---------- reading contacts ----------

interface RawContact {
  id: number;
  email?: string;
  emailBlacklisted?: boolean;
  createdAt?: string;
  modifiedAt?: string;
  listIds?: number[];
  attributes?: Record<string, string | number | boolean>;
}

async function rawPage(params: Record<string, string | string[]>): Promise<{ contacts: RawContact[]; count: number }> {
  const s = state();
  const key = JSON.stringify(params);
  const hit = s.pages.get(key);
  if (hit && Date.now() - hit.at < PAGE_TTL) return hit;
  const j = await brevoRead<{ contacts?: RawContact[]; count?: number }>("contacts", params);
  const page = { at: Date.now(), contacts: j.contacts ?? [], count: j.count ?? 0 };
  s.pages.set(key, page);
  while (s.pages.size > PAGE_CACHE_MAX) s.pages.delete(s.pages.keys().next().value as string);
  return page;
}

const day = (s?: string) => (s ?? "").slice(0, 10);
const hardReason = (r: string) => /hard|bounce/i.test(r);

interface Lookups {
  data: BrevoLive;
  attrs: AttrInfo;
  listName: Map<number, string>;
  listFolder: Map<number, number>;
  folderName: Map<number, string>;
  blocked: Map<string, { reason: string; at: string }>;
}
function lookups(data: BrevoLive, attrs: AttrInfo): Lookups {
  return {
    data,
    attrs,
    listName: new Map(data.lists.map((l) => [l.id, l.name])),
    listFolder: new Map(data.lists.map((l) => [l.id, l.folderId])),
    folderName: new Map(data.folders.map((f) => [f.id, f.name])),
    blocked: new Map(data.blocked.map((b) => [b.email.trim().toLowerCase(), { reason: b.reason, at: b.blockedAt }])),
  };
}

function toRow(c: RawContact, L: Lookups): ContactRow {
  const a = c.attributes ?? {};
  const F = L.attrs.fields;
  const val = (name: string | null) => (name && a[name] != null ? String(a[name]) : "");
  const label = (name: string | null) => {
    const v = val(name);
    return name && v ? (L.attrs.enums.get(name)?.get(v) ?? v) : "";
  };
  const email = c.email ?? "";
  const b = L.blocked.get(email.trim().toLowerCase());
  const country = label(F.country);
  const industry = label(F.industry);
  const company = val(F.company);
  const missing: MissingField[] = [];
  if (F.country && !country) missing.push("country");
  if (F.industry && !industry) missing.push("industry");
  if (F.company && !company) missing.push("company");
  const ids = c.listIds ?? [];
  const folders = [...new Set(ids.map((id) => L.folderName.get(L.listFolder.get(id) ?? -1)).filter((x): x is string => !!x))];
  return {
    id: c.id,
    email,
    emailMasked: false,
    name: String(a.NAME ?? ([a.FIRSTNAME, a.LASTNAME].filter(Boolean).join(" ") || "")),
    company,
    country,
    industry,
    lists: ids.map((id) => ({ id, name: L.listName.get(id) ?? `List ${id}` })),
    folders,
    blocked: !!c.emailBlacklisted,
    blockReason: b?.reason ?? "",
    blockedAt: b?.at ?? "",
    createdAt: day(c.createdAt),
    modifiedAt: day(c.modifiedAt),
    missing,
    duplicate: false,
  };
}

function flagDuplicates(rows: ContactRow[]) {
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(normEmail(r.email), (seen.get(normEmail(r.email)) ?? 0) + 1);
  for (const r of rows) r.duplicate = (seen.get(normEmail(r.email)) ?? 0) > 1;
}
function finish(rows: ContactRow[], reveal: boolean): ContactRow[] {
  return rows.map((r) => (reveal ? { ...r, emailMasked: false } : { ...r, email: maskEmail(r.email), emailMasked: true }));
}

// ---------- the explorer ----------

export interface ContactsOptions {
  offset: number;
  size: number;
  role: string;
  reveal: boolean;
  /** rows read from Brevo per call, and calls per request: the bound on the work one request may do */
  chunk?: number;
  maxChunks?: number;
}

const EMAIL_RE = /^[^\s@"\\]+@[^\s@"\\]+\.[^\s@"\\]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Filters checked and trimmed: they come from a query string. */
export function cleanFilters(f: ContactsFilters): ContactsFilters {
  const out: ContactsFilters = {};
  if (Number.isInteger(f.list) && (f.list as number) > 0) out.list = f.list;
  if (Number.isInteger(f.folder) && (f.folder as number) > 0) out.folder = f.folder;
  if (f.blocked === "yes" || f.blocked === "no") out.blocked = f.blocked;
  if (f.missing === "any" || f.missing === "country" || f.missing === "industry" || f.missing === "company") out.missing = f.missing;
  const q = (f.q ?? "").trim().slice(0, 100);
  if (q) out.q = q;
  if (f.from && DATE_RE.test(f.from)) out.from = f.from;
  if (f.to && DATE_RE.test(f.to)) out.to = f.to;
  return out;
}

/** Filters from a query string (checked again by cleanFilters). */
export function filtersFromQuery(sp: URLSearchParams): ContactsFilters {
  const int = (k: string) => (sp.get(k) && /^\d{1,10}$/.test(sp.get(k) as string) ? Number(sp.get(k)) : undefined);
  return cleanFilters({
    list: int("list"),
    folder: int("folder"),
    blocked: (sp.get("blocked") ?? undefined) as ContactsFilters["blocked"],
    missing: (sp.get("missing") ?? undefined) as ContactsFilters["missing"],
    q: sp.get("q") ?? undefined,
    from: sp.get("from") ?? undefined,
    to: sp.get("to") ?? undefined,
  });
}

async function open() {
  const r = await loadBrevo();
  if (!r.configured) return { configured: false as const };
  if (!r.data) return { configured: true as const, error: scrub(r.error ?? "Brevo could not be read") };
  const attrs = await attrInfo();
  return { configured: true as const, data: r.data, L: lookups(r.data, attrs) };
}

function emptyPage(o: ContactsOptions, extra: Partial<ContactsPage>): ContactsPage {
  return {
    configured: true,
    rows: [],
    nextOffset: null,
    offset: o.offset,
    size: o.size,
    scanned: 0,
    scanCapped: false,
    total: null,
    note: "",
    canReveal: canRevealEmails(o.role),
    revealed: false,
    fields: { country: null, industry: null, company: null },
    summary: { contactsTotal: 0, blockedTotal: 0, blockedByReason: [], lists: 0, folders: 0 },
    lists: [],
    folders: [],
    ...extra,
  };
}

export async function queryContacts(filters: ContactsFilters, o: ContactsOptions): Promise<ContactsPage> {
  const f = cleanFilters(filters);
  const ctx = await open();
  if (!ctx.configured) return emptyPage(o, { configured: false });
  if ("error" in ctx) return emptyPage(o, { error: ctx.error });
  const { data, L } = ctx;
  const reveal = o.reveal && canRevealEmails(o.role);
  const health = dbHealth(data);
  const base = {
    canReveal: canRevealEmails(o.role),
    revealed: reveal,
    fields: L.attrs.fields,
    summary: { contactsTotal: data.contacts.total, blockedTotal: data.blockedTotal, blockedByReason: health.blockedByReason, lists: data.lists.length, folders: data.folders.length },
    lists: data.lists.map((l) => ({ id: l.id, name: l.name, folderId: l.folderId, contacts: l.contacts })),
    folders: data.folders.map((x) => ({ id: x.id, name: x.name })),
  };

  // what Brevo can filter itself: lists (a folder is its lists), creation date from, an exact address
  const params: Record<string, string | string[]> = { sort: "desc" };
  const notes: string[] = [];
  let listIds: number[] | null = null;
  if (f.list) listIds = [f.list];
  else if (f.folder) listIds = data.lists.filter((l) => l.folderId === f.folder).map((l) => l.id).slice(0, 100);
  if (listIds && !listIds.length) return { ...emptyPage(o, base), note: "That folder has no lists." };
  if (listIds) params.listIds = listIds.map(String);
  const exactEmail = f.q && EMAIL_RE.test(f.q) ? f.q.toLowerCase() : null;
  if (exactEmail) params.filter = `equals(email,"${exactEmail}")`;
  if (f.from) {
    // a day before, because Brevo reads UTC and the dates here are India time; the exact day is checked below
    const d = new Date(`${f.from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    params.createdSince = `${d.toISOString().slice(0, 10)}T00:00:00.000Z`;
  }
  const text = f.q && !exactEmail ? f.q.toLowerCase() : "";
  const needsPost = !!(f.blocked || f.missing || f.to || f.from || text);
  const match = (r: ContactRow) => {
    if (f.blocked === "yes" && !r.blocked) return false;
    if (f.blocked === "no" && r.blocked) return false;
    if (f.missing === "any" && !r.missing.length) return false;
    if (f.missing && f.missing !== "any" && !r.missing.includes(f.missing)) return false;
    if (f.from && r.createdAt < f.from) return false;
    if (f.to && r.createdAt > f.to) return false;
    if (text && ![r.email, r.name, r.company].some((v) => v.toLowerCase().includes(text))) return false;
    return true;
  };
  if (needsPost) notes.push("These filters are checked on the rows read from Brevo, newest first, so a rare match may need more pages (Next)");
  else notes.push("Brevo did all the filtering");
  if (text) notes.push("text search covers name, company and address within the rows read; an exact address is looked up directly");

  const chunk = o.chunk ?? (needsPost ? 500 : Math.min(o.size, 1000));
  const maxChunks = o.maxChunks ?? (needsPost ? 4 : 1);
  const out: ContactRow[] = [];
  let cur = o.offset;
  let scanned = 0;
  let count = 0;
  let ended = false;
  try {
    for (let c = 0; c < maxChunks && out.length < o.size; c++) {
      const page = await rawPage({ ...params, limit: String(chunk), offset: String(cur) });
      count = page.count;
      scanned += page.contacts.length;
      let i = 0;
      for (; i < page.contacts.length; i++) {
        const row = toRow(page.contacts[i], L);
        if (match(row)) {
          out.push(row);
          if (out.length >= o.size) {
            i++;
            break;
          }
        }
      }
      cur += i;
      if (!page.contacts.length || (page.contacts.length < chunk && i >= page.contacts.length)) {
        ended = true;
        break;
      }
    }
  } catch (e) {
    return { ...emptyPage(o, base), error: scrub(e instanceof Error ? e.message : "Brevo request failed") };
  }
  const nextOffset = ended || cur >= count ? null : cur;
  flagDuplicates(out);
  return {
    ...emptyPage(o, base),
    rows: finish(out, reveal),
    nextOffset,
    scanned,
    scanCapped: nextOffset !== null && out.length < o.size,
    total: needsPost ? null : count,
    note: notes.join(". ") + ".",
  };
}

// ---------- CSV export ----------

export const EXPORT_MAX_ROWS = 5000;
const EXPORT_MAX_SCAN_CHUNKS = 10;

const cell = (v: string | number | boolean) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not read a cell as a formula
  return `"${s.replace(/"/g, '""')}"`;
};

export async function exportContacts(filters: ContactsFilters, role: string, reveal: boolean): Promise<{ csv: string; rows: number; truncated: boolean; note: string; revealed: boolean } | { error: string }> {
  const page = await queryContacts(filters, { offset: 0, size: EXPORT_MAX_ROWS, role, reveal, chunk: 1000, maxChunks: EXPORT_MAX_SCAN_CHUNKS });
  if (!page.configured) return { error: "Brevo is not connected" };
  if (page.error) return { error: page.error };
  const head = ["email", "name", "company", "country", "industry", "lists", "folders", "blocked", "block_reason", "blocked_on", "created", "modified", "missing_fields", "possible_duplicate"];
  const lines = [head.join(",")];
  for (const r of page.rows) {
    lines.push([r.email, r.name, r.company, r.country, r.industry, r.lists.map((l) => l.name).join("; "), r.folders.join("; "), r.blocked ? "yes" : "no", r.blockReason, r.blockedAt, r.createdAt, r.modifiedAt, r.missing.join("; "), r.duplicate ? "yes" : "no"].map(cell).join(","));
  }
  const truncated = page.nextOffset !== null;
  return {
    csv: lines.join("\r\n") + "\r\n",
    rows: page.rows.length,
    truncated,
    revealed: page.revealed,
    note: truncated ? `The file holds the ${page.rows.length.toLocaleString("en-IN")} matches found in the first ${page.scanned.toLocaleString("en-IN")} contacts read from Brevo (the limit is ${EXPORT_MAX_ROWS.toLocaleString("en-IN")} rows or ${(EXPORT_MAX_SCAN_CHUNKS * 1000).toLocaleString("en-IN")} contacts read); there may be more, so narrow the filters or pick a list.` : `${page.rows.length.toLocaleString("en-IN")} contacts exported.`,
  };
}

// ---------- one contact ----------

export async function contactDetail(id: number, role: string, reveal: boolean): Promise<ContactDetail | "not-configured" | "not-found"> {
  const ctx = await open();
  if (!ctx.configured) return "not-configured";
  if ("error" in ctx) throw new Error(ctx.error);
  let c: RawContact & { statistics?: Record<string, unknown> };
  try {
    c = await brevoRead(`contacts/${id}`, { identifierType: "contact_id" });
  } catch (e) {
    if (e instanceof Error && /404|not exist|not found/i.test(e.message)) return "not-found";
    throw new Error(scrub(e instanceof Error ? e.message : "Brevo request failed"));
  }
  const row = toRow(c, ctx.L);
  const show = reveal && canRevealEmails(role);
  const events: ContactDetail["events"] = [];
  let sentEvents: { campaignId?: number; eventTime?: string }[] = [];
  for (const [event, v] of Object.entries(c.statistics ?? {})) {
    if (!Array.isArray(v)) continue;
    const arr = v as { campaignId?: number; eventTime?: string }[];
    const last = arr.map((x) => x.eventTime ?? "").sort().pop() ?? "";
    events.push({ event, count: arr.length, last: day(last) });
    if (event === "messagesSent") sentEvents = arr;
  }
  const names = new Map(ctx.data.campaigns.map((x) => [x.id, x.name]));
  return {
    id: c.id,
    email: show ? row.email : maskEmail(row.email),
    emailMasked: !show,
    name: row.name,
    company: row.company,
    country: row.country,
    industry: row.industry,
    lists: row.lists.map((l) => l.name),
    blocked: row.blocked,
    blockReason: row.blockReason,
    blockedAt: row.blockedAt,
    createdAt: row.createdAt,
    modifiedAt: row.modifiedAt,
    events,
    recentCampaigns: sentEvents
      .filter((x) => x.campaignId)
      .sort((a, b) => (b.eventTime ?? "").localeCompare(a.eventTime ?? ""))
      .slice(0, 5)
      .map((x) => ({ id: x.campaignId as number, name: names.get(x.campaignId as number) ?? `Campaign ${x.campaignId}`, sent: day(x.eventTime) })),
  };
}

// ---------- cohorts ----------

const share = (a: number, b: number): number | null => (b > 0 ? (a / b) * 100 : null);

interface Agg {
  campaigns: Set<number>;
  solo: number;
  sent: number;
  delivered: number;
  hard: number;
  uns: number;
  cmp: number;
  lastSent: string;
}
const blankAgg = (): Agg => ({ campaigns: new Set(), solo: 0, sent: 0, delivered: 0, hard: 0, uns: 0, cmp: 0, lastSent: "" });

type Th = Awaited<ReturnType<typeof readReadiness>>["thresholds"];

function verdictOf(r: Omit<CohortRow, "verdict" | "reasons">, t: Th): { verdict: CohortVerdict; reasons: string[] } {
  if (r.contacts === 0) return { verdict: "empty", reasons: ["The list has no contacts"] };
  const clean: string[] = [];
  const watch: string[] = [];
  const f = (v: number | null, d = 2) => (v == null ? "" : `${v.toFixed(d)}%`);
  const scope = "of mail sent to this cohort alone";
  if (r.hardBounceRate != null) {
    if (r.hardBounceRate >= t.hardBounceCritical) clean.push(`hard bounces ${f(r.hardBounceRate)} ${scope} (pause level ${t.hardBounceCritical}%)`);
    else if (r.hardBounceRate >= t.hardBounceWarn) watch.push(`hard bounces ${f(r.hardBounceRate)} ${scope} (warning ${t.hardBounceWarn}%)`);
  }
  if (r.complaintRate != null) {
    if (r.complaintRate >= t.complaintCritical) clean.push(`complaints ${f(r.complaintRate, 3)} ${scope} (critical ${t.complaintCritical}%)`);
    else if (r.complaintRate >= t.complaintWarn) watch.push(`complaints ${f(r.complaintRate, 3)} ${scope} (warning ${t.complaintWarn}%)`);
  }
  if (r.unsubscribeRate != null) {
    if (r.unsubscribeRate >= t.unsubCritical) clean.push(`unsubscribes ${f(r.unsubscribeRate)} ${scope} (risk level ${t.unsubCritical}%)`);
    else if (r.unsubscribeRate >= t.unsubWarn) watch.push(`unsubscribes ${f(r.unsubscribeRate)} ${scope} (warning ${t.unsubWarn}%)`);
  }
  const q = r.quality;
  // Brevo's list counter and the flag on the contacts themselves can differ: the higher one counts
  const measuredBlocked = q?.blockedShare ?? null;
  const bs = Math.max(r.blockedShare ?? -1, measuredBlocked ?? -1);
  if (bs >= 0) {
    const what = measuredBlocked != null && measuredBlocked === bs ? `of the ${q?.sample.toLocaleString("en-IN")} measured contacts are` : "of the contacts are";
    if (bs >= BLOCKED_CLEAN_SHARE) clean.push(`${f(bs, 1)} ${what} blocked in Brevo`);
    else if (bs >= BLOCKED_WATCH_SHARE) watch.push(`${f(bs, 1)} ${what} blocked in Brevo`);
  }
  if (q?.missingAny != null) {
    const where = `of the ${q.sample.toLocaleString("en-IN")} measured contacts miss country, industry or company`;
    if (q.missingAny >= t.missingFieldWarnPct * 2) clean.push(`${f(q.missingAny, 0)} ${where}`);
    else if (q.missingAny >= t.missingFieldWarnPct) watch.push(`${f(q.missingAny, 0)} ${where}`);
  }
  if (clean.length) return { verdict: "clean", reasons: clean.concat(watch) };
  if (watch.length) return { verdict: "watch", reasons: watch };
  if (r.campaigns === 0) return { verdict: "unmailed", reasons: ["No sent campaign has targeted it yet: start small, with the most relevant contacts"] };
  const signal = r.hardBounceRate != null || r.unsubscribeRate != null || r.complaintRate != null || !!q;
  if (!signal) return { verdict: "nodata", reasons: [`Mailed through ${r.campaigns} shared campaign${r.campaigns === 1 ? "" : "s"}, whose numbers cannot be split by list, and fewer than ${t.minSample} emails went to it alone. Measure its data quality.`] };
  const ok: string[] = [];
  if (r.hardBounceRate != null) ok.push(`hard bounces ${f(r.hardBounceRate)}`);
  if (q?.missingAny != null) ok.push(`${f(q.missingAny, 0)} missing fields in the measured sample`);
  return { verdict: "healthy", reasons: [ok.length ? `Within thresholds: ${ok.join(", ")}` : "Within thresholds"] };
}

function cohortRow(kind: "list" | "folder", id: number, name: string, folder: string, listIds: number[], data: BrevoLive, aggs: Map<number, Agg>, t: Th, quality: CohortQuality | null): CohortRow {
  const lists = data.lists.filter((l) => listIds.includes(l.id));
  const contacts = lists.reduce((a, l) => a + l.contacts, 0);
  const blocked = lists.reduce((a, l) => a + l.unsubscribed, 0);
  const total = blankAgg();
  for (const lid of listIds) {
    const a = aggs.get(lid);
    if (!a) continue;
    for (const c of a.campaigns) total.campaigns.add(c);
    total.solo += a.solo;
    total.sent += a.sent;
    total.delivered += a.delivered;
    total.hard += a.hard;
    total.uns += a.uns;
    total.cmp += a.cmp;
    if (a.lastSent > total.lastSent) total.lastSent = a.lastSent;
  }
  const enough = total.sent >= t.minSample;
  const partial = {
    key: `${kind}:${id}`,
    kind,
    id,
    name,
    folder,
    listCount: lists.length,
    contacts,
    shareOfBase: share(contacts, data.contacts.total),
    blocked,
    blockedShare: contacts + blocked > 0 ? share(blocked, Math.max(contacts, blocked)) : null,
    campaigns: total.campaigns.size,
    soloCampaigns: total.solo,
    sent: total.sent,
    delivered: total.delivered,
    hardBounces: total.hard,
    unsubscribes: total.uns,
    complaints: total.cmp,
    lastSent: total.lastSent,
    hardBounceRate: enough ? share(total.hard, total.sent) : null,
    unsubscribeRate: enough ? share(total.uns, total.delivered) : null,
    complaintRate: enough ? share(total.cmp, total.delivered) : null,
    quality,
  };
  return { ...partial, ...verdictOf(partial, t) };
}
export async function buildCohorts(group: "list" | "folder", role: string): Promise<CohortsReport> {
  const r = await loadBrevo();
  const blank: CohortsReport = {
    configured: r.configured,
    generatedAt: new Date().toISOString(),
    brevoSyncedAt: r.data?.syncedAt ?? null,
    group,
    rows: [],
    health: { contactsTotal: 0, sampleSize: 0, sampleBlocked: 0, fields: { country: null, industry: null, company: null }, missingCountry: 0, missingIndustry: 0, missingCompany: 0, missingAny: 0, duplicates: 0, blockedTotal: 0, blockedByReason: [], lists: 0, eligibleApprox: 0, measuredCohorts: 0 },
    thresholds: { hardBounceWarn: 0, hardBounceCritical: 0, complaintWarn: 0, complaintCritical: 0, unsubWarn: 0, unsubCritical: 0, missingFieldWarnPct: 0, minSample: 0, blockedWatchShare: BLOCKED_WATCH_SHARE, blockedCleanShare: BLOCKED_CLEAN_SHARE },
    canMeasure: canRevealEmails(role),
    needsEventFeed: [],
  };
  if (!r.configured) return blank;
  if (!r.data) return { ...blank, error: scrub(r.error ?? "Brevo could not be read") };
  const data = r.data;
  const cfg = await readReadiness();
  const t = cfg.thresholds;

  const aggs = new Map<number, Agg>();
  for (const c of data.campaigns) {
    if (c.status !== "sent") continue;
    const solo = c.listIds.length === 1 && !c.segmentIds.length;
    for (const id of c.listIds) {
      const a = aggs.get(id) ?? blankAgg();
      a.campaigns.add(c.id);
      if (c.date > a.lastSent) a.lastSent = c.date;
      if (solo) {
        a.solo++;
        a.sent += c.sent;
        a.delivered += c.delivered;
        a.hard += c.hardBounces;
        a.uns += c.unsubscribes;
        a.cmp += c.complaints;
      }
      aggs.set(id, a);
    }
  }
  const q = state().quality;
  const fresh = (key: string) => {
    const x = q.get(key);
    return x && Date.now() - Date.parse(x.measuredAt) < QUALITY_TTL ? x : null;
  };
  const folderName = new Map(data.folders.map((f) => [f.id, f.name]));
  let rows: CohortRow[];
  if (group === "list") rows = data.lists.map((l) => cohortRow("list", l.id, l.name, l.folder, [l.id], data, aggs, t, fresh(`list:${l.id}`)));
  else {
    const byFolder = new Map<number, number[]>();
    for (const l of data.lists) byFolder.set(l.folderId, [...(byFolder.get(l.folderId) ?? []), l.id]);
    rows = [...byFolder].map(([fid, ids]) => cohortRow("folder", fid, folderName.get(fid) ?? "(no folder)", `${ids.length} list${ids.length === 1 ? "" : "s"}`, ids, data, aggs, t, fresh(`folder:${fid}`)));
  }
  // the biggest cohorts first, the worst verdicts before the best among them
  const order: Record<CohortVerdict, number> = { clean: 0, watch: 1, nodata: 2, unmailed: 3, healthy: 4, empty: 5 };
  rows.sort((a, b) => order[a.verdict] - order[b.verdict] || b.contacts - a.contacts);

  const h = dbHealth(data);
  return {
    ...blank,
    configured: true,
    rows,
    health: { ...h, eligibleApprox: Math.max(0, data.contacts.total - data.blockedTotal), measuredCohorts: rows.filter((x) => x.quality).length },
    thresholds: { hardBounceWarn: t.hardBounceWarn, hardBounceCritical: t.hardBounceCritical, complaintWarn: t.complaintWarn, complaintCritical: t.complaintCritical, unsubWarn: t.unsubWarn, unsubCritical: t.unsubCritical, missingFieldWarnPct: t.missingFieldWarnPct, minSample: t.minSample, blockedWatchShare: BLOCKED_WATCH_SHARE, blockedCleanShare: BLOCKED_CLEAN_SHARE },
    needsEventFeed: [
      "Engaged in the last 30 or 90 days, opens only, new and cold contacts: they need each contact's clicks, opens and replies, which Brevo's contact list does not carry and no event feed is connected yet",
      "How many of a cohort's contacts were mailed at least once, and how many emails each contact got in 30 days (the frequency cap per contact)",
      "Replies, meetings and RFQs by cohort (Lead Desk outcomes are not connected)",
      "Hard-bounced share of the whole cohort: it is only measured on the newest contacts, by Measure",
    ],
  };
}

/** Measures one cohort's data quality on its newest 1,000 contacts. One Brevo call, kept for 30 minutes. */
export async function measureCohort(kind: "list" | "folder", id: number): Promise<CohortQuality | "not-configured" | "unknown-cohort"> {
  const ctx = await open();
  if (!ctx.configured) return "not-configured";
  if ("error" in ctx) throw new Error(ctx.error);
  const { data, L } = ctx;
  const ids = kind === "list" ? data.lists.filter((l) => l.id === id).map((l) => l.id) : data.lists.filter((l) => l.folderId === id).map((l) => l.id).slice(0, 100);
  if (!ids.length) return "unknown-cohort";
  let page;
  try {
    page = await rawPage({ sort: "desc", limit: "1000", offset: "0", listIds: ids.map(String) });
  } catch (e) {
    throw new Error(scrub(e instanceof Error ? e.message : "Brevo request failed"));
  }
  const rows = page.contacts.map((c) => toRow(c, L));
  const F = L.attrs.fields;
  const n = rows.length;
  const m = (k: MissingField) => (F[k] && n ? (rows.filter((r) => r.missing.includes(k)).length / n) * 100 : null);
  const seen = new Set<string>();
  let dup = 0;
  for (const r of rows) {
    const k = normEmail(r.email);
    if (seen.has(k)) dup++;
    seen.add(k);
  }
  const created = rows.map((r) => r.createdAt).filter(Boolean).sort();
  const q: CohortQuality = {
    measuredAt: new Date().toISOString(),
    sample: n,
    of: page.count,
    fields: F,
    blockedShare: n ? (rows.filter((r) => r.blocked).length / n) * 100 : null,
    missingCountry: m("country"),
    missingIndustry: m("industry"),
    missingCompany: m("company"),
    missingAny: n && (F.country || F.industry || F.company) ? (rows.filter((r) => r.missing.length).length / n) * 100 : null,
    hardBouncedShare: n ? (rows.filter((r) => r.blockReason && hardReason(r.blockReason)).length / n) * 100 : null,
    duplicates: dup,
    createdFrom: created[0] ?? "",
    createdTo: created[created.length - 1] ?? "",
    modifiedLast: rows.map((r) => r.modifiedAt).filter(Boolean).sort().pop() ?? "",
  };
  const s = state();
  s.quality.set(`${kind}:${id}`, q);
  while (s.quality.size > 400) s.quality.delete(s.quality.keys().next().value as string);
  return q;
}
