import fs from "node:fs";
import path from "node:path";
import { mongoConfigured, readState, writeState } from "./mongo";
import { readCal } from "./cal-store";
import { EMAIL_RE, sendEmail } from "./mailer";
import { logActivity } from "./activity";

/**
 * Posting reminders: every morning (India time) the server emails the people listed in the dashboard a short list of
 * what the planning calendar says goes out today and/or in the next days. Only rows that are not marked Published count.
 * The address list, the days and the hour are kept in MongoDB when configured, else in data/reminders.json (git-ignored).
 */
export interface ReminderRecipient {
  id: string;
  email: string;
}
export interface ReminderConfig {
  enabled: boolean;
  recipients: ReminderRecipient[];
  /** 0 = on the day, 1 = the day before, ... */
  daysBefore: number[];
  /** hour of the day in India time (0-23) at or after which the reminder goes out */
  hour: number;
}
export interface ReminderLogEntry {
  /** "<day of the posts>:<days before>", so each reminder goes out once */
  key: string;
  sentAt: string;
  to: number;
  posts: number;
  test?: boolean;
}
interface Stored {
  config: ReminderConfig;
  log: ReminderLogEntry[];
}

export const MAX_RECIPIENTS = 20;
export const DAY_CHOICES = [0, 1, 2, 3];
const DEFAULT: Stored = { config: { enabled: true, recipients: [], daysBefore: [1, 0], hour: 9 }, log: [] };
const KEY = "reminders";
const file = () => path.join(process.cwd(), "data", "reminders.json");

async function read(): Promise<Stored> {
  try {
    const v = mongoConfigured() ? await readState<Stored>(KEY) : JSON.parse(fs.readFileSync(file(), "utf8"));
    if (!v || typeof v !== "object") return structuredClone(DEFAULT);
    return { config: clean(v.config), log: Array.isArray(v.log) ? v.log.slice(-200) : [] };
  } catch {
    return structuredClone(DEFAULT);
  }
}
async function write(s: Stored) {
  if (mongoConfigured()) return writeState(KEY, s);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  fs.renameSync(tmp, file());
}

/** Keeps only valid values, so whatever a client sends cannot break the sender. */
export function clean(input: Partial<ReminderConfig> | undefined): ReminderConfig {
  const seen = new Set<string>();
  const recipients: ReminderRecipient[] = [];
  for (const r of Array.isArray(input?.recipients) ? input.recipients : []) {
    const email = String(r?.email ?? "").trim().toLowerCase().slice(0, 200);
    if (!EMAIL_RE.test(email) || seen.has(email)) continue;
    seen.add(email);
    recipients.push({ id: String(r?.id || "r" + Math.random().toString(36).slice(2, 8)).slice(0, 40), email });
    if (recipients.length >= MAX_RECIPIENTS) break;
  }
  const days = Array.isArray(input?.daysBefore) ? [...new Set(input.daysBefore.map(Number).filter((n) => DAY_CHOICES.includes(n)))].sort((a, b) => b - a) : DEFAULT.config.daysBefore;
  const hour = Number.isInteger(Number(input?.hour)) && Number(input?.hour) >= 0 && Number(input?.hour) <= 23 ? Number(input?.hour) : DEFAULT.config.hour;
  return { enabled: input?.enabled !== false, recipients, daysBefore: days, hour };
}

export const readReminders = read;
export async function saveReminderConfig(input: Partial<ReminderConfig>): Promise<ReminderConfig> {
  const s = await read();
  s.config = clean(input);
  await write(s);
  return s.config;
}

/* ------------------------------------------------------------------ dates (India time) */

const IST_MS = 5.5 * 3600_000;
function istNow(now = Date.now()) {
  const d = new Date(now + IST_MS);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
const nice = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/* ------------------------------------------------------------------ what is due */

export interface DuePost {
  date: string;
  topic: string;
  format: string;
  platforms: string[];
  status: string;
  docLink: string;
}
export async function postsOn(day: string): Promise<DuePost[]> {
  const rows = await readCal("plan");
  return rows
    .filter((r) => String(r.date) === day && String(r.status) !== "Published" && String(r.topic).trim())
    .map((r) => ({
      date: day,
      topic: String(r.topic).trim(),
      format: String(r.format || ""),
      platforms: Array.isArray(r.platforms) ? r.platforms.map(String) : r.platforms ? [String(r.platforms)] : [],
      status: String(r.status || ""),
      docLink: String(r.docLink || ""),
    }));
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "");

/** One email for one posting day. `when` says how far away that day is. */
export function buildEmail(day: string, daysBefore: number, posts: DuePost[], test = false): { subject: string; html: string } {
  const when = daysBefore === 0 ? "today" : daysBefore === 1 ? "tomorrow" : `in ${daysBefore} days`;
  const n = posts.length;
  const subject = `${test ? "[Test] " : ""}Posting reminder: ${n} post${n === 1 ? "" : "s"} planned for ${when} (${new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })})`;
  const rows = posts
    .map((p) => {
      const doc = safeUrl(p.docLink);
      return `<tr>
<td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;font-weight:600">${esc(p.topic)}${doc ? ` <a href="${esc(doc)}" style="font-weight:400;color:#2563eb">document</a>` : ""}</td>
<td style="padding:10px 12px;border-bottom:1px solid #e5e7eb">${esc(p.platforms.join(", ") || "-")}</td>
<td style="padding:10px 12px;border-bottom:1px solid #e5e7eb">${esc(p.format || "-")}</td>
<td style="padding:10px 12px;border-bottom:1px solid #e5e7eb">${esc(p.status || "-")}</td></tr>`;
    })
    .join("");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111827;max-width:680px">
<h2 style="margin:0 0 4px;font-size:18px">${test ? "Test of the posting reminder" : "Posting reminder"}</h2>
<p style="margin:0 0 16px;color:#4b5563">Planned for <b>${esc(nice(day))}</b> (${when}) in the planning calendar.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px"><thead><tr style="background:#f3f4f6;text-align:left">
<th style="padding:8px 12px">Post</th><th style="padding:8px 12px">Platform</th><th style="padding:8px 12px">Format</th><th style="padding:8px 12px">Status</th></tr></thead><tbody>${rows}</tbody></table>
<p style="margin:18px 0 0;font-size:12px;color:#6b7280">Sent by the TRITORC social dashboard. The people who get this email are set under Email reminders on the planning calendar page.</p></div>`;
  return { subject, html };
}

/* ------------------------------------------------------------------ sending */

export interface PreviewItem {
  day: string;
  daysBefore: number;
  posts: DuePost[];
  sent: boolean;
}

/** What the next reminders are, for the screen: each configured lead time, the day it covers and whether it already went out. */
export async function previewReminders(): Promise<PreviewItem[]> {
  const { config, log } = await read();
  const today = istNow().day;
  const out: PreviewItem[] = [];
  for (const d of config.daysBefore) {
    const day = addDays(today, d);
    out.push({ day, daysBefore: d, posts: await postsOn(day), sent: log.some((l) => l.key === `${day}:${d}` && !l.test) });
  }
  return out;
}

/** Sends every reminder that is due now and has not gone out yet. Safe to call as often as you like. */
export async function runDueReminders(now = Date.now()): Promise<number> {
  const s = await read();
  const { config } = s;
  if (!config.enabled || !config.recipients.length || !process.env.BREVO_API_KEY?.trim()) return 0;
  const t = istNow(now);
  if (t.hour < config.hour) return 0;
  let sent = 0;
  for (const d of config.daysBefore) {
    const day = addDays(t.day, d);
    const key = `${day}:${d}`;
    if (s.log.some((l) => l.key === key && !l.test)) continue;
    const posts = await postsOn(day);
    if (!posts.length) continue;
    const mail = buildEmail(day, d, posts);
    try {
      await sendEmail({ to: config.recipients.map((r) => r.email), ...mail });
    } catch (e) {
      console.error("[reminders] could not send:", e instanceof Error ? e.message : e);
      continue; // tried again at the next check
    }
    s.log.push({ key, sentAt: new Date(now).toISOString(), to: config.recipients.length, posts: posts.length });
    await write({ config, log: s.log.slice(-200) }); // saved straight away, so a restart cannot send it twice
    await logActivity({ kind: "reminder", text: `Posting reminder emailed: ${posts.length} post${posts.length === 1 ? "" : "s"} planned for ${nice(day)}`, href: "/calendar" });
    sent++;
  }
  return sent;
}

/** A test email to the listed addresses: the next posting day with something planned in the coming 7 days (or a note when there is none). */
export async function sendTestReminder(): Promise<{ to: number; day: string | null; posts: number }> {
  const s = await read();
  if (!s.config.recipients.length) throw new Error("Add at least one email address first");
  const today = istNow().day;
  let day: string | null = null;
  let posts: DuePost[] = [];
  for (let i = 0; i <= 7 && !posts.length; i++) {
    posts = await postsOn(addDays(today, i));
    if (posts.length) day = addDays(today, i);
  }
  const lead = day ? Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000) : 0;
  const mail = day
    ? buildEmail(day, lead, posts, true)
    : { subject: "[Test] Posting reminder", html: `<div style="font-family:Segoe UI,Arial,sans-serif"><h2>Test of the posting reminder</h2><p>Nothing is planned in the next 7 days, so there is no post to list. Reminders arrive when a day in the planning calendar has a post that is not yet marked Published.</p></div>` };
  await sendEmail({ to: s.config.recipients.map((r) => r.email), ...mail });
  s.log.push({ key: `test:${new Date().toISOString()}`, sentAt: new Date().toISOString(), to: s.config.recipients.length, posts: posts.length, test: true });
  await write({ config: s.config, log: s.log.slice(-200) });
  return { to: s.config.recipients.length, day, posts: posts.length };
}

/* ------------------------------------------------------------------ scheduler */

const g = globalThis as unknown as { __tritorcReminders?: boolean };
/** Checks every 10 minutes (once per server process). Failures are logged and never stop the server. */
export function startReminderScheduler() {
  if (g.__tritorcReminders) return;
  g.__tritorcReminders = true;
  const tick = () => runDueReminders().catch((e) => console.error("[reminders] check failed:", e instanceof Error ? e.message : e));
  setTimeout(tick, 60_000);
  setInterval(tick, 10 * 60_000).unref?.();
}
