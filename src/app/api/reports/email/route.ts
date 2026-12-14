import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";

/**
 * Email the monthly report through Brevo's transactional API (admins only).
 * Body: { to: string[], subject: string, html: string }. The sender is REPORT_SENDER_EMAIL when set,
 * otherwise the first active sender on the Brevo account.
 */
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) return fail("Brevo is not connected: add BREVO_API_KEY to .env.local", 503);

  let body: { to?: unknown; subject?: unknown; html?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  const to = Array.isArray(body.to) ? [...new Set(body.to.map((x) => String(x).trim().toLowerCase()).filter(Boolean))] : [];
  if (!to.length) return fail("Add at least one email address");
  if (to.length > 10) return fail("At most 10 recipients at a time");
  const bad = to.find((x) => !EMAIL.test(x));
  if (bad) return fail(`“${bad}” is not a valid email address`);
  const subject = String(body.subject ?? "").trim().slice(0, 200);
  const html = String(body.html ?? "");
  if (!subject || !html) return fail("The report is empty");
  if (html.length > 200_000) return fail("The report is too large to email");

  try {
    const headers = { "api-key": key, accept: "application/json", "content-type": "application/json" };
    let sender = { name: "TRITORC Marketing Dashboard", email: process.env.REPORT_SENDER_EMAIL?.trim() ?? "" };
    if (!sender.email) {
      const s = await fetch("https://api.brevo.com/v3/senders", { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const list = s.ok ? ((await s.json()) as { senders?: { name?: string; email: string; active?: boolean }[] }).senders ?? [] : [];
      const pick = list.find((x) => x.active) ?? list[0];
      if (!pick) return fail("Brevo has no sender to send from: add one in Brevo, or set REPORT_SENDER_EMAIL", 503);
      sender = { name: pick.name || sender.name, email: pick.email };
    }
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers,
      body: JSON.stringify({ sender, to: to.map((email) => ({ email })), subject, htmlContent: html }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (!res.ok) return fail(`Brevo refused the email${json.message ? `: ${json.message}` : ""}`, 502);
    return Response.json({ sent: to.length, messageId: json.messageId ?? null, from: sender.email });
  } catch {
    return fail("Could not reach Brevo. Try again in a moment.", 502);
  }
}
