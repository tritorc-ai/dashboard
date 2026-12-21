import { connection } from "next/server";
import { contactDetail } from "@/lib/server/brevo-contacts";
import { actorRole, safeMessage } from "@/lib/server/brevo-readiness";

/** One contact: its lists and what Brevo recorded (sends, opens, clicks as counts and dates). `?id=`, `&reveal=1` for the full address (not for viewers). */
export async function GET(request: Request) {
  await connection();
  const sp = new URL(request.url).searchParams;
  const id = Number(sp.get("id"));
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad contact id" }, { status: 400 });
  try {
    const d = await contactDetail(id, actorRole(request), sp.get("reveal") === "1");
    if (d === "not-configured") return Response.json({ error: "Brevo is not connected" }, { status: 409 });
    if (d === "not-found") return Response.json({ error: "Brevo has no such contact" }, { status: 404 });
    return Response.json(d, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 502 });
  }
}
