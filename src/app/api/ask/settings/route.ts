import { connection } from "next/server";
import { requireAdmin } from "@/lib/server/role";
import { AskError, askLog, askStatus, saveAskSettings } from "@/lib/server/ask-claude";

/** Settings > Ask Claude (administrators only). GET -> settings + the recent questions. PUT -> { key?, clearKey?, model?, dailyLimit?, enabled? } */
export async function GET(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  return Response.json({ ...askStatus(), log: askLog(40) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  let body: Parameters<typeof saveAskSettings>[0];
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request could not be read" }, { status: 400 });
  }
  try {
    return Response.json({ ...saveAskSettings(body), log: askLog(40) });
  } catch (e) {
    if (e instanceof AskError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Could not save the settings." }, { status: 500 });
  }
}
