import { Resolver } from "node:dns/promises";
import { createPublicKey } from "node:crypto";
import type { DnsDkim, DnsDkimSelector, DnsDmarc, DnsReport, DnsSpf } from "../brevo-readiness-types";

/**
 * Independent SPF, DKIM and DMARC lookups for the Brevo readiness checks. Read-only: this only asks public DNS and never
 * changes a record. Brevo's own "authenticated" flag is a different thing and is shown separately.
 * Results are kept for an hour; the Refresh button on the Authentication tab asks again.
 */
const TTL_MS = 60 * 60 * 1000;
/** Brevo's common DKIM selectors, tried when Brevo's domain page does not name one or the page cannot be read */
export const COMMON_SELECTORS = ["brevo1", "brevo2", "mail"];
/** stop following includes beyond this many lookups: the answer is "over the limit" long before */
const SPF_STOP_AT = 25;

let resolver: Resolver | null = null;
const dns = () => (resolver ??= new Resolver({ timeout: 4000, tries: 2 }));

/** A lookup that failed for a reason other than "there is no such record" (timeout, SERVFAIL, refused...). */
class DnsFailure extends Error {
  constructor(code: string, host: string) {
    super(`${code} while looking up ${host}`);
  }
}
const NO_RECORD = new Set(["ENODATA", "ENOTFOUND", "NODATA", "NXDOMAIN"]);
const code = (e: unknown) => String((e as { code?: string })?.code ?? "ERROR");

/** The system resolver sometimes times out on the very first question; one more try settles it. */
async function ask<T>(host: string, run: () => Promise<T>, none: T): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (NO_RECORD.has(code(e))) return none;
      if (attempt >= 1 || code(e) !== "ETIMEOUT") throw new DnsFailure(code(e), host);
    }
  }
}
const txt = (host: string) => ask<string[]>(host, async () => (await dns().resolveTxt(host)).map((chunks) => chunks.join("")), []);
const cname = (host: string) => ask<string | null>(host, async () => (await dns().resolveCname(host))[0]?.replace(/\.$/, "").toLowerCase() ?? null, null);

/** The organisational domain, without a public-suffix list: last two labels, or three for names such as example.co.in */
export function orgDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "");
  const p = h.split(".");
  return p.slice(/\.(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/.test(h) ? -3 : -2).join(".");
}

// ---------- SPF ----------

const isSpf = (t: string) => /^v=spf1(\s|$)/i.test(t.trim());
const SPF_TERM = /^([+\-~?])?(all|include:[^\s]+|a(?::[^\s/]+)?(?:\/\d+)?(?:\/\/\d+)?|mx(?::[^\s/]+)?(?:\/\d+)?(?:\/\/\d+)?|ptr(?::[^\s]+)?|ip4:[^\s]+|ip6:[^\s]+|exists:[^\s]+)$/i;

interface SpfCtx {
  lookups: number;
  trail: string[];
  problems: string[];
}
async function spfCount(domain: string, record: string | null, depth: number, ctx: SpfCtx): Promise<void> {
  if (depth > 10) {
    ctx.problems.push("Includes are nested more than 10 levels deep");
    return;
  }
  let rec = record;
  if (rec == null) {
    const found = (await txt(domain)).filter(isSpf);
    if (!found.length) {
      ctx.problems.push(`${domain} has no SPF record, so the include of it is an error (permerror)`);
      return;
    }
    if (found.length > 1) ctx.problems.push(`${domain} has ${found.length} SPF records`);
    rec = found[0];
  }
  const terms = rec.trim().split(/\s+/).slice(1);
  let own = 0;
  for (const raw of terms) {
    if (ctx.lookups > SPF_STOP_AT) return;
    const term = raw.replace(/^[+\-~?]/, "");
    const inc = /^include:(.+)$/i.exec(term);
    const red = /^redirect=(.+)$/i.exec(term);
    if (inc || red) {
      const target = (inc ?? red)![1].toLowerCase();
      ctx.lookups++;
      own++;
      await spfCount(target, null, depth + 1, ctx);
    } else if (/^(a|mx|ptr|exists)(:|\/|$)/i.test(term)) {
      ctx.lookups++;
      own++;
    }
  }
  ctx.trail.push(`${domain}: ${own} lookup${own === 1 ? "" : "s"} of its own`);
}

async function checkSpf(domain: string): Promise<DnsSpf> {
  const out: DnsSpf = { host: domain, state: "missing", records: [], terms: [], all: null, lookups: null, lookupTrail: [], problems: [] };
  try {
    out.records = (await txt(domain)).filter(isSpf);
  } catch (e) {
    return { ...out, state: "error", error: (e as Error).message };
  }
  if (!out.records.length) return out;
  if (out.records.length > 1) return { ...out, state: "multiple", problems: [`${out.records.length} SPF records at ${domain}: receivers treat that as an error, only one is allowed`] };
  out.state = "ok";
  const rec = out.records[0];
  out.terms = rec.trim().split(/\s+/).slice(1);
  for (const t of out.terms) {
    const m = /^([+\-~?])?all$/i.exec(t);
    if (m) out.all = `${m[1] ?? "+"}all`;
    else if (!/^redirect=/i.test(t) && !/^exp=/i.test(t) && !SPF_TERM.test(t)) out.problems.push(`Unrecognised term "${t}"`);
  }
  if (out.all === "+all") out.problems.push("+all lets any server send as this domain");
  else if (out.all === "?all") out.problems.push("?all says nothing about unlisted servers");
  else if (!out.all && !out.terms.some((t) => /^redirect=/i.test(t))) out.problems.push("The record has no all term, so unlisted servers are not covered");
  const ctx: SpfCtx = { lookups: 0, trail: [], problems: [] };
  try {
    await spfCount(domain, rec, 0, ctx);
    out.lookups = ctx.lookups;
    out.lookupTrail = ctx.trail.reverse();
    out.problems.push(...ctx.problems);
  } catch (e) {
    out.lookups = null;
    out.error = (e as Error).message;
  }
  return out;
}

// ---------- DKIM ----------

function keyBitsOf(txtValue: string): number | null {
  const m = /(?:^|;)\s*p=([A-Za-z0-9+/=\s]+)/i.exec(txtValue);
  if (!m) return null;
  try {
    const der = Buffer.from(m[1].replace(/\s+/g, ""), "base64");
    return createPublicKey({ key: der, format: "der", type: "spki" }).asymmetricKeyDetails?.modulusLength ?? null;
  } catch {
    return null;
  }
}
const hasKey = (v: string) => /(?:^|;)\s*p=\s*[A-Za-z0-9+/]{16,}/i.test(v);

async function checkSelector(domain: string, selector: string, fromBrevo: boolean, expectedTarget?: string): Promise<DnsDkimSelector> {
  const host = `${selector}._domainkey.${domain}`;
  const out: DnsDkimSelector = { selector, host, fromBrevo, found: false, kind: null };
  if (expectedTarget) out.expectedTarget = expectedTarget;
  const isKeyRecord = (r: string) => /v=DKIM1|(?:^|;)\s*p=/i.test(r);
  try {
    const target = await cname(host);
    let records = (await txt(host)).filter(isKeyRecord);
    // some resolvers do not follow the CNAME on a TXT question: ask the target directly
    if (!records.length && target) records = (await txt(target)).filter(isKeyRecord);
    if (target) {
      out.kind = "CNAME";
      out.target = target;
      if (expectedTarget) out.matchesBrevo = target === expectedTarget.replace(/\.$/, "").toLowerCase();
    } else if (records.length) out.kind = "TXT";
    const key = records.find(hasKey);
    out.found = !!key;
    if (key) out.keyBits = keyBitsOf(key);
    else if (target) out.error = "The CNAME exists but its target publishes no key";
    else if (records.length) out.error = "The record has an empty key (revoked)";
  } catch (e) {
    out.error = (e as Error).message;
    out.lookupFailed = true;
  }
  return out;
}

async function checkDkim(domain: string, brevoSelectors: { selector: string; expected?: string }[]): Promise<DnsDkim> {
  const wanted = new Map<string, { fromBrevo: boolean; expected?: string }>();
  for (const s of brevoSelectors) wanted.set(s.selector.toLowerCase(), { fromBrevo: true, expected: s.expected });
  for (const s of COMMON_SELECTORS) if (!wanted.has(s)) wanted.set(s, { fromBrevo: false });
  const selectors = await Promise.all([...wanted].map(([s, w]) => checkSelector(domain, s, w.fromBrevo, w.expected)));
  if (selectors.some((s) => s.found)) return { state: "ok", selectors };
  // nothing found: only "missing" when every lookup answered; a failed lookup means the absence is not proven
  const failed = selectors.find((s) => s.lookupFailed);
  return failed ? { state: "error", error: failed.error, selectors } : { state: "missing", selectors };
}

// ---------- DMARC ----------

function parseDmarc(rec: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const part of rec.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) tags[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return tags;
}

async function checkDmarc(domain: string): Promise<DnsDmarc> {
  const host = `_dmarc.${domain}`;
  const blank: DnsDmarc = { host, state: "missing", record: null, inheritedFrom: null, policy: null, subdomainPolicy: null, pct: null, rua: [], adkim: "r", aspf: "r", problems: [] };
  const lookup = async (h: string) => (await txt(h)).filter((t) => /^v=DMARC1/i.test(t.trim()));
  let records: string[];
  let inheritedFrom: string | null = null;
  try {
    records = await lookup(host);
    const org = orgDomain(domain);
    if (!records.length && org !== domain) {
      records = await lookup(`_dmarc.${org}`);
      if (records.length) inheritedFrom = org;
    }
  } catch (e) {
    return { ...blank, state: "error", error: (e as Error).message };
  }
  if (!records.length) return blank;
  if (records.length > 1) return { ...blank, state: "multiple", record: records[0], inheritedFrom, problems: [`${records.length} DMARC records: receivers ignore them all, only one is allowed`] };
  const record = records[0];
  const t = parseDmarc(record);
  const problems: string[] = [];
  const policy = (t.p ?? "").toLowerCase() || null;
  if (!policy || !["none", "quarantine", "reject"].includes(policy)) problems.push(`The policy (p=) is ${policy ? `"${policy}"` : "missing"}; it must be none, quarantine or reject`);
  const pctN = t.pct != null ? Number(t.pct) : null;
  if (pctN != null && !(pctN >= 0 && pctN <= 100)) problems.push(`pct=${t.pct} is not between 0 and 100`);
  const rua = (t.rua ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (rua.some((u) => !/^mailto:/i.test(u))) problems.push("A rua address is not a mailto: address");
  const al = (v?: string): "r" | "s" => (v?.toLowerCase() === "s" ? "s" : "r");
  return {
    host,
    state: "ok",
    record,
    inheritedFrom,
    policy,
    subdomainPolicy: (t.sp ?? "").toLowerCase() || null,
    pct: pctN != null && Number.isFinite(pctN) ? pctN : null,
    rua: rua.map((u) => u.replace(/^mailto:/i, "")),
    adkim: al(t.adkim),
    aspf: al(t.aspf),
    problems,
  };
}

// ---------- entry points ----------

interface Entry {
  at: number;
  report: DnsReport;
  key: string;
}
const g = globalThis as unknown as { __tritorcBrevoDns?: { done: Map<string, Entry>; running: Map<string, Promise<DnsReport>> } };
const store = () => (g.__tritorcBrevoDns ??= { done: new Map(), running: new Map() });

/**
 * SPF, DKIM and DMARC for one domain. `selectors` are the DKIM selectors Brevo names for the domain; the common Brevo
 * ones are always tried as well. `force` skips the one-hour copy.
 */
export async function checkDomainDns(domain: string, selectors: { selector: string; expected?: string }[], force = false): Promise<DnsReport> {
  const d = domain.toLowerCase().replace(/\.$/, "");
  const s = store();
  const key = selectors.map((x) => x.selector).sort().join(",");
  const hit = s.done.get(d);
  if (!force && hit && hit.key === key && Date.now() - hit.at < TTL_MS) return hit.report;
  const running = s.running.get(d);
  if (running) return running;
  const p = (async () => {
    const [spf, dkim, dmarc] = await Promise.all([checkSpf(d), checkDkim(d, selectors), checkDmarc(d)]);
    const report: DnsReport = { domain: d, checkedAt: new Date().toISOString(), resolver: "system DNS resolver", spf, dkim, dmarc };
    s.done.set(d, { at: Date.now(), report, key });
    return report;
  })().finally(() => s.running.delete(d));
  s.running.set(d, p);
  return p;
}
