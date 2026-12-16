import { connection } from "next/server";
import { loadBrevo } from "@/lib/server/brevo-api";

/** Brevo campaigns, lists and daily report for the Brevo page. `?refresh=1` waits for fresh data instead of the saved copy. */
export async function GET(request: Request) {
  await connection();
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  return Response.json(await loadBrevo(force));
}
