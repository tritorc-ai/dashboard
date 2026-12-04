import { connection } from "next/server";
import { COLLECTION_NAMES, corsHeaders, json, keyState, readFull } from "@/lib/server/terminal";

/**
 * Marketing Terminal API (read-only), every record: GET /api/terminal/<name>/full  (header x-api-key)
 *   ?collection=<name>&page=1&limit=500&from=YYYY-MM-DD&to=YYYY-MM-DD
 * Without ?collection it returns the first page of every collection.
 */
const MAX_LIMIT = 5000;
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function GET(request: Request, ctx: { params: Promise<{ name: string }> }) {
  await connection();
  const { name } = await ctx.params;
  if (!/^[a-z0-9_-]{1,40}$/i.test(name) || name === "health") return json(request, { error: "not found" }, 404);
  const key = keyState(request);
  if (key === "not-configured") return json(request, { error: "TERMINAL_API_KEY is not set on the server" }, 503);
  if (key !== "ok") return json(request, { error: "unauthorized" }, 401);

  const sp = new URL(request.url).searchParams;
  const from = sp.get("from") ?? "", to = sp.get("to") ?? "";
  if ((from && !isDay(from)) || (to && !isDay(to))) return json(request, { error: "from and to must be YYYY-MM-DD" }, 400);
  const collection = sp.get("collection");
  if (collection && !COLLECTION_NAMES.includes(collection)) return json(request, { error: "unknown collection", available: COLLECTION_NAMES }, 404);
  const page = Math.max(1, parseInt(sp.get("page") ?? "", 10) || 1);
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(sp.get("limit") ?? "", 10) || 500));
  try {
    return json(request, { ...(await readFull({ collection, page, limit, from, to })), source: name });
  } catch {
    return json(request, { error: "server error" }, 500);
  }
}

const refuse = (request: Request) => json(request, { error: "read-only API: GET only" }, 405);
export const POST = refuse, PUT = refuse, PATCH = refuse, DELETE = refuse;
