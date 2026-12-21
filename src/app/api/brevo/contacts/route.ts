import { connection } from "next/server";
import { filtersFromQuery, queryContacts } from "@/lib/server/brevo-contacts";
import { actorRole, safeMessage } from "@/lib/server/brevo-readiness";

/**
 * One page of the Brevo contact base, read from Brevo on demand (never the whole base). Query: offset, size (10 to 100),
 * list, folder, blocked=yes|no, missing=country|industry|company|any, q, from, to, reveal=1.
 * Email addresses come back masked. Administrators and editors get them in full only with reveal=1; a viewer never does.
 */
export async function GET(request: Request) {
  await connection();
  const sp = new URL(request.url).searchParams;
  const offset = Math.max(0, Math.min(10_000_000, Number(sp.get("offset")) || 0));
  const size = Math.max(10, Math.min(100, Number(sp.get("size")) || 50));
  try {
    const page = await queryContacts(filtersFromQuery(sp), { offset, size, role: actorRole(request), reveal: sp.get("reveal") === "1" });
    return Response.json(page, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
