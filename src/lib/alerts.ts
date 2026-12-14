import type { Dataset, Platform } from "./types";
import { sourceStatuses } from "./freshness";

/** Something the team should look at, shown at the top of the Overview. */
export interface Alert {
  id: string;
  level: "bad" | "warn";
  title: string;
  detail: string;
  /** where to go to deal with it */
  href?: string;
}

const DAY = 86_400_000;
const shortDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** No organic post on a platform for this many days is worth a nudge. */
export const POSTING_GAP_DAYS = 14;

/** Alerts that can be worked out from the dataset alone (see src/lib/server/alerts.ts for the ones that need the servers). */
export function buildAlerts(ds: Dataset, now: number): Alert[] {
  const out: Alert[] = [];
  const today = new Date(now).toISOString().slice(0, 10);
  const daysSince = (iso: string) => Math.floor((Date.parse(today) - Date.parse(iso.slice(0, 10))) / DAY);

  // 1. sources that are failing, or LinkedIn running behind its exports
  for (const s of sourceStatuses(ds, now)) {
    if (s.level === "bad") out.push({ id: `src-${s.key}`, level: "bad", title: `${s.label} is not syncing`, detail: s.detail ?? "The last sync failed.", href: "/settings" });
    else if (s.key === "linkedin" && s.level === "warn")
      out.push({ id: "src-linkedin", level: "warn", title: `LinkedIn data ends ${s.text.replace("to ", "")}`, detail: "Upload newer Page analytics exports so the numbers keep up.", href: "/settings" });
  }

  // 2. no new organic post for a while, per platform
  const last = new Map<Platform, string>();
  for (const p of ds.posts) if (!p.paid && (!last.has(p.platform) || p.publishedAt > last.get(p.platform)!)) last.set(p.platform, p.publishedAt);
  for (const [platform, at] of last) {
    const gap = daysSince(at);
    if (gap >= POSTING_GAP_DAYS) out.push({ id: `gap-${platform}`, level: "warn", title: `No ${platform} post for ${gap} days`, detail: `The last one went out on ${shortDay(at)}.`, href: `/posts?platform=${platform}` });
  }

  // 3. a page losing followers over the past week (only where the history is current)
  const byAccount = new Map<string, { date: string; followers: number }[]>();
  for (const f of ds.followers) {
    const list = byAccount.get(f.accountId) ?? [];
    list.push({ date: f.date, followers: f.followers });
    byAccount.set(f.accountId, list);
  }
  for (const a of ds.accounts) {
    const pts = (byAccount.get(a.id) ?? []).sort((x, y) => (x.date < y.date ? -1 : 1));
    const end = pts.at(-1);
    if (!end || daysSince(end.date) > 3) continue;
    const weekAgo = new Date(Date.parse(end.date) - 7 * DAY).toISOString().slice(0, 10);
    const start = [...pts].reverse().find((p) => p.date <= weekAgo);
    if (start && end.followers < start.followers)
      out.push({ id: `fol-${a.id}`, level: "warn", title: `${a.name} lost ${start.followers - end.followers} followers this week`, detail: `${start.followers.toLocaleString("en-IN")} on ${shortDay(start.date)}, ${end.followers.toLocaleString("en-IN")} on ${shortDay(end.date)}.`, href: "/platforms" });
  }

  // 4. daily engagements on the live accounts well below the week before
  if (ds.daily?.length) {
    const sumDays = (from: number, to: number) =>
      ds.daily!.filter((d) => d.date >= new Date(now - from * DAY).toISOString().slice(0, 10) && d.date <= new Date(now - to * DAY).toISOString().slice(0, 10)).reduce((s, d) => s + (d.engagements ?? 0), 0);
    const recent = sumDays(7, 1);
    const before = sumDays(14, 8);
    if (before >= 100 && recent < before * 0.5)
      out.push({ id: "eng-drop", level: "warn", title: `Engagements fell ${Math.round((1 - recent / before) * 100)}% week on week`, detail: `${recent.toLocaleString("en-IN")} in the last 7 days against ${before.toLocaleString("en-IN")} the week before (Instagram and Facebook accounts).`, href: "/insights" });
  }

  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1));
}
