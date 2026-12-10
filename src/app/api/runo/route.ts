import { connection } from "next/server";
import { getRuno } from "@/lib/server/runo";

/** Runo call figures for the Calls page. Read-only; the API key never leaves the server. */
export async function GET(request: Request) {
  await connection();
  const sp = new URL(request.url).searchParams;
  const ok = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const to = ok(sp.get("to")) ? sp.get("to")! : new Date().toISOString().slice(0, 10);
  const from = ok(sp.get("from")) ? sp.get("from")! : new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const span = (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 864e5;
  if (span < 0 || span > 190) return Response.json({ error: "Choose a range of at most 190 days, with the start before the end." }, { status: 400 });
  try {
    return Response.json(await getRuno(from, to), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not reach Runo." }, { status: 502 });
  }
}
