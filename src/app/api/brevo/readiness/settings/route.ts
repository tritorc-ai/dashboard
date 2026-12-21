import { connection } from "next/server";
import { actorOf, safeMessage } from "@/lib/server/brevo-readiness";
import { ReadinessStoreError, readReadiness, saveSettings } from "@/lib/server/brevo-readiness-store";
import { denyViewer, requireAdmin } from "@/lib/server/role";

const view = (s: Awaited<ReturnType<typeof readReadiness>>) => ({ thresholds: s.thresholds, ramp: s.ramp, version: s.settingsVersion, updatedBy: s.settingsBy ?? null, updatedAt: s.settingsAt ?? null, history: s.settingsHistory.slice(0, 20) });

/** The thresholds and warm-up ramp plan. Anyone signed in may read them; only an administrator may change them. */
export async function GET() {
  await connection();
  try {
    return Response.json(view(await readReadiness()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: 500 });
  }
}

/** Body: { thresholds?, ramp?, reset?: true }. Validated before anything is saved; every change is logged (who, when, old and new). */
export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request) ?? requireAdmin(request);
  if (denied) return denied;
  try {
    const b = (await request.json()) as { thresholds?: unknown; ramp?: unknown; reset?: boolean };
    const s = await saveSettings({ thresholds: b.thresholds, ramp: b.ramp, reset: b.reset === true }, actorOf(request));
    return Response.json({ ok: true, ...view(s) });
  } catch (e) {
    return Response.json({ error: safeMessage(e) }, { status: e instanceof ReadinessStoreError ? 500 : 400 });
  }
}
