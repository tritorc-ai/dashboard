import crypto from "node:crypto";
import { connection } from "next/server";
import { createCal, readCal, updateCal } from "@/lib/server/cal-store";
import { logActivity } from "@/lib/server/activity";
import { BASE_MEDIA, PLAN_STATUS } from "@/lib/cal";

/**
 * Hand-off from the Content Engine: when a post is approved there (and as it moves on to production and published) the
 * Content Engine calls this address, and the post lands in the planning calendar.
 *
 * POST  header  x-webhook-secret: <CONTENT_ENGINE_SECRET>
 *       body    { id, topic, dueDate?: "YYYY-MM-DD", channels?: string[], status?: "approved" | "production" | "published" | "measured" }
 *
 * - One row per Content Engine post (matched by its id), so calling again never adds a second row.
 * - A new row is created for "approved", with status Planned. Later calls only move the status forward
 *   (production = In design, published = Published); they never change a date or topic edited in the calendar.
 * - Channels map to planning-calendar platforms: LinkedIn, Instagram, Facebook, Video = YouTube, WhatsApp = WhatsApp channel
 *   (and any extra medium added on the calendar). Channels with no social platform (Blog, Email, Google Ads...) are left out.
 * The sign-in in front of the dashboard must let this one address through; the secret is the only protection here.
 */
const fail = (message: string, status = 400) => Response.json({ error: message }, { status });

const CHANNEL_TO_PLATFORM: Record<string, string> = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook", video: "YouTube", youtube: "YouTube", whatsapp: "WhatsApp channel" };
const STATUS_MAP: Record<string, string> = { approved: "Planned", production: "In design", published: "Published", measured: "Published" };

const sha = (s: string) => crypto.createHash("sha256").update(s).digest();
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export async function POST(request: Request) {
  await connection();
  const secret = process.env.CONTENT_ENGINE_SECRET?.trim();
  if (!secret) return fail("Not set up: add CONTENT_ENGINE_SECRET to the dashboard's settings", 503);
  if (!crypto.timingSafeEqual(sha(request.headers.get("x-webhook-secret") ?? ""), sha(secret))) return fail("Wrong or missing secret", 401);

  let body: { id?: unknown; topic?: unknown; dueDate?: unknown; channels?: unknown; status?: unknown };
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return fail("The request is too large", 413);
    body = JSON.parse(raw);
  } catch {
    return fail("The request could not be read");
  }
  const id = String(body.id ?? "").trim().slice(0, 80);
  const topic = String(body.topic ?? "").trim().slice(0, 600);
  const status = STATUS_MAP[String(body.status ?? "approved").toLowerCase()];
  if (!id || !topic) return fail("Send the post's id and topic");
  if (!status) return Response.json({ ok: true, ignored: `status "${String(body.status)}" does not go to the calendar` });

  const extra = (await readCal("media")).map((r) => String(r.name));
  const wanted = Array.isArray(body.channels) ? body.channels.map((c) => String(c).trim()) : [];
  const platforms = [
    ...new Set(
      wanted
        .map((c) => CHANNEL_TO_PLATFORM[c.toLowerCase()] ?? [...BASE_MEDIA, ...extra].find((m) => m.toLowerCase() === c.toLowerCase()))
        .filter((p): p is string => Boolean(p)),
    ),
  ];
  const due = String(body.dueDate ?? "").trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(Date.parse(due)) ? due : istToday();

  const source = `content-engine:${id}`;
  const plan = await readCal("plan");
  const existing = plan.find((r) => r.source === source);
  if (!existing) {
    const row = await createCal("plan", { date, topic, format: "", platforms, status, docLink: "", refLink: "", source });
    await logActivity({ kind: "plan", text: `Content Engine added “${topic.slice(0, 70)}” to the planning calendar`, href: "/calendar" });
    return Response.json({ ok: true, action: "created", rowId: row.id, date, platforms, status }, { status: 201 });
  }
  // an existing row only moves forward, so a date, topic or status changed by hand in the calendar is kept
  const order = (s: string) => PLAN_STATUS.indexOf(s);
  if (order(status) > order(String(existing.status))) {
    await updateCal("plan", existing.id, { status });
    return Response.json({ ok: true, action: "status updated", rowId: existing.id, status });
  }
  return Response.json({ ok: true, action: "already in the calendar", rowId: existing.id });
}
