import fs from "node:fs";
import path from "node:path";
import { mongoConfigured, pushState, readState } from "./mongo";

/**
 * What the dashboard did by itself, or what another tool did through it: planned posts marked Published, festival ideas
 * added, emails sent, rows sent over by the Content Engine. Shown under the bell in the header.
 * Titles and counts only: never an email address or anything about a customer.
 * Kept in MongoDB when configured (shared by the team), else in data/activity.json (git-ignored).
 */
export type ActivityKind = "published" | "missed" | "festival" | "report" | "digest" | "alert" | "reminder" | "plan";
export interface ActivityEvent {
  id: string;
  at: string;
  kind: ActivityKind;
  text: string;
  /** page of the dashboard the event is about */
  href?: string;
}

const KEY = "activity";
const MAX = 200;
const file = () => path.join(process.cwd(), "data", "activity.json");

function readFile(): ActivityEvent[] {
  try {
    const v = JSON.parse(fs.readFileSync(file(), "utf8"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Never throws: a failed write is logged and the job that called it carries on. */
export async function logActivity(...events: Omit<ActivityEvent, "id" | "at">[]): Promise<void> {
  if (!events.length) return;
  const at = new Date().toISOString();
  const items: ActivityEvent[] = events.map((e, i) => ({
    id: `a${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 6)}`,
    at,
    kind: e.kind,
    text: e.text.replace(/\s+/g, " ").trim().slice(0, 300),
    ...(e.href ? { href: e.href } : {}),
  }));
  try {
    if (mongoConfigured()) return await pushState(KEY, items, MAX);
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = file() + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify([...readFile(), ...items].slice(-MAX), null, 2), "utf8");
    fs.renameSync(tmp, file());
  } catch (e) {
    console.error("[activity] could not save:", e instanceof Error ? e.message : e);
  }
}

/** Newest first. */
export async function readActivity(limit = 40): Promise<ActivityEvent[]> {
  try {
    const list = mongoConfigured() ? await readState<ActivityEvent[]>(KEY) : readFile();
    return (Array.isArray(list) ? list : []).slice(-limit).reverse();
  } catch {
    return [];
  }
}
