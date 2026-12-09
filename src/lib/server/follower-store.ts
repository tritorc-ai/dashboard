import fs from "node:fs";
import path from "node:path";
import type { FollowerPoint } from "../types";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Follower history for the live accounts. YouTube and Meta only report today's follower count, so every sync saves one
 * point per account per day here (shared database when MONGODB_URI is set, otherwise data/follower-history.json).
 * The history then grows by itself and feeds the follower-growth chart and "Net new followers".
 */
const FILE = path.join(process.cwd(), "data", "follower-history.json");
const KEY = "follower_history";

const valid = (p: unknown): p is FollowerPoint =>
  !!p && typeof (p as FollowerPoint).accountId === "string" && /^\d{4}-\d{2}-\d{2}$/.test((p as FollowerPoint).date) && Number.isFinite((p as FollowerPoint).followers);

export async function readFollowerHistory(): Promise<FollowerPoint[]> {
  let list: unknown = null;
  if (mongoConfigured()) list = await readState<FollowerPoint[]>(KEY);
  else {
    try {
      list = JSON.parse(fs.readFileSync(FILE, "utf8"));
    } catch {
      list = null;
    }
  }
  return Array.isArray(list) ? list.filter(valid) : [];
}

async function write(list: FollowerPoint[]) {
  if (mongoConfigured()) return writeState(KEY, list);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list), "utf8");
  fs.renameSync(tmp, FILE);
}

const key = (p: FollowerPoint) => `${p.accountId}|${p.date}`;

/**
 * Saves today's live points (a later sync on the same day replaces the earlier one), fills days it has no record of from
 * `backfill` (never overwrites a saved day), and returns `current` plus every
 * saved day it does not already have. Never throws: if storage fails the dashboard keeps today's numbers.
 */
export async function mergeFollowerHistory(current: FollowerPoint[], livePoints: FollowerPoint[], backfill: FollowerPoint[] = []): Promise<FollowerPoint[]> {
  try {
    const hist = new Map((await readFollowerHistory()).map((p) => [key(p), p]));
    let changed = false;
    for (const p of livePoints) {
      if (hist.get(key(p))?.followers !== p.followers) {
        hist.set(key(p), { accountId: p.accountId, date: p.date, followers: p.followers });
        changed = true;
      }
    }
    for (const p of backfill) {
      if (!hist.has(key(p))) {
        hist.set(key(p), { accountId: p.accountId, date: p.date, followers: p.followers });
        changed = true;
      }
    }
    if (changed) await write([...hist.values()].sort((a, b) => a.date.localeCompare(b.date) || a.accountId.localeCompare(b.accountId)));
    const have = new Set(current.map(key));
    return [...current, ...[...hist.values()].filter((p) => !have.has(key(p)))].sort((a, b) => a.date.localeCompare(b.date));
  } catch (e) {
    console.error("Follower history not saved:", e instanceof Error ? e.message : e);
    return current;
  }
}
