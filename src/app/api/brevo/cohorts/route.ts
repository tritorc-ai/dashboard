import { connection } from "next/server";
import { buildCohorts } from "@/lib/server/brevo-contacts";
import { actorRole, safeMessage } from "@/lib/server/brevo-readiness";

/** Cohorts (Brevo lists, or folders with `?group=folder`) with size, blocked share, list-level delivery numbers and a verdict. Read-only. */
export async function GET(request: Request) {
  await connection();
  const group = new URL(request.url).searchParams.get("group") === "folder" ? "folder" : "list";
  try {
    return Response.json(await buildCohorts(group, actorRole(request)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
