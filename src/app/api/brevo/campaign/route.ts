import { connection } from "next/server";
import { loadBrevoCampaign } from "@/lib/server/brevo-api";

/** One Brevo campaign's detail (links, devices, browsers, per-list numbers) for the side panel. */
export async function GET(request: Request) {
  await connection();
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad campaign id" }, { status: 400 });
  try {
    return Response.json(await loadBrevoCampaign(id));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Brevo request failed" }, { status: 502 });
  }
}
