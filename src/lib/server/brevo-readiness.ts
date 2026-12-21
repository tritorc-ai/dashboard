import { brevoRead, loadBrevo, type BrevoCampaign, type BrevoLive, type BrevoResult } from "./brevo-api";
import { checkDomainDns } from "./brevo-dns";
import { addGateDecision, readReadiness, type Actor, type ReadinessStore } from "./brevo-readiness-store";
import { mongoConfigured } from "./mongo";
import {
  MANUAL_CHECKS,
  RULE_VERSION,
  STAGES,
  type Blocker,
  type BrevoDnsRecord,
  type CheckKind,
  type CheckSource,
  type CheckStatus,
  type DbHealth,
  type DnsReport,
  type DomainCard,
  type GateDecision,
  type GateItem,
  type GateReport,
  type GateSummary,
  type RampStage,
  type RateSet,
  type ReadinessCheck,
  type ReadinessReport,
  type SourceStatus,
  type StageId,
  type StageSummary,
  type Thresholds,
  type Verdict,
  type WarmupReport,
  type WarmupRow,
  type WebhookAudit,
  type WebhookInfo,
  type WorstCampaign,
} from "../brevo-readiness-types";

/**
 * The Brevo readiness checks. Every check is evaluated from live Brevo data (the copy brevo-api.ts keeps), independent DNS
 * lookups (brevo-dns.ts), Brevo's webhook list and the manual confirmations a person recorded. Nothing here writes to
 * Brevo or to DNS, and nothing returns or logs the Brevo key.
 *
 * Rules (from the developer brief): UNKNOWN counts as not passed for mandatory checks; a stale source turns its checks
 * UNKNOWN; there is no blended score (per-stage "n of m passed" plus a separate list of blockers); "delivered" means a
 * server accepted the mail, never inbox placement; provider facts, local calculations and manual approvals are labelled.
 */

// ---------- small helpers ----------

const domainOf = (email: string) => (email.split("@")[1] ?? "").trim().toLowerCase();
const pct = (a: number, b: number): number | null => (b > 0 ? (a / b) * 100 : null);
const fmtPct = (v: number | null, dp = 2) => (v == null ? "n/a" : `${v.toFixed(dp)}%`);
const num = (n: number) => Math.round(n).toLocaleString("en-IN");
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const list = (items: string[], max = 3) => (items.length <= max ? items.join(", ") : `${items.slice(0, max).join(", ")} and ${items.length - max} more`);
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
function todayIn(tz: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
function ago(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 1) return "less than a minute";
  if (m < 90) return `${m} min`;
  const h = ms / 3_600_000;
  return h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
}

/** Removes the Brevo key, and anything shaped like one, from a text that may be shown or returned. */
const KEY_LIKE = /x(?:keysib|smtpsib)-[A-Za-z0-9_-]{6,}/gi;
export function scrub(text: string): string {
  let out = text;
  const key = process.env.BREVO_API_KEY?.trim();
  if (key) out = out.split(key).join("[key]");
  return out.replace(KEY_LIKE, "[key]");
}
/** A webhook address without userinfo, query string or fragment: those can hold tokens. */
function cleanUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = "";
    u.password = "";
    u.search = "";
    u.hash = "";
    return u.toString();
  } catch {
    return raw.replace(/^(\w+:\/\/)[^/@]*@/, "$1").replace(/[?#].*$/, "").slice(0, 200);
  }
}

// ---------- Brevo reads beyond the main copy: domain detail, webhooks, dedicated IPs ----------

const HOUR = 60 * 60 * 1000;
interface DomainDetail {
  at: number;
  records: BrevoDnsRecord[];
  selectors: { selector: string; expected?: string }[];
  error?: string;
}
interface Cached<T> {
  at: number;
  value: T;
}
interface ReadyCache {
  detail: Map<string, DomainDetail>;
  webhooks?: Cached<WebhookAudit>;
  ips?: Cached<number | null>;
}
const g = globalThis as unknown as { __tritorcBrevoReady?: ReadyCache };
const cache = (): ReadyCache => (g.__tritorcBrevoReady ??= { detail: new Map() });

const RECORD_NAMES: Record<string, string> = {
  dkim1Record: "DKIM key 1",
  dkim2Record: "DKIM key 2",
  dkim_record: "DKIM key",
  brevo_code: "Brevo verification code",
  dmarc_record: "DMARC (Brevo's suggestion)",
};
type RawRecord = { type?: string; value?: string; host_name?: string; status?: boolean } | null;

async function domainDetail(domain: string, force: boolean): Promise<DomainDetail> {
  const c = cache().detail;
  const hit = c.get(domain);
  if (!force && hit && Date.now() - hit.at < (hit.error ? 5 * 60_000 : HOUR)) return hit;
  let d: DomainDetail;
  try {
    const j = await brevoRead<{ dns_records?: Record<string, RawRecord> }>(`senders/domains/${encodeURIComponent(domain)}`);
    const records: BrevoDnsRecord[] = [];
    const selectors: DomainDetail["selectors"] = [];
    for (const [name, r] of Object.entries(j.dns_records ?? {})) {
      if (!r || typeof r !== "object") continue;
      const host = String(r.host_name ?? "");
      records.push({ name: RECORD_NAMES[name] ?? name, type: String(r.type ?? ""), host, expected: String(r.value ?? ""), brevoSeesIt: typeof r.status === "boolean" ? r.status : null });
      const sel = /^([^.]+)\._domainkey/i.exec(host);
      if (sel) selectors.push({ selector: sel[1].toLowerCase(), expected: r.type?.toUpperCase() === "CNAME" ? String(r.value ?? "").toLowerCase() : undefined });
    }
    d = { at: Date.now(), records, selectors };
  } catch (e) {
    d = { at: Date.now(), records: [], selectors: [], error: scrub(e instanceof Error ? e.message : "Brevo request failed") };
  }
  c.set(domain, d);
  return d;
}

interface RawWebhook {
  id?: number;
  url?: string;
  description?: string;
  type?: string;
  events?: string[];
  batched?: boolean;
  modifiedAt?: string;
}
async function webhookAudit(force: boolean): Promise<WebhookAudit> {
  const c = cache();
  if (!force && c.webhooks && Date.now() - c.webhooks.at < 15 * 60_000) return c.webhooks.value;
  const one = async (type: string): Promise<WebhookInfo[]> => {
    try {
      const j = await brevoRead<{ webhooks?: RawWebhook[] }>("webhooks", { type });
      return (j.webhooks ?? []).map((w) => ({ id: w.id ?? 0, url: cleanUrl(w.url ?? ""), description: w.description ?? "", type: w.type ?? type, events: w.events ?? [], batched: !!w.batched, modifiedAt: (w.modifiedAt ?? "").slice(0, 10) }));
    } catch (e) {
      // Brevo answers 400 "Webhook record does not exist" when none is set up: that is an empty list, not a failure
      if (e instanceof Error && /does not exist/i.test(e.message)) return [];
      throw e;
    }
  };
  let value: WebhookAudit;
  try {
    const [marketing, transactional] = await Promise.all([one("marketing"), one("transactional")]);
    value = { state: "ok", marketing, transactional, checkedAt: new Date().toISOString() };
  } catch (e) {
    value = { state: "error", error: scrub(e instanceof Error ? e.message : "Brevo request failed"), marketing: [], transactional: [], checkedAt: new Date().toISOString() };
  }
  c.webhooks = { at: Date.now(), value };
  return value;
}

async function dedicatedIps(force: boolean): Promise<number | null> {
  const c = cache();
  if (!force && c.ips && Date.now() - c.ips.at < HOUR) return c.ips.value;
  let value: number | null;
  try {
    value = ((await brevoRead<{ ips?: unknown[] }>("senders/ips")).ips ?? []).length;
  } catch {
    value = null;
  }
  c.ips = { at: Date.now(), value };
  return value;
}

// ---------- context ----------

interface Ctx {
  now: Date;
  today: string;
  data: BrevoLive;
  cfg: ReadinessStore;
  t: Thresholds;
  stale: boolean;
  ageMs: number;
  dns: Map<string, DnsReport>;
  details: Map<string, DomainDetail>;
  webhooks: WebhookAudit | null;
  /** the warning Brevo gave for a section that could not be loaded, if any */
  sectionError: (name: string) => string | null;
  memo: Map<string, DomainEval>;
}

interface DomainEval {
  checks: ReadinessCheck[];
  warmup: WarmupReport | null;
  domain30: RateSet;
  worst: WorstCampaign[];
}

// ---------- rates ----------

function rates(cs: BrevoCampaign[]): RateSet {
  const s = (f: (c: BrevoCampaign) => number) => cs.reduce((t, c) => t + f(c), 0);
  const sent = s((c) => c.sent);
  const delivered = s((c) => c.delivered);
  const hard = s((c) => c.hardBounces);
  const soft = s((c) => c.softBounces);
  const cmp = s((c) => c.complaints);
  const uns = s((c) => c.unsubscribes);
  const clicks = s((c) => c.clicks);
  return {
    campaigns: cs.length,
    sent,
    delivered,
    hardBounces: hard,
    softBounces: soft,
    complaints: cmp,
    unsubscribes: uns,
    uniqueClicks: clicks,
    deliveryRate: pct(delivered, sent),
    hardBounceRate: pct(hard, sent),
    softBounceRate: pct(soft, sent),
    complaintRate: pct(cmp, delivered),
    unsubscribeRate: pct(uns, delivered),
    uniqueClickRate: pct(clicks, delivered),
  };
}
const level = (v: number | null, warn: number, crit: number): CheckStatus => (v == null ? "UNKNOWN" : v >= crit ? "FAIL" : v >= warn ? "WARN" : "PASS");

// ---------- warm-up ----------

function rampCap(ramp: RampStage[], day: number): number {
  for (const s of ramp) if (day >= s.from && day <= s.to) return s.max;
  return ramp[ramp.length - 1].max;
}
const rampIndex = (ramp: RampStage[], day: number) => {
  const i = ramp.findIndex((s) => day >= s.from && day <= s.to);
  return i < 0 ? ramp.length - 1 : i;
};

function warmupOf(ctx: Ctx, domain: string, authIssues: string[]): WarmupReport | null {
  const { data, t, cfg, today } = ctx;
  const cs = data.campaigns.filter((c) => c.status === "sent" && c.date && domainOf(c.senderEmail) === domain);
  if (!cs.length) return null;
  const by = new Map<string, { sent: number; hard: number; cmp: number; del: number }>();
  for (const c of cs) {
    const o = by.get(c.date) ?? { sent: 0, hard: 0, cmp: 0, del: 0 };
    o.sent += c.sent;
    o.hard += c.hardBounces;
    o.cmp += c.complaints;
    o.del += c.delivered;
    by.set(c.date, o);
  }
  const first = [...by.keys()].sort()[0];
  const ramp = cfg.ramp;
  const rows: WarmupRow[] = [];
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const o = by.get(d);
    const day = diffDays(first, d) + 1;
    rows.push({ date: d, day, sent: o?.sent ?? 0, plan: rampCap(ramp, day), hardBounces: o?.hard ?? 0, complaints: o?.cmp ?? 0, delivered: o?.del ?? 0, ...(d === today ? { partial: true } : {}) });
  }
  const done = rows.filter((r) => !r.partial); // complete days only, today is still going
  const active = rows.filter((r) => r.sent > 0);
  const last = active[active.length - 1] ?? null;
  const day = diffDays(first, today) + 1;
  const l7 = done.slice(-7);
  const prior = done.slice(-35, -7);
  const avg7 = l7.length ? l7.reduce((a, r) => a + r.sent, 0) / l7.length : 0;
  const baseline = prior.length ? prior.reduce((a, r) => a + r.sent, 0) / prior.length : null;
  const l14 = done.slice(-14);
  const sent14 = l14.reduce((a, r) => a + r.sent, 0);
  const del14 = l14.reduce((a, r) => a + r.delivered, 0);
  // a rate over a handful of emails means nothing: below the minimum sample there is no rate, only a reason
  const enough = sent14 >= t.minSample && sent14 > 0;
  const hb14 = enough ? pct(l14.reduce((a, r) => a + r.hardBounces, 0), sent14) : null;
  const cmp14 = enough && del14 ? pct(l14.reduce((a, r) => a + r.complaints, 0), del14) : null;
  const spikes = rows.slice(-30).filter((r) => r.sent > r.plan * (1 + t.spikePct / 100)).map((r) => ({ date: r.date, sent: r.sent, plan: r.plan }));
  const stage = rampIndex(ramp, day);
  const reasons: string[] = [];
  if (!sent14) reasons.push("no sends in the last 14 days to judge");
  else if (!enough) reasons.push(`only ${num(sent14)} emails in the last 14 days, fewer than the ${num(t.minSample)} needed to judge bounces`);
  if (authIssues.length) reasons.push(`authentication is not fully passing (${list(authIssues)})`);
  if (hb14 != null && hb14 >= t.hardBounceWarn) reasons.push(`hard bounces ${fmtPct(hb14)} (keep under ${t.hardBounceWarn}%)`);
  if (cmp14 != null && cmp14 >= t.complaintWarn) reasons.push(`complaints ${fmtPct(cmp14, 3)} (keep under ${t.complaintWarn}%)`);
  if (spikes.length) reasons.push(`${plural(spikes.length, "day")} above plan in the last 30 days`);
  const nx = ramp[stage + 1];
  const approval = manualState(ctx, `wu.appr:${domain}:${stage + 1}`);
  return {
    domain,
    firstSend: first,
    day,
    stage: stage + 1,
    stageCount: ramp.length,
    cap: rampCap(ramp, day),
    rows: rows.slice(-60),
    lastDay: last ? { date: last.date, sent: last.sent, plan: last.plan } : null,
    avg7,
    baseline,
    changePct: baseline ? ((avg7 - baseline) / baseline) * 100 : null,
    sent14,
    hardBounce14: hb14,
    complaint14: cmp14,
    spikes,
    healthy: !reasons.length,
    healthReasons: reasons,
    authOk: !authIssues.length,
    next: nx ? { max: nx.max, fromDay: nx.from, daysToGo: Math.max(0, nx.from - day) } : null,
    approvedBy: approval.status === "PASS" ? approval.rec?.by : undefined,
    approvedAt: approval.status === "PASS" ? approval.rec?.at : undefined,
  };
}

// ---------- the checks ----------

type Extra = { required?: boolean; kind?: CheckKind; at?: string | null; manualId?: string; confirmedBy?: string; confirmedAt?: string; note?: string };

function manualState(ctx: Ctx, id: string): { status: CheckStatus; evidence: string; rec?: { by: string; at: string; note?: string } } {
  const base = id.replace(/:.*$/, "");
  const def = MANUAL_CHECKS[base];
  const rec = ctx.cfg.manual[id];
  if (!rec) return { status: def?.required === false ? "NA" : "UNKNOWN", evidence: def?.required === false ? def.remediation : "Not confirmed yet" };
  const days = (ctx.now.getTime() - Date.parse(rec.at)) / 864e5;
  if (def && days > def.validDays) return { status: def.required ? "UNKNOWN" : "NA", evidence: `Confirmed by ${rec.by} on ${dmy(rec.at)}, more than ${def.validDays} days ago: confirm again`, rec };
  return { status: "PASS", evidence: `Confirmed by ${rec.by} on ${dmy(rec.at)}${rec.note ? `. Note: ${rec.note}` : ""}`, rec };
}

/** Builds checks and applies the staleness rule: a stale Brevo copy turns Brevo-sourced checks UNKNOWN. */
function builder(ctx: Ctx) {
  const out: ReadinessCheck[] = [];
  const brevoSyncedAt = ctx.data.syncedAt;
  const add = (stage: StageId, id: string, label: string, status: CheckStatus, evidence: string, source: CheckSource, owner: string, remediation: string, x: Extra = {}) => {
    const kind: CheckKind = x.kind ?? (source === "Manual" ? "manual" : "provider");
    let at: string | null = x.at !== undefined ? x.at : source === "Brevo API" || source === "Brevo webhooks" ? brevoSyncedAt : null;
    if (ctx.stale && (source === "Brevo API" || source === "Brevo webhooks") && status !== "NA") {
      evidence = `Brevo data was last synced ${ago(ctx.ageMs)} ago, older than ${ctx.t.brevoMaxAgeHours} h, so this is not trusted. Last reading: ${evidence}`;
      status = "UNKNOWN";
      at = brevoSyncedAt;
    }
    const c: ReadinessCheck = { id, stage, label, status, evidence, source, kind, owner, remediation, required: x.required ?? true, checkedAt: at };
    if (x.manualId) c.manualId = x.manualId;
    if (x.confirmedBy) c.confirmedBy = x.confirmedBy;
    if (x.confirmedAt) c.confirmedAt = x.confirmedAt;
    out.push(c);
    return c;
  };
  const unknownFor = (section: string, stage: StageId, id: string, label: string, owner: string, fix: string, x: Extra = {}) =>
    add(stage, id, label, "UNKNOWN", `Could not read ${section.toLowerCase()} from Brevo: ${ctx.sectionError(section)}`, "Brevo API", owner, fix, x);
  const manual = (stage: StageId, id: string, label: string, owner: string, fix: string, x: Extra = {}) => {
    const m = manualState(ctx, id);
    const base = id.replace(/:.*$/, "");
    return add(stage, id, label, m.status, m.evidence, "Manual", owner, fix, {
      required: MANUAL_CHECKS[base]?.required ?? true,
      at: m.rec?.at ?? null,
      manualId: id,
      confirmedBy: m.rec?.by,
      confirmedAt: m.rec?.at,
      ...x,
    });
  };
  return { out, add, unknownFor, manual };
}

/** SPF, DKIM, DMARC and alignment checks of one domain: used for the check list and for the domain cards. */
function dnsChecks(ctx: Ctx, domain: string): ReadinessCheck[] {
  const { add, out } = builder(ctx);
  const dns = ctx.dns.get(domain);
  const at = dns?.checkedAt ?? null;
  const dnsAdd = (id: string, label: string, status: CheckStatus, evidence: string, fix: string) => add("dom", id, label, status, evidence, "DNS", "IT", fix, { at });
  if (!dns) {
    for (const [id, label] of [["dom.spf", "One SPF record"], ["dom.spfl", "SPF uses 10 DNS lookups or fewer"], ["dom.dkim", "DKIM key published"], ["dom.dmarc", "DMARC record with a reporting address"]] as const)
      dnsAdd(id, label, "UNKNOWN", "DNS has not been checked yet", "Open Authentication and press Refresh");
  } else {
    const sp = dns.spf;
    // SPF record
    {
      let status: CheckStatus;
      let ev: string;
      if (sp.state === "error") {
        status = "UNKNOWN";
        ev = `The DNS lookup for ${sp.host} failed (${sp.error})`;
      } else if (sp.state === "missing") {
        status = "FAIL";
        ev = `No SPF record at ${sp.host}`;
      } else if (sp.state === "multiple") {
        status = "FAIL";
        ev = `${sp.problems[0]}\n${sp.records.join("\n")}`;
      } else {
        const severe = sp.problems.some((p) => /\+all|permerror|nested more than/i.test(p));
        status = severe ? "FAIL" : sp.problems.length ? "WARN" : "PASS";
        ev = `${sp.records[0]}${sp.problems.length ? `\nProblems: ${sp.problems.join("; ")}` : ""}`;
      }
      dnsAdd("dom.spf", "One SPF record", status, ev, sp.state === "multiple" ? "Merge them into one SPF record" : "Publish one SPF record with the includes your senders need; never +all");
    }
    // SPF lookups
    {
      let status: CheckStatus;
      let ev: string;
      if (sp.state === "ok" && sp.lookups != null) {
        status = sp.lookups > 10 ? "FAIL" : sp.lookups >= 8 ? "WARN" : "PASS";
        ev = `${sp.lookups} DNS lookup${sp.lookups === 1 ? "" : "s"}, nested includes counted (limit 10)`;
      } else if (sp.state === "ok") {
        status = "UNKNOWN";
        ev = `The lookups could not be counted: ${sp.error ?? "an include could not be resolved"}`;
      } else if (sp.state === "error") {
        status = "UNKNOWN";
        ev = "The SPF lookup failed, so nothing could be counted";
      } else {
        status = "NA";
        ev = "There is no single SPF record to count (see the SPF check)";
      }
      dnsAdd("dom.spfl", "SPF uses 10 DNS lookups or fewer", status, ev, "Remove includes for services that no longer send");
    }
    // DKIM
    {
      const dk = dns.dkim;
      const brevoSel = dk.selectors.filter((s) => s.fromBrevo);
      const found = dk.selectors.filter((s) => s.found);
      const line = (s: (typeof dk.selectors)[number]) =>
        s.found
          ? `${s.selector}: ${s.kind === "CNAME" ? `CNAME to ${s.target}${s.matchesBrevo === undefined ? "" : s.matchesBrevo ? " (matches Brevo's value)" : " (differs from Brevo's value)"}` : "TXT record"}${s.keyBits ? `, ${s.keyBits}-bit key` : ""}`
          : `${s.selector}: ${s.lookupFailed ? `lookup failed (${s.error})` : s.error ?? "no record"}${s.fromBrevo ? "" : " (common name, not from Brevo)"}`;
      let status: CheckStatus;
      let head: string;
      if (dk.state === "error") {
        status = "UNKNOWN";
        head = "A DNS lookup failed, so a missing key is not proven";
      } else if (!found.length) {
        status = "FAIL";
        head = `No key at the selectors checked (${dk.selectors.map((s) => s.selector).join(", ")})`;
      } else if (brevoSel.length) {
        const bf = brevoSel.filter((s) => s.found);
        if (!bf.length) {
          status = "WARN";
          head = "A key exists, but not at the selectors Brevo asks for, so Brevo's signature may not verify";
        } else if (bf.length < brevoSel.length) {
          status = "WARN";
          head = `${bf.length} of Brevo's ${brevoSel.length} selectors found`;
        } else {
          status = "PASS";
          head = `Found at ${list(bf.map((s) => s.selector))}`;
        }
        if (status === "PASS" && bf.some((s) => s.keyBits != null && s.keyBits < 2048)) {
          status = "WARN";
          head += "; a key shorter than 2048 bits (Google recommends 2048)";
        }
      } else {
        // Brevo's domain page could not be read, so only guessed names were tried: a key at brevo1 or brevo2 is Brevo's, a key at
        // a generic name such as "mail" could belong to any sender
        const specific = found.filter((s) => /^brevo\d*$/.test(s.selector));
        if (specific.length) {
          status = "PASS";
          head = `Found at ${list(specific.map((s) => s.selector))} (Brevo's own selector names; its domain page could not be read, so these common names were tried)`;
        } else {
          status = "WARN";
          head = `A key exists at ${list(found.map((s) => s.selector))}, a generic name that cannot be tied to Brevo, and Brevo's domain page could not be read to confirm the selectors`;
        }
      }
      dnsAdd("dom.dkim", "DKIM key published", status, `${head}\n${dk.selectors.map(line).join("\n")}`, "Copy the DKIM records from the domain page in Brevo and publish them");
    }
    // DMARC
    {
      const dm = dns.dmarc;
      let status: CheckStatus;
      let ev: string;
      if (dm.state === "error") {
        status = "UNKNOWN";
        ev = `The DNS lookup for ${dm.host} failed (${dm.error})`;
      } else if (dm.state === "missing") {
        status = "FAIL";
        ev = `No DMARC record at ${dm.host}`;
      } else if (dm.state === "multiple") {
        status = "FAIL";
        ev = dm.problems[0];
      } else {
        status = dm.problems.length ? "FAIL" : !dm.rua.length ? "WARN" : "PASS";
        ev = `p=${dm.policy ?? "?"}${dm.pct != null ? ` · pct=${dm.pct}` : ""} · ${dm.rua.length ? `reports go to ${list(dm.rua)}` : "no rua reporting address"} · DKIM alignment ${dm.adkim === "s" ? "strict" : "relaxed"}, SPF ${dm.aspf === "s" ? "strict" : "relaxed"}${dm.inheritedFrom ? ` · inherited from ${dm.inheritedFrom}` : ""}${dm.policy === "none" ? " · monitoring only, no mail is rejected yet" : ""}\n${dm.record}${dm.problems.length ? `\nProblems: ${dm.problems.join("; ")}` : ""}`;
      }
      dnsAdd("dom.dmarc", "DMARC record with a reporting address", status, ev, dm.state === "ok" && !dm.rua.length ? "Add a monitored rua address" : "Publish v=DMARC1; p=none with a rua address, then tighten after reading the reports");
    }
  }
  const al = MANUAL_CHECKS["dom.align"];
  const m = manualState(ctx, `dom.align:${domain}`);
  add("dom", `dom.align:${domain}`, al.label, m.status, m.status === "UNKNOWN" && !m.rec ? "Needs a test email header. A DNS record existing does not prove alignment, so this stays unknown until someone confirms it." : m.evidence, "Manual", al.owner, al.remediation, {
    required: true,
    at: m.rec?.at ?? null,
    manualId: `dom.align:${domain}`,
    confirmedBy: m.rec?.by,
    confirmedAt: m.rec?.at,
  });
  return out;
}

/** Everything about one domain except the launch-gate summary (which itself builds on these checks). */
function evaluateDomain(ctx: Ctx, domain: string): DomainEval {
  const hit = ctx.memo.get(domain);
  if (hit) return hit;
  const { data, t, today } = ctx;
  const { out, add, unknownFor, manual } = builder(ctx);
  const warn = (s: string) => ctx.sectionError(s);

  // -- campaigns of this domain
  const mine = data.campaigns.filter((c) => c.status === "sent" && domainOf(c.senderEmail) === domain);
  const since30 = addDays(today, -30);
  const r30 = mine.filter((c) => c.date >= since30);
  const domain30 = rates(r30);
  const worstAll = r30
    .map((c) => ({ c, hb: pct(c.hardBounces, c.sent), cm: pct(c.complaints, c.delivered), un: pct(c.unsubscribes, c.delivered) }))
    .map((x) => ({
      id: x.c.id,
      name: x.c.name,
      date: x.c.date,
      sent: x.c.sent,
      hardBounceRate: x.hb,
      complaintRate: x.cm,
      unsubscribeRate: x.un,
      flagged: x.c.sent >= t.minSample && ((x.hb ?? 0) >= t.hardBounceCritical || (x.cm ?? 0) >= t.complaintWarn || (x.un ?? 0) >= t.unsubCritical),
    }))
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || (b.hardBounceRate ?? 0) - (a.hardBounceRate ?? 0));
  const worst = worstAll.slice(0, 5);

  // -- DOMAIN
  const bd = data.domains.find((d) => d.domain === domain);
  const detail = ctx.details.get(domain);
  const brevoSees = detail && !detail.error && detail.records.length ? ` Brevo's own DNS view: ${detail.records.map((r) => `${r.name} ${r.brevoSeesIt == null ? "unknown" : r.brevoSeesIt ? "seen" : "not seen"}`).join(", ")}.` : "";
  if (warn("Domains")) {
    unknownFor("Domains", "dom", "dom.ver", "Domain verified in Brevo", "IT", "Publish the verification record Brevo shows for the domain");
    unknownFor("Domains", "dom", "dom.auth", "Domain authenticated in Brevo", "IT", "Publish the DKIM and DMARC records Brevo supplies");
  } else {
    add("dom", "dom.ver", "Domain verified in Brevo", !bd ? "UNKNOWN" : bd.verified ? "PASS" : "FAIL", !bd ? `${domain} is not in the Brevo account's domain list` : `${domain}: ${bd.verified ? "verified" : "not verified"}`, "Brevo API", "IT", "Publish the verification record Brevo shows for the domain");
    add(
      "dom",
      "dom.auth",
      "Domain authenticated in Brevo",
      !bd ? "UNKNOWN" : bd.authenticated ? "PASS" : "FAIL",
      !bd ? "The domain is not in the Brevo account's domain list" : bd.authenticated ? `Brevo says authenticated. That is Brevo's own workflow, not a SPF or DMARC audit; the DNS checks below are independent.${brevoSees}` : `Not authenticated.${brevoSees}`,
      "Brevo API",
      "IT",
      "Publish the DKIM and DMARC records Brevo supplies",
    );
  }
  out.push(...dnsChecks(ctx, domain));

  // -- SENDER
  const onDomain = data.senders.filter((s) => domainOf(s.email) === domain);
  if (warn("Senders")) {
    unknownFor("Senders", "snd", "snd.act", `Active sender on ${domain}`, "Marketing Ops", "Add and verify a sender on this domain");
  } else {
    const act = onDomain.filter((s) => s.active);
    add("snd", "snd.act", `Active sender on ${domain}`, act.length ? "PASS" : "FAIL", act.length ? `${plural(act.length, "active sender")}: ${list(act.map((s) => s.email))}` : onDomain.length ? `${plural(onDomain.length, "sender")} on this domain, none active` : "No sender on this domain", "Brevo API", "Marketing Ops", "Add and verify a sender on the marketing domain");
    const ina = onDomain.filter((s) => !s.active);
    add("snd", "snd.ina", "No inactive senders on this domain", ina.length ? "WARN" : "PASS", ina.length ? `${list(ina.map((s) => s.email), 4)} ${ina.length === 1 ? "is" : "are"} inactive` : "All senders on this domain are active", "Brevo API", "Marketing Ops", "Activate or remove it; never schedule with an inactive sender", { required: false });
  }
  if (warn("Campaigns")) {
    unknownFor("Campaigns", "snd", "snd.replyto", "Campaigns set a reply-to address", "Marketing Ops", "Set a monitored reply-to address on every campaign", { required: false });
  } else {
    const recent = mine.filter((c) => c.date >= addDays(today, -90));
    const without = recent.filter((c) => !c.replyTo);
    add("snd", "snd.replyto", "Campaigns set a reply-to address", !recent.length ? "NA" : without.length ? "WARN" : "PASS", !recent.length ? `No campaign sent from ${domain} in the last 90 days` : without.length ? `${plural(without.length, "campaign")} of ${num(recent.length)} sent in 90 days had no reply-to: ${list(without.map((c) => c.name))}` : `All ${plural(recent.length, "campaign")} sent in the last 90 days set one`, "Brevo API", "Marketing Ops", "Set a monitored reply-to address on every campaign", { required: false });
  }
  manual("snd", "snd.reply", MANUAL_CHECKS["snd.reply"].label, MANUAL_CHECKS["snd.reply"].owner, MANUAL_CHECKS["snd.reply"].remediation);
  manual("snd", "snd.purpose", MANUAL_CHECKS["snd.purpose"].label, MANUAL_CHECKS["snd.purpose"].owner, MANUAL_CHECKS["snd.purpose"].remediation);

  // -- DATABASE
  const blockedFail = warn("Blocked contacts");
  if (blockedFail) unknownFor("Blocked contacts", "db", "db.supp", "Bounced, unsubscribed and spam-flagged contacts are on Brevo's blocked list", "Marketing Ops", "Check the Brevo API key permissions", {});
  else {
    const acct30 = rates(data.campaigns.filter((c) => c.status === "sent" && c.date >= since30));
    const events = acct30.hardBounces + acct30.unsubscribes + acct30.complaints;
    const db = dbHealth(data);
    const reasons = db.blockedByReason.map((r) => `${num(r.count)} ${r.reason}`).join(", ");
    const empty = db.blockedTotal === 0 && events > 0;
    add(
      "db",
      "db.supp",
      "Bounced, unsubscribed and spam-flagged contacts are on Brevo's blocked list",
      empty ? "WARN" : "PASS",
      empty ? `Campaigns of the last 30 days reported ${num(events)} hard bounces, unsubscribes and complaints, yet Brevo's blocked list is empty` : `${db.blockedTotal >= 2000 ? "At least " : ""}${num(db.blockedTotal)} contacts on Brevo's blocked list (${reasons || "no reason given"}). Brevo skips them when it sends.`,
      "Brevo API",
      "Marketing Ops",
      "Suppress hard bounces and unsubscribes in Brevo, and check where the events go",
    );
  }
  if (ctx.webhooks) {
    const w = ctx.webhooks;
    if (w.state === "error") add("db", "db.sync", "Bounces, unsubscribes and complaints are pushed through a webhook", "UNKNOWN", `Brevo's webhook list could not be read: ${w.error}`, "Brevo webhooks", "IT", "Allow the API key to read webhooks", { required: false, at: w.checkedAt });
    else {
      const need = ["hardBounce", "spam", "unsubscribed"];
      const covered = new Set(w.marketing.flatMap((x) => x.events));
      const missing = need.filter((e) => !covered.has(e));
      const status: CheckStatus = !w.marketing.length ? "WARN" : missing.length ? "WARN" : "PASS";
      const ev = !w.marketing.length
        ? `No marketing webhook is set up${w.transactional.length ? ` (${plural(w.transactional.length, "transactional webhook")} exists)` : ""}. Brevo still blocks bounced, unsubscribed and spam-flagged contacts on its own list; nothing is pushed to other TRITORC systems.`
        : `${plural(w.marketing.length, "marketing webhook")} to ${list(w.marketing.map((x) => hostOf(x.url)))}${missing.length ? `; not subscribed to: ${missing.join(", ")}` : "; hard bounce, spam and unsubscribe events are subscribed"}. Brevo cannot say whether the receiver answers.`;
      add("db", "db.sync", "Bounces, unsubscribes and complaints are pushed through a webhook", status, ev, "Brevo webhooks", "IT", "Create a marketing webhook for hardBounce, spam and unsubscribed events, and check the receiver replies with 2xx", { required: false, at: w.checkedAt });
    }
  } else add("db", "db.sync", "Bounces, unsubscribes and complaints are pushed through a webhook", "UNKNOWN", "Brevo's webhook list was not read", "Brevo webhooks", "IT", "Allow the API key to read webhooks", { required: false, at: null });
  if (warn("Contacts")) unknownFor("Contacts", "db", "db.miss", "Country, industry and company recorded", "Marketing Ops", "Check the Brevo API key permissions");
  else {
    const db = dbHealth(data);
    const live = db.sampleSize - db.sampleBlocked;
    const checked = (["country", "industry", "company"] as const).filter((k) => db.fields[k]);
    const skipped = (["country", "industry", "company"] as const).filter((k) => !db.fields[k]);
    const sampleOnly = db.sampleSize < db.contactsTotal;
    const share = live && checked.length ? (db.missingAny / live) * 100 : null;
    const miss = { country: db.missingCountry, industry: db.missingIndustry, company: db.missingCompany };
    let status: CheckStatus;
    let evidence: string;
    if (!checked.length) {
      status = "UNKNOWN";
      evidence = warn("Contact attributes")
        ? `Could not read the account's contact attributes from Brevo (${warn("Contact attributes")}), so the fields cannot be located`
        : "The account has no contact attribute for country, industry or company under a name this dashboard recognises (COUNTRY, SELECT_YOUR_INDUSTRY, COMPANY_NAME and common alternatives). Set BREVO_ATTR_COUNTRY, BREVO_ATTR_INDUSTRY and BREVO_ATTR_COMPANY if they are named differently.";
    } else if (share == null) {
      status = "UNKNOWN";
      evidence = "No contacts were read";
    } else {
      const raw: CheckStatus = share <= t.missingFieldWarnPct ? "PASS" : share <= t.missingFieldWarnPct * 2 ? "WARN" : "FAIL";
      // a sample cannot prove the whole database fails: the worst it can say is a warning
      status = sampleOnly && raw === "FAIL" ? "WARN" : raw;
      evidence = `Sample of ${num(db.sampleSize)} of ${num(db.contactsTotal)} contacts (Brevo's newest): ${num(db.missingAny)} of ${num(live)} (${fmtPct(share, 1)}) miss a field (${checked.map((k) => `${num(miss[k])} ${k} (${db.fields[k]})`).join(", ")})${skipped.length ? `. Not checked, no such attribute in the account: ${skipped.join(", ")}` : ""}${sampleOnly ? ". This is a sample, so it can warn but not fail the whole database" : ""}`;
    }
    add("db", "db.miss", "Country, industry and company recorded", status, evidence, "Brevo API", "Marketing Ops", "Fill the attributes, or keep these contacts out of campaigns", { kind: "calculation" });
    add("db", "db.dup", "No duplicate addresses", db.duplicates ? "WARN" : "PASS", db.duplicates ? `${plural(db.duplicates, "duplicate address", "duplicate addresses")} in the newest ${num(db.sampleSize)} contacts (compared in lower case, flagged, not deleted)` : `None among the newest ${num(db.sampleSize)} contacts (Brevo keeps one record per address)`, "Brevo API", "Marketing Ops", "Merge the duplicates in Brevo", { required: false, kind: "calculation" });
  }
  add("db", "db.cold", "Cold contacts under 40%", "UNKNOWN", "Needs each contact's last click or reply. Brevo's contact list does not include it; it needs per-contact events from webhooks.", "Brevo webhooks", "Marketing Ops", "Receive Brevo's marketing events to build engagement history", { required: false, at: null });
  manual("db", "db.legal", MANUAL_CHECKS["db.legal"].label, MANUAL_CHECKS["db.legal"].owner, MANUAL_CHECKS["db.legal"].remediation);

  // -- WARM-UP
  const authIssues = out.filter((k) => k.stage === "dom" && k.required && k.status !== "PASS" && k.status !== "NA").map((k) => k.label);
  const wu = warmupOf(ctx, domain, authIssues);
  const campaignsFail = warn("Campaigns");
  if (campaignsFail) {
    unknownFor("Campaigns", "wu", "wu.history", "Warm-up history", "Marketing Ops", "Check the Brevo API key permissions");
  } else if (!wu) {
    add("wu", "wu.none", "Warm-up history", "UNKNOWN", `No campaign has been sent from ${domain} yet, so there is no history. Start with the most engaged contacts.`, "Brevo API", "Marketing Ops", "Start small with the healthiest cohort", { kind: "calculation" });
  } else {
    const l = wu.lastDay;
    const r = l ? l.sent / l.plan : 0;
    const lastAge = l ? diffDays(l.date, ctx.today) : null;
    // the plan is about recent sending: a last sending day over 30 days ago says nothing about it
    const dormant = lastAge == null || lastAge > 30;
    add("wu", "wu.plan", "Last sending day stayed within the ramp plan", !l ? "UNKNOWN" : dormant ? "NA" : r <= 1 ? "PASS" : r <= 1.2 ? "WARN" : "FAIL", l ? (dormant ? `The last sending day was ${dmy(l.date)}, ${plural(lastAge ?? 0, "day")} ago: no recent sends to compare with the plan` : `${dmy(l.date)} (${l.date === ctx.today ? "today, so far" : `${plural(lastAge ?? 0, "day")} ago`}): ${num(l.sent)} sent, plan ${num(l.plan)} (stage ${wu.stage} of ${wu.stageCount}, day ${num(wu.day)})`) : "No sends", "Brevo API", "Marketing Ops", "Split large sends across days", { kind: "calculation" });
    add("wu", "wu.spike", "No volume spike in the last 30 days", wu.spikes.length ? "WARN" : "PASS", wu.spikes.length ? wu.spikes.map((z) => `${dmy(z.date)}: ${num(z.sent)} sent vs plan ${num(z.plan)}`).join("\n") : `Every day stayed within ${t.spikePct}% above the plan`, "Brevo API", "Marketing Ops", "Keep daily volume steady; avoid one-day blasts", { required: false, kind: "calculation" });
    const hb = wu.hardBounce14;
    const cm = wu.complaint14;
    const wuHealth: [CheckStatus, string] = !wu.sent14
      ? ["NA", "No emails were sent in the last 14 days, so there is nothing to judge"]
      : hb == null
        ? ["UNKNOWN", `Only ${num(wu.sent14)} emails in the last 14 days, fewer than the ${num(t.minSample)} needed to judge a rate`]
        : [hb >= t.hardBounceCritical || (cm ?? 0) >= t.complaintCritical ? "FAIL" : hb >= t.hardBounceWarn || (cm ?? 0) >= t.complaintWarn ? "WARN" : "PASS", `Hard bounces ${fmtPct(hb)} · complaints ${fmtPct(cm, 3)} on ${num(wu.sent14)} emails sent (TRITORC internal formula)`];
    add("wu", "wu.health", "Bounces and complaints healthy (last 14 days)", wuHealth[0], wuHealth[1], "Brevo API", "Marketing Ops", "Hold volume and clean the lists that bounce", { kind: "calculation" });
    manual("wu", `wu.appr:${domain}:${wu.stage}`, `Warm-up stage ${wu.stage} of ${wu.stageCount} approved for ${domain}`, MANUAL_CHECKS["wu.appr"].owner, MANUAL_CHECKS["wu.appr"].remediation);
  }

  // -- CAMPAIGN
  manual("cmp", "cmp.unsub", MANUAL_CHECKS["cmp.unsub"].label, MANUAL_CHECKS["cmp.unsub"].owner, MANUAL_CHECKS["cmp.unsub"].remediation);
  if (campaignsFail) unknownFor("Campaigns", "cmp", "cmp.cap", "Frequency cap respected", "Marketing Ops", "Check the Brevo API key permissions", { required: false });
  else {
    const counts = new Map<number, number>();
    for (const c of data.campaigns) if (c.status === "sent" && c.date >= since30) for (const id of c.listIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    const over = [...counts].filter(([, n]) => n >= t.freqCap).sort((a, b) => b[1] - a[1]);
    const nameOf = (id: number) => data.lists.find((x) => x.id === id)?.name ?? `list ${id}`;
    add("cmp", "cmp.cap", `Frequency cap respected (${t.freqCap} marketing emails per list in 30 days)`, over.length ? "WARN" : "PASS", over.length ? `${list(over.map(([id, n]) => `${nameOf(id)} (${n} campaigns)`))} reached the cap in 30 days. List-level upper bound: contacts on several lists may be mailed more often.` : `No list received ${t.freqCap} or more campaigns in 30 days. List-level only: per-contact counts need Brevo events.`, "Brevo API", "Marketing Ops", "Leave capped lists out of the next sends", { required: false, kind: "calculation" });
  }
  // -- DELIVERY
  const noSends = r30.length === 0;
  const tiny = domain30.sent < t.minSample;
  const dlv = (id: string, label: string, status: () => CheckStatus, evidence: () => string, fix: string) => {
    if (campaignsFail) return unknownFor("Campaigns", "dlv", id, label, "Marketing Ops", fix);
    if (noSends) return add("dlv", id, label, "NA", `No campaign was sent from ${domain} in the last 30 days, so there is nothing to measure`, "Brevo API", "Marketing Ops", fix, { kind: "calculation" });
    if (tiny) return add("dlv", id, label, "UNKNOWN", `Only ${num(domain30.sent)} emails sent in 30 days, fewer than the ${num(t.minSample)} needed to judge a rate. ${evidence()}`, "Brevo API", "Marketing Ops", fix, { kind: "calculation" });
    return add("dlv", id, label, status(), evidence(), "Brevo API", "Marketing Ops", fix, { kind: "calculation" });
  };
  dlv("dlv.hb", `Hard bounces under ${t.hardBounceWarn}% (pause at ${t.hardBounceCritical}%)`, () => level(domain30.hardBounceRate, t.hardBounceWarn, t.hardBounceCritical), () => `${fmtPct(domain30.hardBounceRate)} · ${num(domain30.hardBounces)} of ${num(domain30.sent)} sent in 30 days (hard bounces ÷ sent)`, "Suppress hard bounces and pause the lists they came from");
  dlv("dlv.cmp", `Spam complaints under ${t.complaintWarn}% (critical at ${t.complaintCritical}%)`, () => level(domain30.complaintRate, t.complaintWarn, t.complaintCritical), () => `${fmtPct(domain30.complaintRate, 3)} · ${num(domain30.complaints)} complaints on ${num(domain30.delivered)} delivered in 30 days. TRITORC internal formula (complaints ÷ delivered), not Google's spam rate.`, "Pause the segment; check relevance and cadence");
  dlv("dlv.uns", `Unsubscribes under ${t.unsubWarn}% (risk at ${t.unsubCritical}%)`, () => level(domain30.unsubscribeRate, t.unsubWarn, t.unsubCritical), () => `${fmtPct(domain30.unsubscribeRate)} · ${num(domain30.unsubscribes)} unsubscribes on ${num(domain30.delivered)} delivered in 30 days`, "Review audience fit and frequency");
  {
    const bad = worstAll.filter((w) => w.flagged);
    const id = "dlv.seg";
    const label = "No single campaign over a pause threshold";
    const fix = "A healthy total can hide one bad list: clean or pause those lists";
    if (campaignsFail) unknownFor("Campaigns", "dlv", id, label, "Marketing Ops", fix, { required: false });
    else if (noSends) add("dlv", id, label, "NA", `No campaign was sent from ${domain} in the last 30 days, so there is nothing to measure`, "Brevo API", "Marketing Ops", fix, { required: false, kind: "calculation" });
    else add("dlv", id, label, bad.length ? "WARN" : "PASS", bad.length ? `${list(bad.map((w) => `${w.name}: hard bounces ${fmtPct(w.hardBounceRate)}, complaints ${fmtPct(w.complaintRate, 3)}, unsubscribes ${fmtPct(w.unsubscribeRate)}`), 3)}` : `None of ${num(r30.length)} campaigns (those under ${num(t.minSample)} sent are not judged one by one)`, "Brevo API", "Marketing Ops", fix, { required: false, kind: "calculation" });
  }

  // -- REPUTATION
  add("rep", "rep.gpt", "Gmail domain reputation", "UNKNOWN", "No Postmaster data. Google Postmaster Tools is not connected to this dashboard, or the volume is too low for it to report.", "Google Postmaster", "Marketing Ops + IT", "Connect the Google Postmaster Tools API; hold volume increases while reputation is below High", { required: false, at: null });
  add("rep", "rep.spam", "Gmail spam rate under 0.10%", "UNKNOWN", "No Postmaster data (Google's own formula, which is not the same as Brevo complaints).", "Google Postmaster", "Marketing Ops", "Connect the Google Postmaster Tools API", { required: false, at: null });
  manual("rep", `rep.bl:${domain}`, `${MANUAL_CHECKS["rep.bl"].label} (${domain})`, MANUAL_CHECKS["rep.bl"].owner, MANUAL_CHECKS["rep.bl"].remediation);
  manual("rep", "rep.seed", MANUAL_CHECKS["rep.seed"].label, MANUAL_CHECKS["rep.seed"].owner, MANUAL_CHECKS["rep.seed"].remediation);

  const order = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));
  out.sort((a, b) => order[a.stage] - order[b.stage]);
  const res: DomainEval = { checks: out, warmup: wu, domain30, worst };
  ctx.memo.set(domain, res);
  return res;
}

/** "Scheduled campaigns pass the launch gate": summarises the gate of every campaign Brevo has scheduled. */
function gateCheck(ctx: Ctx): ReadinessCheck {
  const { add, unknownFor, out } = builder(ctx);
  const label = "Scheduled campaigns pass the launch gate";
  const fix = "Open Launch gate to see what blocks each one";
  if (ctx.sectionError("Campaigns")) unknownFor("Campaigns", "cmp", "cmp.gate", label, "Marketing Manager", fix, { required: false });
  else {
    const gs = ctx.data.campaigns.filter((c) => ["queued", "in_process", "scheduled"].includes(c.status)).map((c) => ({ c, g: gateOf(ctx, c) }));
    const failing = gs.filter((x) => x.g.items.some((i) => i.required && i.status === "FAIL"));
    const waiting = gs.filter((x) => x.g.verdict === "BLOCKED" && !failing.includes(x));
    const warns = gs.filter((x) => x.g.verdict === "WARN");
    const status: CheckStatus = !gs.length ? "NA" : failing.length ? "FAIL" : waiting.length ? "UNKNOWN" : warns.length ? "WARN" : "PASS";
    const parts = [
      failing.length ? `${num(failing.length)} fail a mandatory check: ${list(failing.map((x) => x.c.name))}` : "",
      waiting.length ? `${num(waiting.length)} wait for a check to be verified or confirmed: ${list(waiting.map((x) => x.c.name))}` : "",
      warns.length ? `${num(warns.length)} have warnings` : "",
    ].filter(Boolean);
    add("cmp", "cmp.gate", label, status, !gs.length ? "No campaign is scheduled in Brevo" : parts.length ? `Of ${num(gs.length)} scheduled campaigns: ${parts.join("; ")}` : `All ${num(gs.length)} scheduled campaigns pass`, "Brevo API", "Marketing Manager", fix, { required: false, kind: "calculation" });
  }
  return out[0];
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 60);
  }
}

// ---------- database health ----------

function reasonLabel(msg: string): string {
  const m = msg.toLowerCase();
  if (/hard|bounce/.test(m)) return "hard bounce";
  if (/unsub/.test(m)) return "unsubscribed";
  if (/spam|complain/.test(m)) return "spam complaint";
  if (/admin/.test(m)) return "blocked by an administrator";
  return "other reason";
}
export function dbHealth(data: BrevoLive): DbHealth {
  const s = data.contacts.recent;
  const seen = new Set<string>();
  let dup = 0;
  for (const c of s) {
    const e = c.email.trim().toLowerCase();
    if (!e) continue;
    if (seen.has(e)) dup++;
    seen.add(e);
  }
  const live = s.filter((c) => !c.blocked);
  const fields = data.contacts.fields ?? { country: null, industry: null, company: null };
  const by = new Map<string, number>();
  for (const b of data.blocked) by.set(reasonLabel(b.reason), (by.get(reasonLabel(b.reason)) ?? 0) + 1);
  return {
    contactsTotal: data.contacts.total,
    sampleSize: s.length,
    sampleBlocked: s.length - live.length,
    fields,
    missingCountry: fields.country ? live.filter((c) => !c.country).length : 0,
    missingIndustry: fields.industry ? live.filter((c) => !c.industry).length : 0,
    missingCompany: fields.company ? live.filter((c) => !c.company).length : 0,
    missingAny: live.filter((c) => (fields.country && !c.country) || (fields.industry && !c.industry) || (fields.company && !c.company)).length,
    duplicates: dup,
    blockedTotal: data.blockedTotal,
    blockedByReason: [...by].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    lists: data.lists.length,
  };
}

// ---------- the launch gate ----------

function gateOf(ctx: Ctx, c: BrevoCampaign): GateReport {
  const { data, t, cfg, today } = ctx;
  const domain = domainOf(c.senderEmail) || null;
  const ev = domain ? evaluateDomain(ctx, domain) : null;
  const items: GateItem[] = [];
  const item = (id: string, label: string, status: CheckStatus, evidence: string, remediation: string, x: Partial<GateItem> = {}) => items.push({ id, label, status, evidence, remediation, required: true, kind: "provider", ...x });
  const manualItem = (id: string, label: string, fix: string) => {
    const m = manualState(ctx, id);
    item(id, label, m.status, m.evidence, fix, { kind: "manual", manualId: id, confirmedBy: m.rec?.by, confirmedAt: m.rec?.at });
  };

  // 1. the mandatory readiness checks of the campaign's own sending domain
  if (!ev) item("gate.acct", "Account checks: domain, sender, database, warm-up, delivery, reputation", "UNKNOWN", "The campaign has no sender address Brevo shares, so its domain cannot be checked", "Open the campaign in Brevo and pick a sender");
  else {
    const bad = ev.checks.filter((k) => k.required && k.stage !== "cmp" && (k.status === "FAIL" || k.status === "UNKNOWN"));
    item(
      "gate.acct",
      `Account checks for ${domain}: domain, sender, database, warm-up, delivery, reputation`,
      bad.some((k) => k.status === "FAIL") ? "FAIL" : bad.length ? "UNKNOWN" : "PASS",
      bad.length ? bad.map((k) => `${k.label}: ${k.status === "FAIL" ? "fails" : "not verified"}`).join("\n") : "No mandatory check fails or is unverified",
      "Clear them on the Readiness tab",
      { kind: "calculation" },
    );
  }
  // 2. sender
  const snd = data.senders.find((s) => s.email.toLowerCase() === c.senderEmail);
  const bd = domain ? data.domains.find((d) => d.domain === domain) : null;
  item(
    "gate.sender",
    "Sender is active, on an authenticated domain",
    !c.senderEmail || !snd ? "UNKNOWN" : !snd.active || !bd || !bd.authenticated ? "FAIL" : "PASS",
    `${c.senderEmail || "no sender"}${snd ? (snd.active ? " · active" : " · inactive") : c.senderEmail ? " · not in Brevo's sender list" : ""}${bd ? (bd.authenticated ? " · domain authenticated in Brevo" : " · domain not authenticated in Brevo") : domain ? " · domain not in Brevo" : ""}`,
    "Use an active sender on an authenticated domain",
  );
  // 3. audience
  const lists = c.listIds.map((id) => ({ id, name: data.lists.find((l) => l.id === id)?.name ?? `List ${id}`, contacts: data.lists.find((l) => l.id === id)?.contacts ?? 0 }));
  const exclusions = c.exclusionListIds.map((id) => data.lists.find((l) => l.id === id)?.name ?? `List ${id}`);
  const upper = lists.length && !c.segmentIds.length ? lists.reduce((a, l) => a + l.contacts, 0) : null;
  item(
    "gate.audience",
    "Audience is chosen",
    lists.length || c.segmentIds.length ? "PASS" : "FAIL",
    lists.length || c.segmentIds.length
      ? `${lists.length ? `${list(lists.map((l) => `${l.name} (${num(l.contacts)})`), 4)}` : ""}${c.segmentIds.length ? `${lists.length ? " · " : ""}${plural(c.segmentIds.length, "segment")}` : ""}${exclusions.length ? ` · excluding ${list(exclusions)}` : " · no exclusion list"}`
      : "No list or segment is chosen",
    "Pick the lists or segments in Brevo",
  );
  // 4. volume against the warm-up cap
  const cap = ev?.warmup?.cap ?? (cfg.ramp[0]?.max ?? null);
  const status: CheckStatus = upper == null || cap == null ? "UNKNOWN" : upper <= cap ? "PASS" : upper <= cap * 1.2 ? "WARN" : "FAIL";
  item(
    "gate.volume",
    "Volume fits today's warm-up cap",
    status,
    upper == null ? (c.segmentIds.length ? "The audience is a segment, whose size Brevo's list does not give here" : "No audience size") : `${num(upper)} contacts on the lists at most (suppressed and duplicate addresses are left out by Brevo) vs a cap of ${num(cap ?? 0)} a day${ev?.warmup ? ` at stage ${ev.warmup.stage}` : " (no sending history on this domain, so stage 1)"}${cap && upper > cap ? ` · split it over ${Math.ceil(upper / cap)} days, most engaged first` : ""}`,
    "Send in batches over several days",
    { kind: "calculation" },
  );
  // 5. frequency, list level
  const since = addDays(today, -30);
  const freq = lists.map((l) => ({ l, n: data.campaigns.filter((x) => x.status === "sent" && x.date >= since && x.id !== c.id && x.listIds.includes(l.id)).length })).filter((x) => x.n + 1 > t.freqCap);
  item("gate.freq", `Frequency: no list over ${t.freqCap} campaigns in 30 days`, freq.length ? "WARN" : "PASS", freq.length ? `${list(freq.map((x) => `${x.l.name} would get campaign ${x.n + 1}`))}. List-level estimate.` : "Within the cap. List-level estimate; per-contact counts need Brevo events.", "Leave the capped lists out", { kind: "calculation", required: false });
  // 6-8. manual confirmations
  manualItem("cmp.unsub", MANUAL_CHECKS["cmp.unsub"].label, MANUAL_CHECKS["cmp.unsub"].remediation);
  manualItem(`gate.${c.id}.qa`, "Content checked: links, mobile layout, plain-text version, name fallbacks", "Tick when the test email has been checked");
  manualItem(`gate.${c.id}.ok`, "Marketing Manager approved purpose, audience, frequency and claims", "Ask the Marketing Manager to approve");

  const blocked = items.some((i) => i.required && (i.status === "FAIL" || i.status === "UNKNOWN"));
  const verdict = blocked ? "BLOCKED" : items.some((i) => i.status === "WARN") ? "WARN" : "READY";
  return {
    campaign: { id: c.id, name: c.name, subject: c.subject, status: c.status, date: c.date, sender: c.sender, senderEmail: c.senderEmail, lists, exclusionLists: exclusions, segments: c.segmentIds.length },
    domain,
    verdict,
    items,
    audienceUpperBound: upper,
    cap: cap ?? null,
    decisions: cfg.gateLog.filter((d) => d.campaignId === c.id),
    ruleVersion: RULE_VERSION,
  };
}

const blockedBy = (g: GateReport) => g.items.filter((i) => i.required && (i.status === "FAIL" || i.status === "UNKNOWN")).map((i) => i.id);

// ---------- building the report ----------

export interface ReadinessOptions {
  domain?: string | null;
  /** "dns": ask DNS (and Brevo's domain pages) again; "all": also reload Brevo */
  refresh?: "dns" | "all" | null;
  role: string;
}

/** The Brevo copy, waiting for a fresh one only when the copy is old (over an hour) so the page is never slow for no reason. */
async function brevoCopy(force: boolean): Promise<BrevoResult> {
  let r = await loadBrevo(force);
  if (r.configured && r.data && r.stale && Date.now() - Date.parse(r.data.syncedAt) > HOUR) {
    const fresh = await loadBrevo(true);
    r = fresh.data ? fresh : await loadBrevo();
  }
  return r;
}

async function prepare(opts: ReadinessOptions): Promise<{ ctx: Ctx; domain: string | null; domainNote: string; ips: number | null } | { stop: ReadinessReport }> {
  const force = opts.refresh === "all";
  const forceDns = opts.refresh === "dns" || opts.refresh === "all";
  const [cfg, brevo] = await Promise.all([readReadiness(), brevoCopy(force)]);
  const empty = (extra: Partial<ReadinessReport>): { stop: ReadinessReport } => ({ stop: emptyReport(cfg, opts, extra) });
  if (!brevo.configured) return empty({ configured: false });
  if (!brevo.data) return empty({ configured: true, error: scrub(brevo.error ?? "Brevo could not be read") });
  // error texts from Brevo are scrubbed once here, so no later use can leak a key
  const data: BrevoLive = { ...brevo.data, warnings: brevo.data.warnings.map(scrub) };
  const now = new Date();
  const warnings = data.warnings;
  const sectionError = (name: string) => {
    const w = warnings.find((x) => x.toLowerCase().startsWith(name.toLowerCase()));
    return w ? w.replace(/^[^:]*:\s*/, "") : null;
  };
  const ageMs = now.getTime() - Date.parse(data.syncedAt);

  // which domain
  const sentByDate = data.campaigns.filter((c) => c.status === "sent" && c.senderEmail).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const lastSent = sentByDate[0] ?? null;
  const brevoDomains = data.domains.map((d) => d.domain);
  const candidates = new Set([...brevoDomains, ...data.senders.map((s) => domainOf(s.email)), ...data.campaigns.map((c) => domainOf(c.senderEmail))].filter(Boolean));
  const asked = opts.domain?.trim().toLowerCase();
  let domain: string | null = null;
  let domainNote = "";
  if (asked && candidates.has(asked)) {
    domain = asked;
    domainNote = "Chosen by you.";
  } else if (lastSent && domainOf(lastSent.senderEmail)) {
    domain = domainOf(lastSent.senderEmail);
    domainNote = `The sender of the most recent sent campaign (${lastSent.name}, ${dmy(lastSent.date)}).`;
  } else if (data.domains.find((d) => d.verified)) {
    domain = data.domains.find((d) => d.verified)!.domain;
    domainNote = "The first verified domain in Brevo; no campaign has been sent yet.";
  } else if (candidates.size) {
    domain = [...candidates][0];
    domainNote = "The first domain found among the senders.";
  }

  // DNS and Brevo domain pages for every Brevo domain (at most 8) plus the chosen one
  const toCheck = [...new Set([...(domain ? [domain] : []), ...brevoDomains])].slice(0, 8);
  const details = new Map<string, DomainDetail>();
  const dns = new Map<string, DnsReport>();
  const perDomain = Promise.all(
    toCheck.map(async (d) => {
      const detail = await domainDetail(d, forceDns);
      details.set(d, detail);
      try {
        dns.set(d, await checkDomainDns(d, detail.selectors, forceDns));
      } catch {
        /* an unexpected failure leaves the domain's DNS checks UNKNOWN */
      }
    }),
  );
  const [webhooks, ips] = await Promise.all([webhookAudit(force || forceDns).catch(() => null), dedicatedIps(force || forceDns), perDomain]);

  const ctx: Ctx = {
    now,
    today: todayIn(data.account.timezone, now),
    data,
    cfg,
    t: cfg.thresholds,
    stale: ageMs > cfg.thresholds.brevoMaxAgeHours * HOUR,
    ageMs,
    dns,
    details,
    webhooks,
    sectionError,
    memo: new Map(),
  };
  return { ctx, domain, domainNote, ips };
}

const isAdminRole = (role: string) => role === "admin" || role === "local";
const settingsOf = (cfg: ReadinessStore): ReadinessReport["settings"] => ({ thresholds: cfg.thresholds, ramp: cfg.ramp, version: cfg.settingsVersion, updatedBy: cfg.settingsBy, updatedAt: cfg.settingsAt, history: cfg.settingsHistory.slice(0, 20), historyTotal: cfg.settingsHistory.length });

function emptyReport(cfg: ReadinessStore, opts: ReadinessOptions, extra: Partial<ReadinessReport>): ReadinessReport {
  const zero: RateSet = { campaigns: 0, sent: 0, delivered: 0, hardBounces: 0, softBounces: 0, complaints: 0, unsubscribes: 0, uniqueClicks: 0, deliveryRate: null, hardBounceRate: null, softBounceRate: null, complaintRate: null, unsubscribeRate: null, uniqueClickRate: null };
  return {
    configured: true,
    generatedAt: new Date().toISOString(),
    ruleVersion: RULE_VERSION,
    canEdit: opts.role !== "viewer",
    canAdmin: isAdminRole(opts.role),
    role: opts.role,
    brevoSyncedAt: null,
    brevoStale: false,
    brevoWarnings: [],
    account: "",
    domain: null,
    domainNote: "",
    domains: [],
    verdict: "NOT_READY",
    counts: { pass: 0, warn: 0, fail: 0, unknown: 0, na: 0, blockers: 0, blockersFail: 0, blockersUnknown: 0 },
    stages: [],
    blockers: [],
    checks: [],
    metrics: { domain30: zero, account30: zero, worst: [], database: { contactsTotal: 0, sampleSize: 0, sampleBlocked: 0, fields: { country: null, industry: null, company: null }, missingCountry: 0, missingIndustry: 0, missingCompany: 0, missingAny: 0, duplicates: 0, blockedTotal: 0, blockedByReason: [], lists: 0 }, lastSentCampaign: null },
    warmup: null,
    webhooks: null,
    dedicatedIps: null,
    sources: sourcesOf(null, null, cfg, null, extra.configured !== false, extra.error),
    settings: settingsOf(cfg),
    gates: [],
    gateLog: cfg.gateLog.slice(0, 50),
    gateLogTotal: cfg.gateLog.length,
    ...extra,
  };
}

function sourcesOf(data: BrevoLive | null, webhooks: WebhookAudit | null, cfg: ReadinessStore, dnsDomains: number | null, configured: boolean, error?: string): SourceStatus[] {
  const confirmed = Object.keys(cfg.manual).length;
  const store = mongoConfigured() ? "the shared MongoDB" : "data/brevo-readiness.json on this server";
  return [
    {
      id: "brevo",
      name: "Brevo API",
      state: !configured ? "not connected" : data ? (data.warnings.length ? "partial" : "connected") : "not connected",
      detail: !configured ? "BREVO_API_KEY is not set." : data ? `Synced ${new Date(data.syncedAt).toLocaleString("en-IN")}.${data.warnings.length ? ` ${data.warnings.length} section${data.warnings.length === 1 ? "" : "s"} could not be loaded: ${data.warnings.map((w) => w.split(":")[0]).join(", ")}.` : ""}` : `Brevo could not be read${error ? `: ${error}` : "."}`,
      needs: "BREVO_API_KEY in the server's environment: an API key (starts with xkeysib-) from Brevo > SMTP & API > API keys. Read-only calls: account, senders, domains, contacts, lists, campaigns, blocked contacts, templates, webhooks.",
    },
    {
      id: "dns",
      name: "DNS (SPF, DKIM, DMARC)",
      state: dnsDomains == null ? "connected" : dnsDomains ? "connected" : "partial",
      detail: dnsDomains == null ? "Looked up from this server with its own DNS resolver, read-only, kept for an hour." : `${dnsDomains} domain${dnsDomains === 1 ? "" : "s"} looked up, kept for an hour.`,
      needs: "Nothing to set up. The server must be able to make ordinary DNS queries. DNS records are never changed.",
    },
    {
      id: "webhooks",
      name: "Brevo webhooks",
      state: webhooks ? (webhooks.state === "ok" ? "connected" : "partial") : "not connected",
      detail: webhooks ? (webhooks.state === "ok" ? `${webhooks.marketing.length} marketing and ${webhooks.transactional.length} transactional webhook${webhooks.marketing.length + webhooks.transactional.length === 1 ? "" : "s"} configured in Brevo. This dashboard audits the list; it does not receive events.` : `The webhook list could not be read: ${webhooks.error}`) : "Not read yet.",
      needs: "An API key that may read webhooks. Per-contact engagement (cold contacts, frequency per contact) needs a receiver for Brevo's marketing events, which does not exist yet.",
    },
    {
      id: "postmaster",
      name: "Google Postmaster Tools",
      state: "not connected",
      detail: "Not connected: Gmail reputation and spam rate show UNKNOWN, never PASS.",
      needs: "The Postmaster Tools API: a Google Cloud project, OAuth consent, and each sending domain verified in Postmaster Tools. Gmail shows data only above a minimum daily volume.",
    },
    {
      id: "manual",
      name: "Manual confirmations",
      state: "connected",
      detail: `${confirmed} confirmation${confirmed === 1 ? "" : "s"} recorded, kept in ${store}. Each stores the role and the time, and lapses after its check's validity period.`,
      needs: "Administrators and editors confirm checks the software cannot see (DMARC alignment from a test header, reply-to monitored, legal review). Viewers can only read.",
    },
  ];
}

function summarise(checks: ReadinessCheck[]): { stages: StageSummary[]; blockers: Blocker[]; counts: ReadinessReport["counts"]; verdict: Verdict } {
  const stages: StageSummary[] = STAGES.map((s) => {
    const cs = checks.filter((c) => c.stage === s.id);
    const applicable = cs.filter((c) => c.status !== "NA");
    const f = applicable.filter((c) => c.status === "FAIL").length;
    const u = applicable.filter((c) => c.status === "UNKNOWN").length;
    const w = applicable.filter((c) => c.status === "WARN").length;
    return {
      id: s.id,
      label: s.label,
      passed: applicable.filter((c) => c.status === "PASS").length,
      total: applicable.length,
      fail: f,
      warn: w,
      unknown: u,
      blockers: applicable.filter((c) => c.required && (c.status === "FAIL" || c.status === "UNKNOWN")).length,
      status: !applicable.length ? "NA" : f ? "FAIL" : u ? "UNKNOWN" : w ? "WARN" : "PASS",
    };
  });
  const blockers: Blocker[] = checks
    .filter((c) => c.required && (c.status === "FAIL" || c.status === "UNKNOWN"))
    .map((c) => ({ id: c.id, stage: c.stage, label: c.label, status: c.status as "FAIL" | "UNKNOWN", evidence: c.evidence, owner: c.owner, remediation: c.remediation }));
  const n = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const counts = { pass: n("PASS"), warn: n("WARN"), fail: n("FAIL"), unknown: n("UNKNOWN"), na: n("NA"), blockers: blockers.length, blockersFail: blockers.filter((b) => b.status === "FAIL").length, blockersUnknown: blockers.filter((b) => b.status === "UNKNOWN").length };
  // with nothing to evaluate (no sending domain, every section failed) the answer is never "ready"
  const applicable = checks.some((c) => c.status !== "NA");
  const verdict: Verdict = blockers.length || !applicable ? "NOT_READY" : counts.warn ? "READY_WITH_WARNINGS" : "READY";
  return { stages, blockers, counts, verdict };
}

/** How often a refresh may run: one per type per minute, so the button cannot hammer Brevo or DNS. */
const COOLDOWN_MS = 60_000;
const gr = globalThis as unknown as { __tritorcBrevoRefreshAt?: { dns: number; all: number } };

export async function buildReadiness(opts: ReadinessOptions): Promise<ReadinessReport> {
  // only people who can edit may refresh; a refresh inside the cooldown gets the saved result and a note
  let refresh = opts.refresh ?? null;
  let note: string | undefined;
  if (refresh) {
    const at = (gr.__tritorcBrevoRefreshAt ??= { dns: 0, all: 0 });
    const last = Math.max(at[refresh], refresh === "dns" ? at.all : 0);
    if (opts.role === "viewer") {
      refresh = null;
      note = "Refreshing is for administrators and editors. This is the saved result.";
    } else if (Date.now() - last < COOLDOWN_MS) {
      refresh = null;
      note = `Refreshed ${Math.max(1, Math.round((Date.now() - last) / 1000))} seconds ago, so this is that result. Refreshing again is possible after a minute.`;
    } else at[refresh] = Date.now();
  }
  const p = await prepare({ ...opts, refresh });
  if ("stop" in p) return note ? { ...p.stop, note } : p.stop;
  const { ctx, domain, domainNote, ips } = p;
  const { data, cfg } = ctx;
  const ev = domain ? evaluateDomain(ctx, domain) : null;
  const order = Object.fromEntries(STAGES.map((s, i) => [s.id, i]));
  let checks: ReadinessCheck[];
  if (ev) checks = [...ev.checks, gateCheck(ctx)].sort((a, b) => order[a.stage] - order[b.stage]);
  else {
    // no sending domain to check: that is itself a mandatory unknown, never a green light
    const failed = ["Domains", "Senders", "Campaigns"].filter((n) => ctx.sectionError(n));
    const { add, out } = builder(ctx);
    add("dom", "dom.exists", "A sending domain exists in Brevo", "UNKNOWN", failed.length ? `No sending domain could be worked out because Brevo's ${failed.map((n) => n.toLowerCase()).join(", ")} could not be loaded: ${failed.map((n) => ctx.sectionError(n)).join("; ")}` : "Brevo lists no domain, no sender and no sent campaign yet, so there is nothing to check. Add and authenticate a sending domain in Brevo.", "Brevo API", "IT", "Add and authenticate a sending domain in Brevo, or fix the Brevo sections that could not be loaded");
    checks = out;
  }
  const sum = summarise(checks);

  const cards: DomainCard[] = [...ctx.dns.keys(), ...data.domains.map((d) => d.domain)]
    .filter((d, i, a) => a.indexOf(d) === i)
    .sort((a, b) => Number(b === domain) - Number(a === domain))
    .map((d) => {
      const bd = data.domains.find((x) => x.domain === d);
      const detail = ctx.details.get(d);
      return {
        domain: d,
        verified: !!bd?.verified,
        authenticated: !!bd?.authenticated,
        provider: bd?.provider ?? "",
        selected: d === domain,
        records: detail?.records ?? [],
        recordsError: detail?.error,
        dns: ctx.dns.get(d) ?? null,
        checks: dnsChecks(ctx, d),
      };
    });

  const upcoming = data.campaigns.filter((c) => ["draft", "queued", "in_process", "scheduled"].includes(c.status)).sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || b.id - a.id);
  const gates: GateSummary[] = upcoming.slice(0, 60).map((c) => {
    const g = gateOf(ctx, c);
    return { id: c.id, name: c.name, status: c.status, date: c.date, senderEmail: c.senderEmail, verdict: g.verdict, blockers: blockedBy(g).length };
  });
  const since30 = addDays(ctx.today, -30);
  const last = data.campaigns.filter((c) => c.status === "sent").sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];

  return {
    configured: true,
    generatedAt: ctx.now.toISOString(),
    ruleVersion: RULE_VERSION,
    canEdit: opts.role !== "viewer",
    canAdmin: isAdminRole(opts.role),
    role: opts.role,
    ...(note ? { note } : {}),
    brevoSyncedAt: data.syncedAt,
    brevoStale: ctx.stale,
    brevoWarnings: data.warnings,
    account: data.account.name,
    domain,
    domainNote,
    domains: cards,
    ...sum,
    checks,
    metrics: {
      domain30: ev?.domain30 ?? rates([]),
      account30: rates(data.campaigns.filter((c) => c.status === "sent" && c.date >= since30)),
      worst: ev?.worst ?? [],
      database: dbHealth(data),
      lastSentCampaign: last ? { id: last.id, name: last.name, date: last.date, senderEmail: last.senderEmail } : null,
    },
    warmup: ev?.warmup ?? null,
    webhooks: ctx.webhooks,
    dedicatedIps: ips,
    sources: sourcesOf(data, ctx.webhooks, cfg, ctx.dns.size, true),
    settings: settingsOf(cfg),
    gates,
    gateLog: cfg.gateLog.slice(0, 50),
    gateLogTotal: cfg.gateLog.length,
  };
}

/** The full launch-gate report for one draft or scheduled campaign. */
export async function buildGate(campaignId: number, opts: { role: string }): Promise<GateReport | null | "not-configured"> {
  const p = await prepare({ role: opts.role });
  if ("stop" in p) return p.stop.configured === false ? "not-configured" : null;
  const c = p.ctx.data.campaigns.find((x) => x.id === campaignId);
  if (!c || c.status === "sent") return null;
  return gateOf(p.ctx, c);
}

/** Records a go-ahead or an override. The gate is evaluated again here: a blocked campaign needs a written reason. */
export async function recordGate(campaignId: number, how: "approve" | "override", reason: string, who: Actor): Promise<GateDecision> {
  // overriding a blocked campaign is for administrators; the route checks too, this keeps the rule next to the logic
  if (how === "override" && !isAdminRole(who.role)) throw new Error("Only an administrator can override a blocked campaign.");
  const p = await prepare({ role: who.role });
  if ("stop" in p) throw new Error("Brevo is not connected");
  const c = p.ctx.data.campaigns.find((x) => x.id === campaignId);
  if (!c || c.status === "sent") throw new Error("That campaign is not a draft or scheduled campaign.");
  const g = gateOf(p.ctx, c);
  const text = reason.trim().slice(0, 500);
  if (how === "approve" && g.verdict === "BLOCKED") throw new Error("This campaign is blocked. Fix what blocks it, or record an override with a written reason.");
  if (how === "override" && text.length < 10) throw new Error("Write the reason for the override (at least a short sentence). It is kept in the log.");
  const d: GateDecision = { at: new Date().toISOString(), campaignId, name: c.name, verdict: g.verdict, how, reason: how === "override" ? text : text || "", by: who.by, role: who.role, ...(who.login ? { login: who.login } : {}), ...(who.name ? { actorName: who.name } : {}), rule: RULE_VERSION, blockedBy: blockedBy(g) };
  return addGateDecision(d);
}

/** The domains a manual alignment confirmation may name: those the report lists. */
export async function knownDomains(): Promise<Set<string>> {
  const r = await brevoCopy(false);
  const out = new Set<string>();
  if (r.data) {
    for (const d of r.data.domains) out.add(d.domain);
    for (const s of r.data.senders) out.add(domainOf(s.email));
    for (const c of r.data.campaigns) out.add(domainOf(c.senderEmail));
  }
  out.delete("");
  return out;
}


/** The signed-in role nginx puts in x-tritorc-role ("local" without it, i.e. local development). */
export const actorRole = (request: Request) => (request.headers.get("x-tritorc-role") ?? "").toLowerCase().replace(/[^a-z_-]/g, "").slice(0, 30) || "local";

/**
 * Who is acting: the role, plus the sign-in login (x-tritorc-user) and display name (x-tritorc-name) when nginx passes them.
 * Without those headers (local development) only the role is known.
 */
export function actorOf(request: Request): Actor {
  const role = actorRole(request);
  const login = (request.headers.get("x-tritorc-user") ?? "").trim().replace(/[^A-Za-z0-9._@+-]/g, "").slice(0, 80);
  const name = (request.headers.get("x-tritorc-name") ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 80);
  return { role, ...(login ? { login } : {}), ...(name ? { name } : {}), by: login ? `${login} (${role})` : role };
}

/** An error message that can be shown: never contains the Brevo key. */
export function safeMessage(e: unknown, fallback = "Something went wrong"): string {
  return scrub(e instanceof Error ? e.message : fallback);
}
