import { connection } from "next/server";
import { corsHeaders, json, keyState, summarise } from "@/lib/server/terminal";

/**
 * Marketing Terminal API (read-only), summary: GET /api/terminal/<name>  (header x-api-key)
 * and GET /api/terminal/health (no key). Full data: /api/terminal/<name>/full.
 */
export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request, ctx: { params: Promise<{ name: string }> }) {
  await connection();
  const { name } = await ctx.params;
  if (name === "health") return json(request, { ok: true });
  if (!/^[a-z0-9_-]{1,40}$/i.test(name)) return json(request, { error: "not found" }, 404);
  const key = keyState(request);
  if (key === "not-configured") return json(request, { error: "TERMINAL_API_KEY is not set on the server" }, 503);
  if (key !== "ok") return json(request, { error: "unauthorized" }, 401);
  try {
    return json(request, await summarise(name));
  } catch {
    return json(request, { error: "server error" }, 500);
  }
}

// Read-only: every other method is refused.
const refuse = (request: Request) => json(request, { error: "read-only API: GET only" }, 405);
export const POST = refuse, PUT = refuse, PATCH = refuse, DELETE = refuse;
