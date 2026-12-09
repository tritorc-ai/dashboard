import { connection } from "next/server";
import { FESTIVALS, STATIC_COUNTRIES } from "@/lib/festivals-data";
import { COUNTRIES } from "@/lib/cal";

export interface Festival {
  id: string;
  date: string;
  name: string;
  country: string;
  kind: "p" | "o" | "r";
  tentative: boolean;
}

/** Other countries come from the free Nager.Date public holiday service; kept in memory for a day. */
const cache = new Map<string, { at: number; rows: Festival[] }>();
const DAY = 24 * 3600 * 1000;

async function nager(country: string, year: number): Promise<Festival[]> {
  const key = `${country}-${year}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.rows;
  try {
    const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) throw new Error(String(res.status));
    const list = (await res.json()) as { date: string; name: string; localName: string }[];
    const rows = list.map((h) => ({ id: `n-${country}-${h.date}-${h.name}`, date: h.date, name: h.name, country, kind: "p" as const, tentative: false }));
    cache.set(key, { at: Date.now(), rows });
    return rows;
  } catch {
    return hit?.rows ?? [];
  }
}

/** ?countries=IN,AE,US&from=2026-12-01&to=2027-03-31 */
export async function GET(request: Request) {
  await connection();
  const q = new URL(request.url).searchParams;
  const countries = (q.get("countries") ?? "IN").split(",").filter((c) => c in COUNTRIES);
  const from = q.get("from") ?? "0000-00-00";
  const to = q.get("to") ?? "9999-99-99";
  const years = [...new Set([from, to].map((d) => Number(d.slice(0, 4))).filter((y) => y > 2000))];
  if (years.length === 2 && years[1] - years[0] > 1) for (let y = years[0] + 1; y < years[1]; y++) years.push(y);

  const rows: Festival[] = [];
  for (const [date, name, country, kind, t] of FESTIVALS) {
    if (countries.includes(country)) rows.push({ id: `s-${country}-${date}-${name}`, date, name, country, kind, tentative: t === 1 });
  }
  const live = countries.filter((c) => !STATIC_COUNTRIES.includes(c));
  const fetched = await Promise.all(live.flatMap((c) => (years.length ? years : [new Date().getFullYear()]).map((y) => nager(c, y))));
  rows.push(...fetched.flat());
  const out = rows.filter((r) => r.date >= from && r.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.country.localeCompare(b.country));
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
