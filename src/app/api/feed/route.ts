import { connection } from "next/server";
import { readActivity } from "@/lib/server/activity";

/** What the dashboard did by itself lately (the bell in the header). Titles and counts only, so everyone signed in may read it. */
export async function GET() {
  await connection();
  return Response.json({ events: await readActivity(40) }, { headers: { "Cache-Control": "no-store" } });
}
