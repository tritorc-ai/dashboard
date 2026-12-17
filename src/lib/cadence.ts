import type { Alert } from "./alerts";

/** How often each kind of content should go out. A white paper is due once a quarter, the rest once a month or more. */
export interface CadenceRule {
  type: string;
  label: string;
  target: number;
  months: 1 | 3;
  /** older names for the same content type in the Content calendar */
  aliases?: string[];
}

export const CADENCE: CadenceRule[] = [
  { type: "Blog", label: "Blogs", target: 4, months: 1 },
  { type: "Newsletter", label: "Newsletters", target: 2, months: 1 },
  { type: "Webinar", label: "Webinars", target: 1, months: 1 },
  { type: "White paper", label: "White papers", target: 1, months: 3, aliases: ["Scientific paper"] },
];

/** One item published on the website's Knowledge Hub. */
export interface HubItem {
  type: string;
  title: string;
  /** YYYY-MM-DD, or "" when the page shows no date (webinar recordings) */
  date: string;
  url: string;
}

interface ContentRowLike {
  id: string;
  date?: unknown;
  type?: unknown;
  title?: unknown;
  status?: unknown;
  link?: unknown;
}

export type CadenceState = "done" | "ok" | "behind" | "late";

export interface CadenceRow {
  rule: CadenceRule;
  from: string;
  to: string;
  periodLabel: string;
  published: number;
  /** drafted or scheduled for a date still ahead in the period */
  planned: number;
  daysLeft: number;
  state: CadenceState;
  /** titles counted as published */
  titles: string[];
}

const DAY = 86_400_000;
const str = (v: unknown) => String(v ?? "");
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));

/** True when two titles are the same piece (the site title and the one typed into the calendar can differ a little). */
export function sameTitle(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / Math.min(x.size, y.size) >= 0.7;
}

export function periodOf(rule: CadenceRule, today: string): { from: string; to: string; label: string } {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const first = rule.months === 1 ? m : m - (m % 3);
  const from = new Date(Date.UTC(y, first, 1));
  const to = new Date(Date.UTC(y, first + rule.months, 0));
  const label =
    rule.months === 1
      ? from.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })
      : `${from.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })} – ${to.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}`;
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), label };
}

/** Where each content type stands against its target for the current month (or quarter). */
export function cadenceStatus(rows: ContentRowLike[], hub: HubItem[], today: string): CadenceRow[] {
  return CADENCE.map((rule) => {
    const { from, to, label } = periodOf(rule, today);
    const names = [rule.type, ...(rule.aliases ?? [])];
    const mine = rows.filter((r) => names.includes(str(r.type)) && str(r.date) >= from && str(r.date) <= to);
    const done = mine.filter((r) => str(r.status) === "Published");
    const titles = done.map((r) => str(r.title) || "Untitled");
    // items on the website that are not already in the calendar count too
    for (const h of hub) {
      if (h.type !== rule.type || !h.date || h.date < from || h.date > to) continue;
      const known = done.some((r) => sameTitle(str(r.title), h.title) || (h.url && str(r.link).includes(h.url.replace(/^https?:\/\/[^/]+/, ""))));
      if (!known) titles.push(h.title);
    }
    const planned = mine.filter((r) => !["Published", "Idea"].includes(str(r.status)) && str(r.date) >= today).length;
    const published = titles.length;
    const daysLeft = Math.max(0, Math.round((Date.parse(to) - Date.parse(today)) / DAY));
    const total = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
    const elapsed = (total - daysLeft) / total;
    let state: CadenceState = "ok";
    if (published >= rule.target) state = "done";
    else if (published + planned < rule.target) {
      if (daysLeft <= (rule.months === 1 ? 7 : 21)) state = "late";
      else if (elapsed >= (rule.months === 1 ? 0.5 : 0.66)) state = "behind";
    }
    return { rule, from, to, periodLabel: label, published, planned, daysLeft, state, titles };
  });
}

const when = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const per = (r: CadenceRule) => (r.months === 1 ? "this month" : "this quarter");

/** "Needs attention" entries for content that is behind its target or past its date. */
export function contentAlerts(rows: ContentRowLike[], hub: HubItem[], today: string): Alert[] {
  const out: Alert[] = [];
  for (const c of cadenceStatus(rows, hub, today)) {
    if (c.state !== "behind" && c.state !== "late") continue;
    const short = c.rule.target - c.published;
    const ahead = c.planned ? `${c.planned} more ${c.planned === 1 ? "is" : "are"} planned, ` : "";
    out.push({
      id: `cadence-${c.rule.type}-${c.from}`,
      level: c.state === "late" ? "bad" : "warn",
      title: `${c.rule.label}: ${c.published} of ${c.rule.target} published ${per(c.rule)}`,
      detail: `${ahead}${short - c.planned} still to schedule to reach the target, ${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"} left in ${c.periodLabel}.`,
      href: "/content",
    });
  }
  // planned for a date that has passed and not published yet
  for (const r of rows) {
    const date = str(r.date);
    const status = str(r.status);
    if (!date || date >= today || ["Published", "Idea"].includes(status) || !str(r.title).trim()) continue;
    const late = Math.round((Date.parse(today) - Date.parse(date)) / DAY);
    if (late > 30) continue;
    out.push({
      id: `late-content-${r.id}`,
      level: late > 7 ? "bad" : "warn",
      title: `${str(r.type) || "Content"} delayed: “${str(r.title).slice(0, 90)}”`,
      detail: `Planned for ${when(date)} (${late} day${late === 1 ? "" : "s"} ago) and still ${status || "not published"}. Publish it, or move the date.`,
      href: "/content",
    });
  }
  return out;
}
