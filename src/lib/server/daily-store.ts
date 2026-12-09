import fs from "node:fs";
import path from "node:path";
import type { DailyPoint } from "../types";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Daily account-level numbers (reach, engagements, new followers) for the live accounts. Meta only lets us look back about
 * a month, so every sync saves what it got (shared database when MONGODB_URI is set, otherwise data/daily-metrics.json) and
 * the history keeps growing past that window.
 */
const FILE = path.join(process.cwd(), "data", "daily-metrics.json");
const KEY = "daily_metrics";
const FIELDS = ["reach", "engagements", "newFollowers"] as const;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const valid = (p: unknown): p is DailyPoint =>
  !!p && typeof (p as DailyPoint).accountId === "string" && /^\d{4}-\d{2}-\d{2}$/.test((p as DailyPoint).date);
const key = (p: Pick<DailyPoint, "accountId" | "date">) => `${p.accountId}|${p.date}`;

export async function readDaily(): Promise<DailyPoint[]> {
  let list: unknown = null;
  if (mongoConfigured()) list = await readState<DailyPoint[]>(KEY);
  else {
    try {
      list = JSON.parse(fs.readFileSync(FILE, "utf8"));
    } catch {
      list = null;
    }
  }
  return Array.isArray(list)
    ? list.filter(valid).map((p) => ({ accountId: p.accountId, date: p.date, reach: num(p.reach), engagements: num(p.engagements), newFollowers: num(p.newFollowers) }))
    : [];
}

async function write(list: DailyPoint[]) {
  if (mongoConfigured()) return writeState(KEY, list);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list), "utf8");
  fs.renameSync(tmp, FILE);
}

/**
 * Saves the points from this sync (a number Meta reports now replaces the saved one for that day, a number it did not
 * report leaves the saved one alone) and returns every saved day. Never throws: if storage fails the dashboard keeps this sync's points.
 */
export async function mergeDaily(points: DailyPoint[]): Promise<DailyPoint[]> {
  try {
    const all = new Map((await readDaily()).map((p) => [key(p), p]));
    let changed = false;
    for (const p of points) {
      const old = all.get(key(p));
      const next: DailyPoint = old ? { ...old } : { accountId: p.accountId, date: p.date, reach: null, engagements: null, newFollowers: null };
      if (!old) changed = true;
      for (const f of FIELDS) {
        const v = num(p[f]);
        if (v != null && v !== next[f]) {
          next[f] = v;
          changed = true;
        }
      }
      all.set(key(p), next);
    }
    const out = [...all.values()].sort((a, b) => a.date.localeCompare(b.date) || a.accountId.localeCompare(b.accountId));
    if (changed) await write(out);
    return out;
  } catch (e) {
    console.error("Daily metrics not saved:", e instanceof Error ? e.message : e);
    return points;
  }
}
