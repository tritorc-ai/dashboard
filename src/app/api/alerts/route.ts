import { connection } from "next/server";
import { serverAlerts } from "@/lib/server/alerts";

/** Alerts that need the Meta and Brevo services (token and plan dates). The rest are worked out in the browser. */
export async function GET() {
  await connection();
  return Response.json(await serverAlerts(), { headers: { "Cache-Control": "no-store" } });
}
