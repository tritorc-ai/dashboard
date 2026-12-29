import fs from "node:fs";
import path from "node:path";
import type { Dataset } from "../types";
import { PLATFORMS } from "../types";
import { COUNTRIES, type CalRecord } from "../cal";
import { buildAlerts, type Alert } from "../alerts";
import { DEFAULT_FILTERS } from "../filters";
import { LINKEDIN_STALE_DAYS } from "../freshness";
import { engagements, fmtNum, followerCoverage, followersOn, indexFollowers, sum, sumOrNull } from "../metrics";
import { dataThrough, matchPlans, postDay, shiftDay } from "../plan-match";
import { buildMonthReport, reportBase, reportEmailInput } from "../report";
import { reportEmailHtml } from "../report-email";
import { alertEmailHtml, digestEmailHtml, type DigestInput } from "../digest-email";
import { mongoConfigured, readState, writeState } from "./mongo";
import { createCal, readCal, updateCal } from "./cal-store";
import { EMAIL_RE, sendEmail } from "./mailer";
import { logActivity, type ActivityEvent } from "./activity";
import { teamDataset } from "./team-dataset";
import { festivalFeed } from "./festival-feed";
import { serverAlerts } from "./alerts";
import { timingAlerts } from "./content-alerts";

/**
 * The things the dashboard does by itself, checked every 10 minutes:
 *  - marks planning-calendar rows Published once their post shows up in the live data (and notes rows that never went out)
 *  - adds an "Idea" row to the planning calendar two weeks before each festival
 *  - emails last month's report on the 1st (10 am India time), a digest on Mondays (9 am) and new alerts (9 am to 7 pm)
 * Emails only go to the people listed under Settings > Automations, each choosing which ones they get.
 * Settings and the send log live in MongoDB when configured, else in data/automations.json (git-ignored).
 */
export interface AutoRecipient {
  id: string;
  email: string;
  monthly: boolean;
  weekly: boolean;
  alerts: boolean;
}
export interface AutoConfig {
  recipients: AutoRecipient[];
  autoPublish: boolean;
  festivalIdeas: boolean;
  festivalCountries: string[];
}
export type MailKind = "monthly" | "weekly" | "alerts";
export interface AutoLogEntry {
  key: string;
  at: string;
  what: string;
  to: number;
  test?: boolean;
  skipped?: string;
}
interface Stored {
  config: AutoConfig;
  log: AutoLogEntry[];
  /** alert ids on the list at the last check, and when each was last emailed */
  alerts: { active: string[]; sent: Record<string, string> };
  /** festivals already given an idea row (so a row the team deletes is not added again) */
  drafted: string[];
  /** plan rows already reported as not posted */
  missed: string[];
}

export const MAX_RECIPIENTS = 20;
export const MONTHLY_HOUR = 10;
export const WEEKLY_HOUR = 9;
export const ALERT_HOURS: [number, number] = [9, 19];
/** festivals this many days ahead get an idea row; it is dated LEAD days before the festival unless a posting date is set */
export const IDEA_DAYS = 14;
const LEAD = 2;
/** an alert that clears and comes back within this time is not emailed again */
const ALERT_COOLDOWN = 3 * 86_400_000;
/** rows older than this are left alone (history the team never updated) */
const PUBLISH_LOOKBACK = 45;

const DEFAULT_CONFIG: AutoConfig = { recipients: [], autoPublish: true, festivalIdeas: true, festivalCountries: ["IN"] };
const KEY = "automations";
const file = () => path.join(process.cwd(), "data", "automations.json");
export const baseUrl = () => (process.env.DASHBOARD_URL?.trim() || "https://social.tritorc.com").replace(/\/+$/, "");
export const mailReady = () => Boolean(process.env.BREVO_API_KEY?.trim());

export function cleanConfig(input: Partial<AutoConfig> | undefined): AutoConfig {
  const seen = new Set<string>();
  const recipients: AutoRecipient[] = [];
  for (const r of Array.isArray(input?.recipients) ? input.recipients : []) {
    const email = String(r?.email ?? "").trim().toLowerCase().slice(0, 200);
    if (!EMAIL_RE.test(email) || seen.has(email)) continue;
    seen.add(email);
    recipients.push({
      id: String(r?.id || "r" + Math.random().toString(36).slice(2, 8)).slice(0, 40),
      email,
      monthly: r?.monthly !== false,
      // the weekly digest and alert emails are switched off: only the monthly report is emailed (alerts stay on the dashboard)
      weekly: false,
      alerts: false,
    });
    if (recipients.length >= MAX_RECIPIENTS) break;
  }
  const countries = Array.isArray(input?.festivalCountries) ? [...new Set(input.festivalCountries.map(String).filter((c) => c in COUNTRIES))] : DEFAULT_CONFIG.festivalCountries;
  return { recipients, autoPublish: input?.autoPublish !== false, festivalIdeas: input?.festivalIdeas !== false, festivalCountries: countries };
}

async function read(): Promise<Stored> {
  let v: Partial<Stored> | null = null;
  try {
    v = mongoConfigured() ? await readState<Stored>(KEY) : JSON.parse(fs.readFileSync(file(), "utf8"));
  } catch {
    v = null;
  }
  return {
    config: cleanConfig(v?.config ?? DEFAULT_CONFIG),
    log: Array.isArray(v?.log) ? v.log.slice(-200) : [],
    alerts: { active: Array.isArray(v?.alerts?.active) ? v.alerts.active : [], sent: v?.alerts?.sent && typeof v.alerts.sent === "object" ? v.alerts.sent : {} },
    drafted: Array.isArray(v?.drafted) ? v.drafted.slice(-500) : [],
    missed: Array.isArray(v?.missed) ? v.missed.slice(-500) : [],
  };
}
async function write(s: Stored) {
  if (mongoConfigured()) return writeState(KEY, s);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  fs.renameSync(tmp, file());
}
/** Saves what a job changed without undoing settings someone saved while it ran. */
async function saveJob(s: Stored) {
  const latest = await read();
  const log = new Map<string, AutoLogEntry>();
  for (const l of [...latest.log, ...s.log]) log.set(`${l.key}|${l.at}`, l);
  await write({
    config: latest.config,
    log: [...log.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-200),
    alerts: s.alerts,
    drafted: [...new Set([...latest.drafted, ...s.drafted])].slice(-500),
    missed: [...new Set([...latest.missed, ...s.missed])].slice(-500),
  });
}

export const readAutomations = read;
export async function saveAutomationConfig(input: Partial<AutoConfig>): Promise<AutoConfig> {
  const s = await read();
  s.config = cleanConfig(input);
  await write(s);
  return s.config;
}

/* ------------------------------------------------------------------ dates (India time) */

const IST_MS = 5.5 * 3600_000;
function ist(now = Date.now()) {
  const d = new Date(now + IST_MS);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: d.getUTCDay(), dom: d.getUTCDate() };
}
const dayText = (day: string, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
/** "25-Dec-26", as the calendars write it */
const shortDate = (day: string) => dayText(day, { day: "numeric", month: "short", year: "2-digit" }).replace(/ /g, "-");
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const clip = (s: string, n = 70) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const text = (v: CalRecord[string] | undefined) => (Array.isArray(v) ? v.join(", ") : String(v ?? "")).trim();
const listOf = (v: CalRecord[string] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);
const mondayOf = (day: string, weekday: number) => shiftDay(day, -((weekday + 6) % 7));

/* ------------------------------------------------------------------ planned posts -> Published */

async function autoPublish(s: Stored, ds: Dataset, today: string, events: Omit<ActivityEvent, "id" | "at">[]) {
  const rows = await readCal("plan");
  const matches = matchPlans(rows, ds.posts, dataThrough(ds, today), today);
  const from = shiftDay(today, -PUBLISH_LOOKBACK);
  for (const r of rows) {
    const m = matches.get(r.id);
    const date = text(r.date);
    if (!m || m.linked || date < from) continue;
    const topic = clip(text(r.topic) || "Untitled post");
    if (m.done && text(r.status) !== "Published") {
      try {
        await updateCal("plan", r.id, { status: "Published", postIds: m.posts.map((p) => p.id) });
      } catch {
        continue; // deleted meanwhile
      }
      events.push({ kind: "published", text: `Marked Published: “${topic}” went out on ${[...new Set(m.posts.map((p) => p.platform))].join(" and ")}`, href: "/calendar" });
    } else if (m.missed && !s.missed.includes(r.id)) {
      s.missed.push(r.id);
      events.push({ kind: "missed", text: `No post found for “${topic}”, planned for ${dayText(date)} on ${listOf(r.platforms).join(", ")}`, href: "/calendar" });
    }
  }
}

/* ------------------------------------------------------------------ festivals */

interface Upcoming {
  id: string;
  date: string;
  name: string;
  country: string;
  note: string;
  postDate: string;
}
/** Festivals between two days for the chosen countries (public and restricted holidays) plus the team's own dates. */
async function upcomingFestivals(countries: string[], from: string, to: string): Promise<Upcoming[]> {
  const [feed, custom, postdates, hidden] = await Promise.all([countries.length ? festivalFeed(countries, from, to) : Promise.resolve([]), readCal("festival"), readCal("postdate"), readCal("hidden")]);
  const gone = new Set(hidden.map((h) => h.id));
  const override = new Map(postdates.map((r) => [r.id, text(r.postDate)]));
  const out: Upcoming[] = [];
  for (const f of feed) {
    if (f.kind === "o" || gone.has(`fest:${f.id}`)) continue;
    out.push({ id: f.id, date: f.date, name: f.name, country: COUNTRIES[f.country] ?? f.country, note: "", postDate: override.get(f.id) || shiftDay(f.date, -LEAD) });
  }
  for (const r of custom) {
    const date = text(r.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to || !text(r.name)) continue;
    out.push({ id: r.id, date, name: text(r.name), country: text(r.country), note: text(r.note), postDate: text(r.postDate) || shiftDay(date, -LEAD) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

async function festivalIdeas(s: Stored, today: string, events: Omit<ActivityEvent, "id" | "at">[]) {
  const [list, plan] = await Promise.all([upcomingFestivals(s.config.festivalCountries, today, shiftDay(today, IDEA_DAYS)), readCal("plan")]);
  const inPlan = new Set(plan.map((r) => text(r.source)));
  for (const f of list) {
    if (f.postDate < today || inPlan.has(`festival:${f.id}`) || s.drafted.includes(f.id)) continue;
    const where = f.country ? ` (${f.country})` : "";
    await createCal("plan", {
      date: f.postDate,
      topic: `${f.name}${where} post, festival on ${shortDate(f.date)}${f.note ? `: ${f.note}` : ""}`,
      format: "",
      platforms: [],
      status: "Idea",
      docLink: "",
      refLink: "",
      source: `festival:${f.id}`,
    });
    s.drafted.push(f.id);
    inPlan.add(`festival:${f.id}`);
    events.push({ kind: "festival", text: `Festival idea added: ${f.name}${where}, to post on ${dayText(f.postDate)}`, href: "/calendar" });
  }
}

/* ------------------------------------------------------------------ the emails */

export interface Mail {
  key: string;
  subject: string;
  html: string;
  /** false when there is nothing worth sending */
  worth: boolean;
  label: string;
}

/** Last month's report (all platforms, organic posts), as on the Reports page. */
export function monthlyMail(ds: Dataset, now = Date.now()): Mail {
  const [y, m] = ist(now).day.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 2, 1));
  const r = buildMonthReport(ds, reportBase(ds, DEFAULT_FILTERS, new Date(now)), from);
  return { key: `report:${from.toISOString().slice(0, 7)}`, subject: `TRITORC social media report · ${r.label}`, html: reportEmailHtml(reportEmailInput(r)), worth: r.inPeriod.length > 0, label: r.label };
}

/** The Monday digest: last week against the week before, plus what is planned and coming up this week. */
export async function weeklyMail(ds: Dataset, cfg: AutoConfig, now = Date.now()): Promise<Mail> {
  const t = ist(now);
  const mon = mondayOf(t.day, t.weekday);
  const [lastFrom, lastTo, prevFrom, prevTo] = [shiftDay(mon, -7), shiftDay(mon, -1), shiftDay(mon, -14), shiftDay(mon, -8)];
  const organic = ds.posts.filter((p) => !p.paid);
  const week = (a: string, b: string) => organic.filter((p) => postDay(p) >= a && postDay(p) <= b);
  const cur = week(lastFrom, lastTo);
  const prev = week(prevFrom, prevTo);
  const through = dataThrough(ds, t.day);
  const pct = (a: number | null, b: number | null) => (a != null && b ? ((a - b) / Math.abs(b)) * 100 : null);
  const at = (d: string) => new Date(`${d}T00:00:00Z`);
  const fi = indexFollowers(ds);
  const ids = ds.accounts.map((a) => a.id);
  const net = (a: string, b: string) => {
    const cov = followerCoverage(fi, ids, at(a), at(b));
    return cov.ids.length ? followersOn(fi, cov.ids, at(b)) - followersOn(fi, cov.ids, at(shiftDay(a, -1))) : null;
  };
  const netCur = net(lastFrom, lastTo);
  const eng = sum(cur, engagements);
  const imp = sumOrNull(cur, (p) => p.impressions);

  const platforms: DigestInput["platforms"] = [];
  const quiet: string[] = [];
  for (const p of PLATFORMS) {
    const all = organic.filter((x) => x.platform === p);
    if (!all.length) continue;
    const ps = cur.filter((x) => x.platform === p);
    if ((through[p] ?? "") < lastTo && !ps.length) {
      platforms.push({ name: p, posts: 0, eng: "", note: `no data after ${dayText(through[p] ?? lastFrom, { day: "numeric", month: "short" })} yet` });
      continue;
    }
    platforms.push({ name: p, posts: ps.length, eng: fmtNum(sum(ps, engagements)) });
    if (!ps.length) {
      const last = all.reduce((a, x) => (postDay(x) > a ? postDay(x) : a), "");
      quiet.push(`No ${p} post last week${last ? ` (the last one went out on ${dayText(last, { day: "numeric", month: "short" })})` : ""}.`);
    }
  }
  const top = [...cur].sort((a, b) => engagements(b) - engagements(a))[0];

  const [plan, fest] = await Promise.all([readCal("plan"), upcomingFestivals(cfg.festivalCountries, t.day, shiftDay(t.day, IDEA_DAYS))]);
  const planned = plan
    .filter((r) => text(r.date) >= mon && text(r.date) <= shiftDay(mon, 6) && text(r.status) !== "Published" && text(r.topic))
    .sort((a, b) => text(a.date).localeCompare(text(b.date)))
    .map((r) => ({ day: dayText(text(r.date)), topic: clip(text(r.topic), 120), platforms: listOf(r.platforms).join(", "), status: text(r.status) }));
  const matches = matchPlans(plan, ds.posts, through, t.day);
  const missed = plan
    .filter((r) => matches.get(r.id)?.missed && text(r.date) >= lastFrom && text(r.date) <= lastTo)
    .map((r) => ({ day: dayText(text(r.date)), topic: clip(text(r.topic) || "Untitled post", 120), platforms: listOf(r.platforms).join(", ") }));
  const sources = new Set(plan.map((r) => text(r.source)));
  const delayed = (await timingAlerts(ds, now).catch(() => [] as Alert[])).map((a) => ({ level: a.level, title: a.title, detail: a.detail, href: a.href ? `${baseUrl()}${a.href}` : "" }));

  const todo: DigestInput["todo"] = [];
  const li = through.LinkedIn;
  if (li && (Date.parse(t.day) - Date.parse(li)) / 86_400_000 > LINKEDIN_STALE_DAYS)
    todo.push({ text: `LinkedIn numbers stop on ${dayText(li, { day: "numeric", month: "short" })}. Upload the latest Page analytics export so LinkedIn counts in the next digest.`, href: `${baseUrl()}/settings`, cta: "Import it in Settings" });
  if (!planned.length) todo.push({ text: "Nothing is planned for this week.", href: `${baseUrl()}/calendar`, cta: "Open the planning calendar" });

  const weekLabel = `${dayText(lastFrom, { day: "numeric", month: "short" })} – ${dayText(lastTo, { day: "numeric", month: "short", year: "numeric" })}`;
  const input: DigestInput = {
    weekLabel,
    stats: [
      { label: "Posts published", value: fmtNum(cur.length), change: pct(cur.length, prev.length) },
      { label: "Engagements", value: fmtNum(eng), change: pct(eng, sum(prev, engagements)) },
      { label: "Impressions / views", value: fmtNum(imp), change: pct(imp, sumOrNull(prev, (p) => p.impressions)) },
      { label: "Net new followers", value: netCur == null ? "–" : `${netCur >= 0 ? "+" : ""}${fmtNum(netCur)}`, change: pct(netCur, net(prevFrom, prevTo)) },
    ],
    platforms,
    best: top && engagements(top) > 0 ? { caption: top.caption, meta: `${top.platform} · ${dayText(postDay(top), { day: "numeric", month: "short" })}`, eng: fmtNum(engagements(top)), url: top.url && top.url !== "#" ? top.url : "" } : null,
    quiet,
    planned,
    missed,
    delayed,
    festivals: fest.map((f) => ({ day: dayText(f.date), name: `${f.name}${f.country ? ` (${f.country})` : ""}`, inPlan: sources.has(`festival:${f.id}`) })),
    todo,
    baseUrl: baseUrl(),
  };
  return { key: `digest:${mon}`, subject: `Weekly digest · ${weekLabel}: ${cur.length} post${cur.length === 1 ? "" : "s"}, ${fmtNum(eng)} engagements`, html: digestEmailHtml(input), worth: true, label: weekLabel };
}

async function currentAlerts(ds: Dataset, now: number): Promise<Alert[]> {
  const [remote, timing] = await Promise.all([serverAlerts().catch(() => [] as Alert[]), timingAlerts(ds, now).catch(() => [] as Alert[])]);
  return [...buildAlerts(ds, now), ...remote, ...timing].sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1));
}
function alertMail(list: Alert[], test = false): Pick<Mail, "subject" | "html"> {
  const first = list[0]?.title ?? "Nothing needs attention";
  return {
    subject: `${test ? "[Test] " : ""}Dashboard alert: ${first}${list.length > 1 ? ` (+${list.length - 1} more)` : ""}`,
    html: alertEmailHtml(list, baseUrl(), test),
  };
}

const recipientsFor = (cfg: AutoConfig, kind: MailKind) => cfg.recipients.filter((r) => r[kind]).map((r) => r.email);

async function send(s: Stored, kind: MailKind, mail: Pick<Mail, "key" | "subject" | "html">, what: string, now: number): Promise<number> {
  const to = recipientsFor(s.config, kind);
  if (!to.length) return 0;
  await sendEmail({ to, subject: mail.subject, html: mail.html });
  s.log.push({ key: mail.key, at: new Date(now).toISOString(), what, to: to.length });
  await saveJob(s); // straight away, so a restart cannot send it twice
  return to.length;
}

/* ------------------------------------------------------------------ one check */

const g = globalThis as unknown as { __tritorcAuto?: boolean; __tritorcAutoBusy?: boolean };

/** Does whatever is due. Safe to call as often as you like: each email goes out once, each row is changed once. */
export async function runAutomations(now = Date.now()): Promise<void> {
  if (g.__tritorcAutoBusy) return;
  g.__tritorcAutoBusy = true;
  const events: Omit<ActivityEvent, "id" | "at">[] = [];
  try {
    const s = await read();
    const t = ist(now);
    const ds = await teamDataset();
    if (!ds) return;
    if (s.config.autoPublish) await autoPublish(s, ds, t.day, events).catch((e) => console.error("[automations] publish:", e instanceof Error ? e.message : e));
    if (s.config.festivalIdeas) await festivalIdeas(s, t.day, events).catch((e) => console.error("[automations] festivals:", e instanceof Error ? e.message : e));
    await saveJob(s);
    if (!mailReady()) return;
    const sentKey = (k: string) => s.log.some((l) => l.key === k && !l.test);

    // the 1st at 10 am (the 2nd and 3rd catch up after a restart or an outage)
    if (recipientsFor(s.config, "monthly").length && ((t.dom === 1 && t.hour >= MONTHLY_HOUR) || t.dom === 2 || t.dom === 3)) {
      const mail = monthlyMail(ds, now);
      if (!sentKey(mail.key)) {
        if (!mail.worth) {
          s.log.push({ key: mail.key, at: new Date(now).toISOString(), what: `Monthly report · ${mail.label}`, to: 0, skipped: "no posts that month" });
          await saveJob(s);
        } else {
          try {
            const n = await send(s, "monthly", mail, `Monthly report · ${mail.label}`, now);
            events.push({ kind: "report", text: `Monthly report for ${mail.label} emailed to ${people(n)}`, href: "/reports" });
          } catch (e) {
            console.error("[automations] monthly report:", e instanceof Error ? e.message : e);
          }
        }
      }
    }

    // Mondays at 9 am (Tuesday catches up)
    if (recipientsFor(s.config, "weekly").length && ((t.weekday === 1 && t.hour >= WEEKLY_HOUR) || t.weekday === 2)) {
      const key = `digest:${mondayOf(t.day, t.weekday)}`;
      if (!sentKey(key)) {
        try {
          const mail = await weeklyMail(ds, s.config, now);
          const n = await send(s, "weekly", mail, `Weekly digest · ${mail.label}`, now);
          events.push({ kind: "digest", text: `Weekly digest for ${mail.label} emailed to ${people(n)}`, href: "/overview" });
        } catch (e) {
          console.error("[automations] weekly digest:", e instanceof Error ? e.message : e);
        }
      }
    }

    // new alerts, in working hours only (the ones that appear overnight go out at 9)
    if (recipientsFor(s.config, "alerts").length && t.hour >= ALERT_HOURS[0] && t.hour < ALERT_HOURS[1]) {
      const list = await currentAlerts(ds, now);
      const fresh = list.filter((a) => !s.alerts.active.includes(a.id) && !(s.alerts.sent[a.id] && now - Date.parse(s.alerts.sent[a.id]) < ALERT_COOLDOWN));
      let ok = true;
      if (fresh.length) {
        try {
          const n = await send(s, "alerts", { key: `alert:${fresh.map((a) => a.id).join(",")}`, ...alertMail(fresh) }, `Alert · ${clip(fresh[0].title, 60)}${fresh.length > 1 ? ` +${fresh.length - 1}` : ""}`, now);
          for (const a of fresh) s.alerts.sent[a.id] = new Date(now).toISOString();
          events.push({ kind: "alert", text: `Alert emailed to ${people(n)}: ${fresh[0].title}${fresh.length > 1 ? ` and ${fresh.length - 1} more` : ""}`, href: "/overview" });
        } catch (e) {
          ok = false; // tried again at the next check
          console.error("[automations] alerts:", e instanceof Error ? e.message : e);
        }
      }
      if (ok) {
        s.alerts.active = list.map((a) => a.id);
        for (const [id, when] of Object.entries(s.alerts.sent)) if (now - Date.parse(when) > 30 * 86_400_000) delete s.alerts.sent[id];
        await saveJob(s);
      }
    }
  } finally {
    g.__tritorcAutoBusy = false;
    await logActivity(...events);
  }
}

/* ------------------------------------------------------------------ for the Settings card */

const nextText = (day: string, hour: number) => `${dayText(day)}, ${hour % 12 === 0 ? 12 : hour % 12}:00 ${hour < 12 ? "am" : "pm"}`;
export async function automationState() {
  const s = await read();
  const t = ist();
  const [y, m] = t.day.split("-").map(Number);
  const nextMonthly = t.dom === 1 && t.hour < MONTHLY_HOUR ? t.day : new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const mon = mondayOf(t.day, t.weekday);
  const nextWeekly = t.weekday === 1 && t.hour < WEEKLY_HOUR ? t.day : shiftDay(mon, 7);
  return {
    config: s.config,
    recent: s.log.slice(-10).reverse(),
    next: { monthly: nextText(nextMonthly, MONTHLY_HOUR), weekly: nextText(nextWeekly, WEEKLY_HOUR) },
    mailReady: mailReady(),
  };
}

/** The email as it would go out now (for the preview links). */
export async function previewMail(kind: MailKind): Promise<Pick<Mail, "subject" | "html">> {
  const ds = await teamDataset();
  if (!ds) throw new Error("The dashboard data is not loaded yet");
  if (kind === "monthly") return monthlyMail(ds);
  if (kind === "weekly") return weeklyMail(ds, (await read()).config);
  return alertMail(await currentAlerts(ds, Date.now()), true);
}

/** A test of one email to the people who ticked it. */
export async function sendTestMail(kind: MailKind): Promise<number> {
  const s = await read();
  const to = recipientsFor(s.config, kind);
  const label = kind === "monthly" ? "Monthly report" : kind === "weekly" ? "Weekly digest" : "Alerts";
  if (!to.length) throw new Error(`Tick “${label}” for at least one person first`);
  const mail = await previewMail(kind);
  await sendEmail({ to, subject: mail.subject.startsWith("[Test]") ? mail.subject : `[Test] ${mail.subject}`, html: mail.html });
  const at = new Date().toISOString();
  s.log.push({ key: `test:${kind}:${at}`, at, what: `Test · ${label}`, to: to.length, test: true });
  await write(s);
  return to.length;
}

/** Checks every 10 minutes (once per server process). Failures are logged and never stop the server. */
export function startAutomations() {
  if (g.__tritorcAuto) return;
  g.__tritorcAuto = true;
  const tick = () => runAutomations().catch((e) => console.error("[automations] check failed:", e instanceof Error ? e.message : e));
  setTimeout(tick, 90_000);
  setInterval(tick, 10 * 60_000).unref?.();
}

/* ------------------------------------------------------------------ planning calendar, sent by hand */

export const CALENDAR_DAYS = [7, 14, 30, 60];
const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** What the planning calendar has planned from today for `days` days (rows marked Published or without a topic are left out). */
export async function calendarMail(days = 30, now = Date.now()): Promise<Pick<Mail, "subject" | "html"> & { posts: number }> {
  const from = ist(now).day;
  const to = shiftDay(from, Math.max(1, days) - 1);
  const rows = (await readCal("plan"))
    .filter((r) => text(r.date) >= from && text(r.date) <= to && text(r.status) !== "Published" && text(r.topic))
    .sort((a, b) => text(a.date).localeCompare(text(b.date)));
  // account ids on a row ("li-main") are shown by page name
  const names = new Map(((await teamDataset().catch(() => null))?.accounts ?? []).map((a) => [a.id, a.name]));
  const acct = (r: CalRecord) => listOf(r.accounts).map((id) => names.get(id) ?? id).join(", ");
  const range = `${dayText(from, { day: "numeric", month: "short" })} to ${dayText(to, { day: "numeric", month: "short", year: "numeric" })}`;
  const td = 'style="padding:9px 12px;border-bottom:1px solid #e5e7eb;vertical-align:top"';
  const body = rows
    .map((r) => {
      const doc = /^https?:\/\//i.test(text(r.docLink)) ? text(r.docLink) : "";
      return `<tr><td ${td}><b>${escHtml(dayText(text(r.date)))}</b></td><td ${td}>${escHtml(text(r.topic))}${doc ? ` <a href="${escHtml(doc)}" style="color:#2563eb">document</a>` : ""}</td><td ${td}>${escHtml(listOf(r.platforms).join(", ") || "-")}</td><td ${td}>${escHtml(acct(r) || "-")}</td><td ${td}>${escHtml(text(r.format) || "-")}</td><td ${td}>${escHtml(text(r.status) || "-")}</td></tr>`;
    })
    .join("");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111827;max-width:760px">
<h2 style="margin:0 0 4px;font-size:18px">Planning calendar: what is planned</h2>
<p style="margin:0 0 16px;color:#4b5563">${rows.length ? `${rows.length} post${rows.length === 1 ? "" : "s"} planned` : "Nothing planned"} for ${escHtml(range)} (posts already marked Published are left out).</p>
${rows.length ? `<table style="border-collapse:collapse;width:100%;font-size:14px"><thead><tr style="background:#f3f4f6;text-align:left"><th style="padding:8px 12px">Date</th><th style="padding:8px 12px">Post</th><th style="padding:8px 12px">Platform</th><th style="padding:8px 12px">Account</th><th style="padding:8px 12px">Format</th><th style="padding:8px 12px">Status</th></tr></thead><tbody>${body}</tbody></table>` : ""}
<p style="margin:18px 0 0"><a href="${baseUrl()}/calendar" style="color:#2563eb;font-weight:600">Open the planning calendar</a></p>
<p style="margin:12px 0 0;font-size:12px;color:#6b7280">Sent by hand from the TRITORC social dashboard (Settings, Automations) to the addresses on the automation list.</p></div>`;
  return { subject: `TRITORC planning calendar · ${rows.length} post${rows.length === 1 ? "" : "s"} planned, ${range}`, html, posts: rows.length };
}

/** Emails the planning calendar now to everyone on the automation list. */
export async function sendCalendarNow(days: number): Promise<{ to: number; posts: number }> {
  if (!CALENDAR_DAYS.includes(days)) throw new Error("Choose 7, 14, 30 or 60 days");
  const s = await read();
  const to = s.config.recipients.map((r) => r.email);
  if (!to.length) throw new Error("Add at least one address to the list first");
  const mail = await calendarMail(days);
  await sendEmail({ to, subject: mail.subject, html: mail.html });
  const at = new Date().toISOString();
  s.log.push({ key: `calendar:${at}`, at, what: `Planning calendar · next ${days} days · ${mail.posts} post${mail.posts === 1 ? "" : "s"}`, to: to.length });
  await write(s);
  return { to: to.length, posts: mail.posts };
}
