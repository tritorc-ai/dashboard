import { connection } from "next/server";
import { serverAlerts } from "@/lib/server/alerts";
import { timingAlerts } from "@/lib/server/content-alerts";
import { teamDataset } from "@/lib/server/team-dataset";

/** Alerts worked out on the server: Meta token and Brevo plan dates, delayed posts, and content behind its target. The rest are worked out in the browser. */
export async function GET() {
  await connection();
  const [remote, timing] = await Promise.all([serverAlerts(), teamDataset().then((ds) => timingAlerts(ds)).catch(() => [])]);
  return Response.json([...remote, ...timing], { headers: { "Cache-Control": "no-store" } });
}
