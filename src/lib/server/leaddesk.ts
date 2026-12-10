/**
 * Lead Desk (the Marketing CRM) read-only feed. The CRM runs its own small API next to it; every call needs the key in
 * the x-api-key header. Set LEADDESK_API_URL (…/api/terminal/marketing-crm) and LEADDESK_API_KEY in .env.local.
 * The key stays on the server: the browser only ever talks to /api/leaddesk, which strips e-mail and phone numbers.
 */

import type { Lead } from "../types";

export interface LdLead {
  no: string;
  date: string;
  company: string;
  name: string;
  country: string;
  source: string;
  medium: string;
  type: string;
  salesperson: string;
  disposition: string;
  product: string;
  quoteInr: number;
  revenue: number;
  followUp: string;
  ongoing: boolean;
  quoted: boolean;
}
export interface LdKpi {
  label: string;
  value: string;
  sub: string;
  good: boolean;
}
export interface LeadDesk {
  configured: boolean;
  generatedAt: string;
  kpis: LdKpi[];
  leads: LdLead[];
  /** the same leads in the shape the Funnels page uses (industry, product line, source, quotation, sale) */
  funnel: Lead[];
  total: number;
}

const TTL = 5 * 60 * 1000;
let cache: { at: number; value: LeadDesk } | null = null;
let running: Promise<LeadDesk> | null = null;

const str = (v: unknown) => (v == null ? "" : String(v).trim());
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.exec(str(v)) ?? [""])[0].slice(0, 10);

export const leadDeskConfigured = () => !!(process.env.LEADDESK_API_URL && process.env.LEADDESK_API_KEY);

async function call(path: string): Promise<unknown> {
  const base = (process.env.LEADDESK_API_URL ?? "").replace(/\/+$/, "");
  const res = await fetch(base + path, { headers: { "x-api-key": process.env.LEADDESK_API_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(25000) });
  if (res.status === 401) throw new Error("Lead Desk rejected the API key. Check LEADDESK_API_KEY.");
  if (res.status === 503) throw new Error("Lead Desk's API has no key set on its server yet.");
  if (!res.ok) throw new Error(`Lead Desk answered ${res.status}.`);
  return res.json();
}

const isWonRaw = (r: Record<string, unknown>) => /won|^sale/i.test(str(r["Disposition"])) || num(r["Revenue Generated"]) > 0;

/** Lead Desk's lists are long; the funnel groups them into a few buckets. */
export function sourceOf(raw: string): string {
  const s = raw.toLowerCase();
  if (/linkedin/.test(s)) return "LinkedIn";
  if (/instagram/.test(s)) return "Instagram";
  if (/facebook/.test(s)) return "Facebook";
  if (/youtube/.test(s)) return "YouTube";
  if (/meta ads/.test(s)) return "Meta Ads";
  if (/social/.test(s)) return "Social Media";
  if (/google ads/.test(s)) return "Google Ads";
  if (/exhibition|webinar|event|expo/.test(s)) return "Event";
  if (/email|e-mail|mailer/.test(s)) return "Email";
  if (/india ?mart|marketplace|directory/.test(s)) return "Marketplace";
  if (/call|whatsapp/.test(s)) return "Call / WhatsApp";
  if (/form|chat|website|web |quote|lp lead|landing|contact us|product page/.test(s)) return "Website";
  if (/refer/.test(s)) return "Referral";
  if (!s) return "Not set";
  if (/data mining|paid campaign/.test(s)) return raw;
  return "Other"; // contact-list names typed into the source box, e.g. "Steel plant contacts"
}
export function industryOf(raw: string): string {
  if (/wind/i.test(raw)) return "Wind";
  if (/steel/i.test(raw)) return "Steel";
  if (/oil|gas|o ?& ?g|petro|refiner|offshore|pipeline|marine/i.test(raw)) return "Oil and Gas";
  return "Other";
}
export function productLineOfText(text: string, main = ""): string {
  if (/bolting|power ?pack/i.test(main)) return "Controlled Bolting";
  if (/lifting/i.test(main)) return "Lifting Tools";
  if (/tube/i.test(main)) return "Tube Tools";
  if (/process|pipeline/i.test(main)) return "Pipeline and Process Services";
  if (/machin|flange|speciali[sz]ed/i.test(main)) return "Specialised Engg. Services";
  if (/hot ?tap|line ?stop|pipeline|freez|flange|clamp|valve|process/i.test(text)) return "Pipeline and Process Services";
  if (/tube|expander|exchanger|boiler/i.test(text)) return "Tube Tools";
  if (/lift|hoist|jack|crane|shackle|sling|trolley/i.test(text)) return "Lifting Tools";
  if (/torque|tension|bolt|wrench|stud|nut ?runner|pneumatic|hydraulic/i.test(text)) return "Controlled Bolting";
  if (/machin|milling|engg|engineering|service|repair|fabricat/i.test(text)) return "Specialised Engg. Services";
  return "General / brand";
}

function toFunnel(r: Record<string, unknown>, i: number): Lead | null {
  const date = day(r["Date"]);
  if (!date) return null;
  const quoteDate = day(r["Quotation Sent Date"]);
  const quoteVal = num(r["Quote Value INR"]) || num(r["Quotation Value"]);
  const won = isWonRaw(r);
  const sale = num(r["Revenue INR"]) || num(r["Revenue Generated"]);
  const out: Lead = {
    id: str(r["Lead No"]) || `ld-${i}`,
    date,
    company: str(r["Company Name"]),
    industry: industryOf(str(r["Industry Type"])),
    productLine: productLineOfText(`${str(r["Product Category"])} ${str(r["Product Name"])}`, str(r["Main Category"])),
    source: sourceOf(str(r["Source"])),
    country: str(r["Country"]),
  };
  if (quoteDate || quoteVal > 0 || str(r["Quotation No"]) || won) {
    out.quotedOn = quoteDate || day(r["Booking Date"]) || date;
    if (quoteVal > 0) out.quotationValue = quoteVal;
  }
  if (won) {
    out.wonOn = day(r["Booking Date"]) || day(r["Conversion Date"]) || out.quotedOn || date;
    out.saleValue = sale;
  }
  return out;
}

function toLead(r: Record<string, unknown>): LdLead {
  const disp = str(r["Disposition"]);
  return {
    no: str(r["Lead No"]),
    date: day(r["Date"]),
    company: str(r["Company Name"]),
    name: str(r["Name"]),
    country: str(r["Country"]),
    source: str(r["Source"]),
    medium: str(r["Source Medium"]),
    type: str(r["Lead Type"]),
    salesperson: str(r["Salesperson"]),
    disposition: disp,
    product: str(r["Product Category"]) || str(r["Main Category"]),
    quoteInr: num(r["Quote Value INR"]),
    revenue: num(r["Revenue Generated"]),
    followUp: day(r["Next Follow-up"]),
    ongoing: r["Whether Ongoing"] !== "No" && !!(r["Quotation Sent Date"] || num(r["Quotation Value"]) > 0 || r["Quotation No"]),
    quoted: !!(r["Quotation Sent Date"] || num(r["Quotation Value"]) > 0 || r["Quotation No"]),
  };
}

async function build(): Promise<LeadDesk> {
  const [sum, first] = await Promise.all([call(""), call("/full?collection=leads&limit=5000&page=1")]);
  type Page = { total?: number; rows?: Record<string, unknown>[] };
  const pageOf = (x: unknown) => (x as { collections?: { leads?: Page } }).collections?.leads;
  const all: Record<string, unknown>[] = [...(pageOf(first)?.rows ?? [])];
  const grand = pageOf(first)?.total ?? all.length;
  for (let pg = 2; all.length < grand && pg <= 12; pg++) {
    const more = pageOf(await call(`/full?collection=leads&limit=5000&page=${pg}`))?.rows ?? [];
    if (!more.length) break;
    all.push(...more);
  }
  const k = (sum as { k?: unknown[][] }).k ?? [];
  const kpis: LdKpi[] = k.map((x) => ({ label: str(x[0]), value: str(x[1]), sub: str(x[2]), good: x[3] === 1 }));
  const coll = { total: grand };
  const rows = all;
  const leads = rows.map(toLead).filter((l) => l.date);
  const funnel = rows.map(toFunnel).filter((l): l is Lead => !!l);
  return { configured: true, generatedAt: new Date().toISOString(), kpis, leads, funnel, total: coll?.total ?? leads.length };
}

/** Cached for five minutes; if Lead Desk is briefly unreachable the last good copy is served instead of an error. */
export async function getLeadDesk(force = false): Promise<LeadDesk> {
  if (!leadDeskConfigured()) return { configured: false, generatedAt: "", kpis: [], leads: [], funnel: [], total: 0 };
  if (!force && cache && Date.now() - cache.at < TTL) return cache.value;
  running ??= build()
    .then((v) => {
      cache = { at: Date.now(), value: v };
      return v;
    })
    .finally(() => {
      running = null;
    });
  try {
    return await running;
  } catch (e) {
    if (cache) return cache.value;
    throw e;
  }
}
