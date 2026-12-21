import { connection } from "next/server";
import { exportContacts, EXPORT_MAX_ROWS, filtersFromQuery } from "@/lib/server/brevo-contacts";
import { actorRole, safeMessage } from "@/lib/server/brevo-readiness";

/**
 * CSV of the filtered contacts, at most 5,000 rows (the X-Export-Note header says whether it was cut). Addresses are masked
 * unless the caller is an administrator or editor and passes reveal=1.
 */
export async function GET(request: Request) {
  await connection();
  const sp = new URL(request.url).searchParams;
  try {
    const r = await exportContacts(filtersFromQuery(sp), actorRole(request), sp.get("reveal") === "1");
    if ("error" in r) return Response.json({ error: r.error }, { status: 502 });
    return new Response(r.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="tritorc-brevo-contacts${r.revealed ? "" : "-masked"}.csv"`,
        "Cache-Control": "no-store",
        "X-Export-Rows": String(r.rows),
        "X-Export-Max": String(EXPORT_MAX_ROWS),
        "X-Export-Truncated": r.truncated ? "1" : "0",
        "X-Export-Note": r.note,
      },
    });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 502 });
  }
}
