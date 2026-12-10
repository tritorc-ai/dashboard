import { connection } from "next/server";
import { getLeadDesk } from "@/lib/server/leaddesk";

/** Lead Desk numbers for the dashboard. Read-only; the API key never leaves the server. */
export async function GET(request: Request) {
  await connection();
  try {
    const force = new URL(request.url).searchParams.get("refresh") === "1";
    const { funnel: _funnel, ...out } = await getLeadDesk(force);
    return Response.json(out, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not reach Lead Desk." }, { status: 502 });
  }
}
