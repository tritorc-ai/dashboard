import type { Lead } from "./types";
import { PRODUCT_LINES } from "./funnel";
import { addDays, ymd } from "./metrics";

/**
 * Illustrative leads so the Funnels page works before Lead Desk is connected. Generated, not real:
 * none of these companies, quotations or orders exist. Replace by filling `Dataset.leads` from Lead Desk.
 */

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const weighted = <T,>(rand: () => number, items: [T, number][]): T => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of items) {
    r -= w;
    if (r <= 0) return v;
  }
  return items[items.length - 1][0];
};

const INDUSTRY_W: [string, number][] = [["Oil and Gas", 45], ["Steel", 25], ["Wind", 15], ["Other", 15]];
const LINE_W: [string, number][] = [
  [PRODUCT_LINES[0], 36],
  [PRODUCT_LINES[1], 12],
  [PRODUCT_LINES[2], 20],
  [PRODUCT_LINES[3], 14],
  [PRODUCT_LINES[4], 18],
];
const SOURCE_W: [string, number][] = [
  ["Website", 28], ["LinkedIn", 22], ["Email", 12], ["Event", 10], ["Referral", 10], ["YouTube", 7], ["Instagram", 6], ["Facebook", 5],
];
const COUNTRIES: [string, number][] = [["India", 40], ["UAE", 14], ["Saudi Arabia", 10], ["Peru", 8], ["Nigeria", 8], ["Germany", 7], ["Singapore", 6], ["Brazil", 7]];
const COMPANY_A = ["Apex", "Meridian", "Northgate", "Sunrise", "Vertex", "Harbor", "Ironwood", "Bluewater", "Summit", "Delta", "Orion", "Kestrel"];
const COMPANY_B = ["Energy", "Steelworks", "Pipelines", "Engineering", "Wind Power", "Fabricators", "Offshore", "Refining", "Projects"];
/** Typical quotation size per product line, in INR */
const BASE_VALUE: Record<string, number> = {
  "Controlled Bolting": 450000,
  "Lifting Tools": 300000,
  "Pipeline and Process Services": 1800000,
  "Tube Tools": 600000,
  "Specialised Engg. Services": 1200000,
};

export function buildSampleLeads(now: Date, days = 365): Lead[] {
  const rand = mulberry32(7731);
  const today = ymd(now);
  const leads: Lead[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(now, -i);
    const weekend = [0, 6].includes(day.getUTCDay());
    // about one lead a day, fewer at weekends
    const n = Math.round((weekend ? 0.3 : 1.3) * (0.4 + rand() * 1.4));
    for (let k = 0; k < n; k++) {
      const productLine = weighted(rand, LINE_W);
      const lead: Lead = {
        id: `L${String(leads.length + 1).padStart(4, "0")}`,
        date: ymd(day),
        company: `${COMPANY_A[Math.floor(rand() * COMPANY_A.length)]} ${COMPANY_B[Math.floor(rand() * COMPANY_B.length)]}`,
        industry: weighted(rand, INDUSTRY_W),
        productLine,
        source: weighted(rand, SOURCE_W),
        country: weighted(rand, COUNTRIES),
      };
      // ~42% get a quotation (a few days later), ~30% of those are won (a few weeks after that)
      if (rand() < 0.42) {
        const quotedOn = addDays(day, 2 + Math.floor(rand() * 18));
        if (ymd(quotedOn) <= today) {
          lead.quotedOn = ymd(quotedOn);
          lead.quotationValue = Math.round((BASE_VALUE[productLine] * (0.4 + rand() * 1.8)) / 1000) * 1000;
          if (rand() < 0.3) {
            const wonOn = addDays(quotedOn, 7 + Math.floor(rand() * 45));
            if (ymd(wonOn) <= today) {
              lead.wonOn = ymd(wonOn);
              lead.saleValue = Math.round((lead.quotationValue * (0.8 + rand() * 0.2)) / 1000) * 1000;
            }
          }
        }
      }
      leads.push(lead);
    }
  }
  return leads;
}
