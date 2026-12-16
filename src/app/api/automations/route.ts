import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";
import { MailError } from "@/lib/server/mailer";
import { automationState, saveAutomationConfig, sendTestMail, type AutoConfig, type MailKind } from "@/lib/server/automations";

/**
 * Settings > Automations (administrators and editors; viewers get nothing, not even the address list).
 * GET  -> the settings, the recent sends and when the next emails go out
 * PUT  -> save { recipients: [{ id, email, monthly, weekly, alerts }], autoPublish, festivalIdeas, festivalCountries }
 * POST -> { action: "test", kind: "monthly" | "weekly" | "alerts" } sends that email now to the people who ticked it
 */
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });
const KINDS: MailKind[] = ["monthly", "weekly", "alerts"];

export async function GET(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  return Response.json(await automationState(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  let body: Partial<AutoConfig>;
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  const bad = (Array.isArray(body.recipients) ? body.recipients : []).find((r) => r?.email && !/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/.test(String(r.email).trim()));
  if (bad) return fail(`“${String(bad.email).trim()}” is not a valid email address`);
  await saveAutomationConfig(body);
  return Response.json(await automationState());
}

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  let body: { action?: string; kind?: string };
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  if (body.action !== "test" || !KINDS.includes(body.kind as MailKind)) return fail("Unknown action");
  try {
    const to = await sendTestMail(body.kind as MailKind);
    return Response.json({ to, ...(await automationState()) });
  } catch (e) {
    if (e instanceof MailError) return fail(e.message, e.status);
    return fail(e instanceof Error ? e.message : "Could not send the test email", 400);
  }
}
