import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";
import { EMAIL_RE, MailError, sendEmail } from "@/lib/server/mailer";

/**
 * Email the monthly report through Brevo's transactional API (admins only).
 * Body: { to: string[], subject: string, html: string }. The sender is REPORT_SENDER_EMAIL when set,
 * otherwise the first active sender on the Brevo account.
 */
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  if (!process.env.BREVO_API_KEY?.trim()) return fail("Brevo is not connected: add BREVO_API_KEY to .env.local", 503);

  let body: { to?: unknown; subject?: unknown; html?: unknown };
  try {
    body = await request.json();
  } catch {
    return fail("The request could not be read");
  }
  const to = Array.isArray(body.to) ? [...new Set(body.to.map((x) => String(x).trim().toLowerCase()).filter(Boolean))] : [];
  if (!to.length) return fail("Add at least one email address");
  if (to.length > 10) return fail("At most 10 recipients at a time");
  const bad = to.find((x) => !EMAIL_RE.test(x));
  if (bad) return fail(`“${bad}” is not a valid email address`);
  const subject = String(body.subject ?? "").trim().slice(0, 200);
  const html = String(body.html ?? "");
  if (!subject || !html) return fail("The report is empty");
  if (html.length > 200_000) return fail("The report is too large to email");

  try {
    const sent = await sendEmail({ to, subject, html });
    return Response.json({ sent: to.length, messageId: sent.messageId, from: sent.from });
  } catch (e) {
    if (e instanceof MailError) return fail(e.message, e.status);
    return fail("Could not send the email. Try again in a moment.", 502);
  }
}
