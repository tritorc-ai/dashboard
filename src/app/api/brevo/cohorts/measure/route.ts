import { connection } from "next/server";
import { measureCohort } from "@/lib/server/brevo-contacts";
import { safeMessage } from "@/lib/server/brevo-readiness";
import { denyViewer } from "@/lib/server/role";

/** Measures one cohort's data quality on its newest 1,000 contacts (one Brevo call, kept for 30 minutes). Body: { kind: "list" | "folder", id }. Administrators and editors. */
export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { kind?: unknown; id?: unknown };
    const id = Number(b.id);
    if ((b.kind !== "list" && b.kind !== "folder") || !Number.isInteger(id) || id <= 0) return Response.json({ error: "Bad cohort" }, { status: 400 });
    const q = await measureCohort(b.kind, id);
    if (q === "not-configured") return Response.json({ error: "Brevo is not connected" }, { status: 409 });
    if (q === "unknown-cohort") return Response.json({ error: "Brevo has no such cohort" }, { status: 404 });
    return Response.json({ ok: true, quality: q });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 502 });
  }
}
