import { connection } from "next/server";
import { denyViewer } from "@/lib/server/role";
import { CALENDAR_DAYS, calendarMail, previewMail, type MailKind } from "@/lib/server/automations";

/** ?kind=monthly|weekly|alerts -> the email as it would go out now, as a web page (nothing is sent). */
export async function GET(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  const sp = new URL(request.url).searchParams;
  const kind = sp.get("kind") as MailKind | "calendar";
  if (!["monthly", "weekly", "alerts", "calendar"].includes(kind)) return Response.json({ error: "Unknown email" }, { status: 400 });
  const days = CALENDAR_DAYS.includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 30;
  try {
    const mail = kind === "calendar" ? await calendarMail(days) : await previewMail(kind);
    const title = mail.subject.replace(/[<>&]/g, "");
    return new Response(mail.html.replace("<body", `<head><meta charset="utf-8"><title>${title}</title></head><body`), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "script-src 'none'" },
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not build the email" }, { status: 500 });
  }
}
