import { connection } from "next/server";
import { mongoConfigured, readState, writeState } from "@/lib/server/mongo";
import { denyViewer } from "@/lib/server/role";

/**
 * Shared UI state (tags, notes, campaigns, targets, planned posts, imported GA4 rows) so the whole team sees the same data.
 * Without MONGODB_URI it answers { configured: false } and the browser keeps using localStorage.
 */
const KEYS = new Set(["overlay", "web"]);
const MAX_BYTES = 12 * 1024 * 1024; // MongoDB's document limit is 16 MB

export async function GET() {
  await connection();
  if (!mongoConfigured()) return Response.json({ configured: false });
  try {
    const [overlay, web] = await Promise.all([readState("overlay"), readState("web")]);
    return Response.json({ configured: true, overlay, web }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ configured: false, error: e instanceof Error ? e.message : "database error" });
  }
}

export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  if (!mongoConfigured()) return Response.json({ configured: false }, { status: 501 });
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return Response.json({ error: "Too large to store" }, { status: 413 });
    const body = JSON.parse(text) as Record<string, unknown>;
    for (const [k, v] of Object.entries(body)) if (KEYS.has(k)) await writeState(k, v);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "database error" }, { status: 500 });
  }
}
