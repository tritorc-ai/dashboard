import type { Dataset, Platform, Post } from "./types";

/**
 * Links rows of the planning calendar to the posts that actually went out. No AI: same platform, published within a day
 * of the planned date; the closest day wins, then the caption sharing the most words with the topic. A post belongs to
 * one row at most. The server uses it to mark rows Published (and saves the post ids on the row); the calendar page uses
 * it to show a row's engagements and to flag planned posts that never went out.
 */

/** Planned platforms the dashboard has posts for. "Meta" on older rows means Instagram or Facebook. */
export const TRACKED: Record<string, Platform[]> = {
  LinkedIn: ["LinkedIn"],
  Instagram: ["Instagram"],
  Facebook: ["Facebook"],
  YouTube: ["YouTube"],
  Meta: ["Instagram", "Facebook"],
};
/** Rows meant to go out (ideas are not matched). */
const MATCHABLE = new Set(["", "Planned", "In design", "Scheduled", "Published"]);
/** A post up to this many days before or after the planned date counts. */
export const MATCH_WINDOW = 1;

type Cell = string | string[] | undefined;
export interface PlanRowLike {
  id: string;
  [field: string]: Cell;
}

export interface PlanMatch {
  /** one per tracked platform on the row: found, still possible ("open") or no longer possible ("missed") */
  slots: { platform: string; post: Post | null; state: "found" | "open" | "missed" }[];
  posts: Post[];
  /** every platform settled and at least one post found: the row can be marked Published */
  done: boolean;
  /** nothing went out and nothing can still turn up (rows already marked Published are never "missed") */
  missed: boolean;
  /** the post ids were saved on the row by the server */
  linked: boolean;
}

const DAY = 86_400_000;
const list = (v: Cell) => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);
const str = (v: Cell) => (Array.isArray(v) ? v.join(", ") : String(v ?? ""));
/** The day a post went out, as the calendar shows it. */
export const postDay = (p: Pick<Post, "publishedAt">) => p.publishedAt.slice(0, 10);
export const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);

const STOP = new Set(
  "about after again also been before being both could does each from have here into just like made make more most much need over post posts some such than that their them then there these they this those through very want were what when where which while will with would your tritorc".split(" "),
);
function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, " ")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

/** The last day each platform's posts are known for: the last sync for the live feeds, the newest export for LinkedIn. */
export function dataThrough(ds: Dataset, today: string): Partial<Record<Platform, string>> {
  const out: Partial<Record<Platform, string>> = {};
  const LIVE: [Platform, string][] = [
    ["Instagram", "instagram"],
    ["Facebook", "facebook"],
    ["YouTube", "youtube"],
  ];
  for (const [p, key] of LIVE) {
    const l = ds.live?.[key];
    if (l?.syncedAt && !l.error) out[p] = l.syncedAt.slice(0, 10) < today ? l.syncedAt.slice(0, 10) : today;
  }
  // exports (LinkedIn, or a live feed that is failing): as far as the follower history or the posts reach
  const platformOf = new Map(ds.accounts.map((a) => [a.id, a.platform]));
  const last: Partial<Record<Platform, string>> = {};
  const bump = (p: Platform | undefined, day: string) => {
    if (p && (!last[p] || day > last[p]!)) last[p] = day;
  };
  for (const f of ds.followers) bump(platformOf.get(f.accountId), f.date.slice(0, 10));
  for (const p of ds.posts) bump(p.platform, postDay(p));
  for (const p of Object.keys(last) as Platform[]) if (!out[p]) out[p] = last[p]! < today ? last[p] : today;
  return out;
}

/** Matches every row at once, so one post is never given to two rows. `today` is YYYY-MM-DD. */
export function matchPlans(rows: PlanRowLike[], posts: Post[], through: Partial<Record<Platform, string>>, today: string): Map<string, PlanMatch> {
  const out = new Map<string, PlanMatch>();
  const byId = new Map(posts.map((p) => [p.id, p]));
  const taken = new Set<string>();
  interface Slot {
    row: string;
    platform: string;
    accept: Platform[];
    date: string;
    topic: Set<string>;
    post: Post | null;
  }
  const slots: Slot[] = [];
  const published = new Set<string>();

  for (const r of rows) {
    const date = str(r.date);
    const status = str(r.status);
    const names = [...new Set(list(r.platforms).filter((p) => TRACKED[p]))];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !names.length || !MATCHABLE.has(status)) continue;
    // rows the server already linked keep their posts
    const ids = list(r.postIds);
    if (ids.length) {
      const found = ids.map((id) => byId.get(id)).filter((p): p is Post => !!p);
      for (const p of found) taken.add(p.id);
      out.set(r.id, {
        slots: names.map((n) => {
          const post = found.find((p) => TRACKED[n].includes(p.platform)) ?? null;
          return { platform: n, post, state: post ? "found" : "missed" };
        }),
        posts: found,
        done: true,
        missed: false,
        linked: true,
      });
      continue;
    }
    if (date > shiftDay(today, MATCH_WINDOW)) continue; // too far ahead for anything to have gone out
    if (status === "Published") published.add(r.id);
    const topic = words(str(r.topic));
    for (const n of names) slots.push({ row: r.id, platform: n, accept: TRACKED[n], date, topic, post: null });
  }

  // every possible (slot, post) pair, best first: same day beats a day off; shared words break ties
  const captionWords = new Map<string, Set<string>>();
  const pairs: { s: Slot; p: Post; score: number }[] = [];
  for (const s of slots) {
    for (const p of posts) {
      if (p.paid || taken.has(p.id) || !s.accept.includes(p.platform)) continue;
      const off = Math.abs(daysBetween(postDay(p), s.date));
      if (off > MATCH_WINDOW) continue;
      let shared = 0;
      if (s.topic.size) {
        let cw = captionWords.get(p.id);
        if (!cw) captionWords.set(p.id, (cw = words(p.caption)));
        for (const w of cw) if (s.topic.has(w)) shared++;
      }
      pairs.push({ s, p, score: (MATCH_WINDOW + 1 - off) * 100 + Math.min(shared, 9) * 10 });
    }
  }
  pairs.sort((a, b) => b.score - a.score || a.s.date.localeCompare(b.s.date));
  for (const { s, p } of pairs) {
    if (s.post || taken.has(p.id)) continue;
    s.post = p;
    taken.add(p.id);
  }

  const byRow = new Map<string, Slot[]>();
  for (const s of slots) byRow.set(s.row, [...(byRow.get(s.row) ?? []), s]);
  for (const [row, ss] of byRow) {
    // a day of grace after the window, for posts the feeds pick up late
    const settled = (s: Slot) => s.accept.every((p) => (through[p] ?? "") >= shiftDay(s.date, MATCH_WINDOW + 1));
    const res: PlanMatch["slots"] = ss.map((s) => ({ platform: s.platform, post: s.post, state: s.post ? "found" : settled(s) ? "missed" : "open" }));
    const found = res.flatMap((s) => (s.post ? [s.post] : []));
    out.set(row, {
      slots: res,
      posts: found,
      done: found.length > 0 && res.every((s) => s.state !== "open"),
      missed: !found.length && res.every((s) => s.state === "missed") && !published.has(row),
      linked: false,
    });
  }
  return out;
}
