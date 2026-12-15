import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";
import { MailError } from "@/lib/server/mailer";
import { previewReminders, readReminders, saveReminderConfig, sendTestReminder, type ReminderConfig } from "@/lib/server/reminders";

/**
 * Posting reminders (administrators and editors; viewers get nothing, not even the address list).
 * GET   -> the settings, the recent sends and what the next reminders contain
 * PUT   -> save the settings { enabled, recipients: [{ id, email }], daysBefore: number[], hour }
 * POST  -> { action: "test" } sends a test email to the listed addresses
 */
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

async function state() {
  const { config, log } = await readReminders();
  return {
    config,
    recent: log.filter((l) => !l.test).slice(-8).reverse(),
    next: await previewReminders(),
    mailReady: Boolean(process.env.BREVO_API_KEY?.trim()),
  };
}

export async function GET(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  return Response.json(await state(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  let body: Partial<ReminderConfig>;
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  const bad = (Array.isArray(body.recipients) ? body.recipients : []).find((r) => r?.email && !/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/.test(String(r.email).trim()));
  if (bad) return fail(`“${String(bad.email).trim()}” is not a valid email address`);
  await saveReminderConfig(body);
  return Response.json(await state());
}

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  let body: { action?: string };
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  if (body.action !== "test") return fail("Unknown action");
  try {
    const r = await sendTestReminder();
    return Response.json({ ...r, ...(await state()) });
  } catch (e) {
    if (e instanceof MailError) return fail(e.message, e.status);
    return fail(e instanceof Error ? e.message : "Could not send the test email", 400);
  }
}
