import type { Dataset } from "./types";

/** How current each data source is, for the "Sources" list in the sidebar. */
export interface SourceStatus {
  key: string;
  label: string;
  /** short text, e.g. "to 12 Dec" or "2h ago" */
  text: string;
  /** longer explanation shown as a tooltip */
  detail?: string;
  level: "ok" | "warn" | "bad";
}

const DAY = 86_400_000;
const shortDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

const LIVE: [key: string, label: string][] = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["youtube", "YouTube"],
  ["ga4", "Website (GA4)"],
  ["leadDesk", "Lead Desk"],
];

/** LinkedIn data older than this many days is flagged: it only moves when someone uploads a new export. */
export const LINKEDIN_STALE_DAYS = 5;
const LIVE_STALE_HOURS = 6;

export function sourceStatuses(ds: Dataset, now: number): SourceStatus[] {
  const out: SourceStatus[] = [];
  const today = new Date(now).toISOString().slice(0, 10);

  // LinkedIn is exports only: its data ends on the last day of the newest export
  // pages listed from a typed follower total alone (no export, so no posts) don't decide how fresh LinkedIn is
  const li = ds.accounts.filter((a) => a.platform === "LinkedIn" && ds.posts.some((p) => p.accountId === a.id));
  if (li.length) {
    const lastFollow = new Map<string, string>();
    for (const f of ds.followers) if (!lastFollow.has(f.accountId) || f.date > lastFollow.get(f.accountId)!) lastFollow.set(f.accountId, f.date);
    const ends = li.map((a) => lastFollow.get(a.id)).filter((x): x is string => !!x);
    if (ends.length) {
      const oldest = ends.reduce((a, b) => (a < b ? a : b));
      const lastPost = ds.posts.filter((p) => p.platform === "LinkedIn").reduce((a, p) => (p.publishedAt > a ? p.publishedAt : a), "");
      const age = Math.round((Date.parse(today) - Date.parse(oldest)) / DAY);
      out.push({
        key: "linkedin",
        label: "LinkedIn",
        text: `to ${shortDay(oldest)}`,
        level: age > LINKEDIN_STALE_DAYS ? "warn" : "ok",
        detail: `From Page analytics exports: follower data ends ${shortDay(oldest)}${lastPost ? ` and the newest post is from ${shortDay(lastPost)}` : ""}. ${
          age > LINKEDIN_STALE_DAYS ? "Upload a newer export under Settings." : "LinkedIn’s own analytics run about two days behind."
        }`,
      });
    }
  }

  for (const [key, label] of LIVE) {
    const l = ds.live?.[key];
    if (!l) continue;
    if (l.error) {
      out.push({ key, label, text: "error", level: "bad", detail: l.error });
      continue;
    }
    if (!l.syncedAt) continue;
    const hours = (now - Date.parse(l.syncedAt)) / 3_600_000;
    const text = hours < 1 ? "just now" : hours < 24 ? `${Math.round(hours)}h ago` : `${Math.round(hours / 24)}d ago`;
    let detail = `Last synced ${new Date(l.syncedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`;
    if (key === "youtube") {
      const first = ds.followers.filter((f) => f.accountId === "yt-main").reduce((a, f) => (!a || f.date < a ? f.date : a), "");
      if (first) detail += ` Subscriber history starts ${shortDay(first)}.`;
    }
    out.push({ key, label, text, level: hours > LIVE_STALE_HOURS ? "warn" : "ok", detail });
  }
  return out;
}
