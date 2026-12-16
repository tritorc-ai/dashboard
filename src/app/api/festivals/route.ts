import { connection } from "next/server";
import { COUNTRIES } from "@/lib/cal";
import { festivalFeed } from "@/lib/server/festival-feed";

export type { Festival } from "@/lib/server/festival-feed";

/** ?countries=IN,AE,US&from=2026-12-01&to=2027-03-31 */
export async function GET(request: Request) {
  await connection();
  const q = new URL(request.url).searchParams;
  const countries = (q.get("countries") ?? "IN").split(",").filter((c) => c in COUNTRIES);
  const out = await festivalFeed(countries, q.get("from") ?? "0000-00-00", q.get("to") ?? "9999-99-99");
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
