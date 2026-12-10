/**
 * Lead Desk (the Marketing CRM) read-only feed. The CRM runs its own small API next to it; every call needs the key in
 * the x-api-key header. Set LEADDESK_API_URL (…/api/terminal/marketing-crm) and LEADDESK_API_KEY in .env.local.
 * The key stays on the server: the browser only ever talks to /api/leaddesk, which strips e-mail and phone numbers.
 */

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
  const [sum, full] = await Promise.all([call(""), call("/full?collection=leads&limit=5000")]);
  const k = (sum as { k?: unknown[][] }).k ?? [];
  const kpis: LdKpi[] = k.map((x) => ({ label: str(x[0]), value: str(x[1]), sub: str(x[2]), good: x[3] === 1 }));
  const coll = (full as { collections?: { leads?: { total?: number; rows?: Record<string, unknown>[] } } }).collections?.leads;
  const leads = (coll?.rows ?? []).map(toLead).filter((l) => l.date);
  return { configured: true, generatedAt: new Date().toISOString(), kpis, leads, total: coll?.total ?? leads.length };
}

/** Cached for five minutes; if Lead Desk is briefly unreachable the last good copy is served instead of an error. */
export async function getLeadDesk(force = false): Promise<LeadDesk> {
  if (!leadDeskConfigured()) return { configured: false, generatedAt: "", kpis: [], leads: [], total: 0 };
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
