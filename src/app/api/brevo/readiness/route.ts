import { connection } from "next/server";
import { actorRole, buildReadiness, safeMessage } from "@/lib/server/brevo-readiness";

/**
 * Brevo readiness: seven stages of checks with PASS / WARN / FAIL / UNKNOWN / NA status, evidence and owners, built from the
 * live Brevo data, independent DNS lookups and the manual confirmations on file. Read-only toward Brevo and DNS; viewers may read.
 * `?domain=` picks the sending domain (one Brevo knows about); `?refresh=dns` asks DNS and Brevo's domain pages again,
 * `?refresh=all` also reloads Brevo. Only administrators and editors can refresh, and each type at most once a minute
 * (otherwise the saved result comes back with a note).
 */
export async function GET(request: Request) {
  await connection();
  const q = new URL(request.url).searchParams;
  const refresh = q.get("refresh");
  try {
    const report = await buildReadiness({ domain: q.get("domain"), refresh: refresh === "dns" || refresh === "all" ? refresh : null, role: actorRole(request) });
    return Response.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e, "Readiness could not be worked out") }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
