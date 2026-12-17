import type { Alert } from "../alerts";
import type { Dataset } from "../types";
import { contentAlerts } from "../cadence";
import { dataThrough, matchPlans, shiftDay } from "../plan-match";
import { readCal } from "./cal-store";
import { hubItems } from "./knowledge-hub";

const IST_MS = 5.5 * 3600_000;
const when = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const text = (v: string | string[] | undefined) => (Array.isArray(v) ? v.join(", ") : String(v ?? "")).trim();

/** Social posts from the Planning calendar whose day has passed with nothing found on the platform. */
export async function delayedPostAlerts(ds: Dataset, today: string): Promise<Alert[]> {
  const plan = await readCal("plan");
  const matches = matchPlans(plan, ds.posts, dataThrough(ds, today), today);
  const from = shiftDay(today, -14);
  const out: Alert[] = [];
  for (const r of plan) {
    const date = text(r.date);
    if (!matches.get(r.id)?.missed || date < from || date >= today) continue;
    const late = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
    const where = text(r.platforms) || "its platform";
    out.push({
      id: `late-plan-${r.id}`,
      level: late > 3 ? "bad" : "warn",
      title: `Post delayed: “${(text(r.topic) || "Untitled post").slice(0, 90)}”`,
      detail: `Planned for ${when(date)} on ${where}, but no matching post has gone out (${late} day${late === 1 ? "" : "s"} ago). Post it, or move the date in the Planning calendar.`,
      href: "/calendar",
    });
  }
  return out;
}

/** Everything about content timing: delayed social posts, delayed blogs/newsletters/webinars/papers, and the monthly targets. */
export async function timingAlerts(ds: Dataset | null, now = Date.now()): Promise<Alert[]> {
  const today = new Date(now + IST_MS).toISOString().slice(0, 10);
  const [rows, hub] = await Promise.all([readCal("content"), hubItems()]);
  const out = contentAlerts(rows, hub.items, today);
  if (ds) out.push(...(await delayedPostAlerts(ds, today).catch(() => [])));
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1));
}
