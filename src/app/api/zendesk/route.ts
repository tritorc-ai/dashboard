import { connection } from "next/server";
import { getZendesk } from "@/lib/server/zendesk";

/** Zendesk ticket figures for the Support page. Read-only; the client secret never leaves the server. */
export async function GET(request: Request) {
  await connection();
  try {
    return Response.json(await getZendesk(new URL(request.url).searchParams.get("refresh") === "1"), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not reach Zendesk." }, { status: 502 });
  }
}
