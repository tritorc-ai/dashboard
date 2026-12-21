import { connection } from "next/server";
import { actorOf, buildGate, recordGate, safeMessage } from "@/lib/server/brevo-readiness";
import { ReadinessStoreError } from "@/lib/server/brevo-readiness-store";
import { denyViewer, requireAdmin } from "@/lib/server/role";

/** The launch gate of one draft or scheduled campaign: `?campaign=<Brevo campaign id>`. Read-only; viewers may read. */
export async function GET(request: Request) {
  await connection();
  const id = Number(new URL(request.url).searchParams.get("campaign"));
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad campaign id" }, { status: 400 });
  try {
    const g = await buildGate(id, { role: actorOf(request).role });
    if (g === "not-configured") return Response.json({ error: "Brevo is not connected" }, { status: 409 });
    if (!g) return Response.json({ error: "That campaign is not a draft or scheduled campaign." }, { status: 404 });
    return Response.json(g, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: e instanceof ReadinessStoreError ? 500 : 502 });
  }
}

/**
 * Records a launch decision in the log: a go-ahead, or an override of a blocked campaign with a written reason. Nothing is
 * sent to Brevo and the campaign is not changed; sending still happens in Brevo. Administrators and editors may record a
 * go-ahead; only an administrator may override a blocked campaign.
 * Body: { campaignId, how: "approve" | "override", reason?: string }.
 */
export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { campaignId?: unknown; how?: unknown; reason?: unknown };
    const id = Number(b.campaignId);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad campaign id" }, { status: 400 });
    if (b.how !== "approve" && b.how !== "override") return Response.json({ error: "Choose approve or override." }, { status: 400 });
    if (b.how === "override") {
      const notAdmin = requireAdmin(request);
      if (notAdmin) return notAdmin;
    }
    const d = await recordGate(id, b.how, typeof b.reason === "string" ? b.reason : "", actorOf(request));
    return Response.json({ ok: true, decision: d });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: e instanceof ReadinessStoreError ? 500 : 400 });
  }
}
