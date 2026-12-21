import { connection } from "next/server";
import { DOMAIN_MANUAL_RE, isManualId } from "@/lib/brevo-readiness-types";
import { actorRole, knownDomains, safeMessage } from "@/lib/server/brevo-readiness";
import { setManual } from "@/lib/server/brevo-readiness-store";
import { denyViewer } from "@/lib/server/role";

/**
 * Records or withdraws a manual confirmation ("DMARC alignment verified by a test header", "unsubscribe link and
 * one-click header present", "legal basis reviewed"...). Stored with the signed-in role and the time. Administrators and
 * editors only. Body: { id, confirmed: boolean, note?: string }.
 */
export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { id?: unknown; confirmed?: unknown; note?: unknown };
    const id = typeof b.id === "string" ? b.id.trim() : "";
    if (!isManualId(id)) return Response.json({ error: "That is not a check a person can confirm." }, { status: 400 });
    const dom = DOMAIN_MANUAL_RE.exec(id);
    if (dom && !(await knownDomains()).has(dom[1])) return Response.json({ error: "Brevo does not know that domain." }, { status: 400 });
    const store = await setManual(id, b.confirmed === true, actorRole(request), typeof b.note === "string" ? b.note : undefined);
    return Response.json({ ok: true, record: store.manual[id] ?? null });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 400 });
  }
}
