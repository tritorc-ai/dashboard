import { connection } from "next/server";
import { actorRole, safeMessage } from "@/lib/server/brevo-readiness";
import { readReadiness, saveSettings } from "@/lib/server/brevo-readiness-store";
import { denyViewer } from "@/lib/server/role";

/** The thresholds and warm-up ramp plan. Anyone signed in may read them; administrators and editors may change them. */
export async function GET() {
  await connection();
  const s = await readReadiness();
  return Response.json({ thresholds: s.thresholds, ramp: s.ramp, version: s.settingsVersion, updatedBy: s.settingsBy ?? null, updatedAt: s.settingsAt ?? null }, { headers: { "Cache-Control": "no-store" } });
}

/** Body: { thresholds?, ramp?, reset?: true }. Validated before anything is saved. */
export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { thresholds?: unknown; ramp?: unknown; reset?: boolean };
    const s = await saveSettings({ thresholds: b.thresholds, ramp: b.ramp, reset: b.reset === true }, actorRole(request));
    return Response.json({ ok: true, thresholds: s.thresholds, ramp: s.ramp, version: s.settingsVersion, updatedBy: s.settingsBy ?? null, updatedAt: s.settingsAt ?? null });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 400 });
  }
}
