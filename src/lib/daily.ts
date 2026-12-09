import type { Bucket } from "./metrics";
import type { DailyPoint } from "./types";

/** Sum of one daily number over the days inside a chart bucket; null when no day in it reports that number. */
export function dailySumInBucket(points: DailyPoint[], b: Bucket, field: "reach" | "engagements" | "newFollowers"): number | null {
  const s = b.start.getTime();
  const e = b.end.getTime();
  let seen = false;
  let total = 0;
  for (const p of points) {
    const t = Date.parse(`${p.date}T00:00:00Z`);
    if (t < s || t > e) continue;
    const v = p[field];
    if (v != null) {
      seen = true;
      total += v;
    }
  }
  return seen ? total : null;
}
