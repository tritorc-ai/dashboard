import { connection } from "next/server";
import { isManualId, manualDomain } from "@/lib/brevo-readiness-types";
import { actorOf, knownDomains, safeMessage } from "@/lib/server/brevo-readiness";
import { ReadinessStoreError, setManual } from "@/lib/server/brevo-readiness-store";
import { denyViewer } from "@/lib/server/role";

/**
 * Records or withdraws a manual confirmation ("DMARC alignment verified by a test header", "unsubscribe link and
 * one-click header present", "legal basis reviewed"...). Stored with who confirmed (sign-in login when known, and role)
 * and the time. Administrators and editors only. Body: { id, confirmed: boolean, note?: string }.
 * Confirmations about a domain (alignment, blocklist) or a warm-up stage are tied to that domain, and the stage too.
 */
export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { id?: unknown; confirmed?: unknown; note?: unknown };
    const id = typeof b.id === "string" ? b.id.trim() : "";
    if (!isManualId(id)) return Response.json({ error: "That is not a check a person can confirm." }, { status: 400 });
    const dom = manualDomain(id);
    if (dom && !(await knownDomains()).has(dom)) return Response.json({ error: "Brevo does not know that domain." }, { status: 400 });
    const store = await setManual(id, b.confirmed === true, actorOf(request), typeof b.note === "string" ? b.note : undefined);
    return Response.json({ ok: true, record: store.manual[id] ?? null });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: e instanceof ReadinessStoreError ? 500 : 400 });
  }
}
