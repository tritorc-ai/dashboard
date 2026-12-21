import { connection } from "next/server";
import { AskError, askClaude, askStatus, type AskTurn } from "@/lib/server/ask-claude";

/**
 * Ask Claude (everyone signed in may ask; Claude only reads).
 * GET  -> { configured, enabled, model, dailyLimit, usedToday, ... } (no key, only its last four characters)
 * POST -> { messages: [{ role: "user" | "assistant", content }] } answers the last question from the dashboard's data
 */
export async function GET() {
  await connection();
  return Response.json(askStatus(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  await connection();
  let body: { messages?: AskTurn[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request could not be read" }, { status: 400 });
  }
  try {
    const r = await askClaude(Array.isArray(body.messages) ? body.messages : []);
    return Response.json(r, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AskError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Something went wrong while asking Claude." }, { status: 500 });
  }
}
