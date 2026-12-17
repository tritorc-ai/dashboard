import { connection } from "next/server";
import { hubItems } from "@/lib/server/knowledge-hub";

/** What the website's Knowledge Hub has published, for the cadence card on the Content calendar. */
export async function GET() {
  await connection();
  return Response.json(await hubItems(), { headers: { "Cache-Control": "no-store" } });
}
