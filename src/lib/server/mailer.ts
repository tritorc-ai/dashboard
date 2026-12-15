/**
 * Sends one email through Brevo's transactional API. The sender is REPORT_SENDER_EMAIL when set, otherwise the first
 * active sender on the Brevo account. Used by the monthly report and the posting reminders.
 */
export const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

export class MailError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export async function sendEmail(opts: { to: string[]; subject: string; html: string }): Promise<{ messageId: string | null; from: string }> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) throw new MailError("Brevo is not connected: add BREVO_API_KEY to .env.local", 503);
  try {
    const headers = { "api-key": key, accept: "application/json", "content-type": "application/json" };
    let sender = { name: "TRITORC Marketing Dashboard", email: process.env.REPORT_SENDER_EMAIL?.trim() ?? "" };
    if (!sender.email) {
      const s = await fetch("https://api.brevo.com/v3/senders", { headers, cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const list = s.ok ? ((await s.json()) as { senders?: { name?: string; email: string; active?: boolean }[] }).senders ?? [] : [];
      const pick = list.find((x) => x.active) ?? list[0];
      if (!pick) throw new MailError("Brevo has no sender to send from: add one in Brevo, or set REPORT_SENDER_EMAIL", 503);
      sender = { name: pick.name || sender.name, email: pick.email };
    }
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers,
      body: JSON.stringify({ sender, to: opts.to.map((email) => ({ email })), subject: opts.subject, htmlContent: opts.html }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (!res.ok) throw new MailError(`Brevo refused the email${json.message ? `: ${json.message}` : ""}`, 502);
    return { messageId: json.messageId ?? null, from: sender.email };
  } catch (e) {
    if (e instanceof MailError) throw e;
    throw new MailError("Could not reach Brevo. Try again in a moment.", 502);
  }
}
