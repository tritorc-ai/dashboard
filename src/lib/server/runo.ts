import fs from "node:fs";
import path from "node:path";

/**
 * Runo call logs, read-only. Needs RUNO_API_KEY in .env.local (made in Runo's admin web app).
 * Runo only hands out one finished day at a time (yesterday at the latest), so each past day is fetched once and kept in
 * data/cache/runo-calls.json; after that only new days are fetched. Customer phone numbers are masked before they leave the server.
 */

export interface RunoCall {
  /** epoch seconds the call started */
  t: number;
  /** talk time in seconds (0 = not connected) */
  d: number;
  type: "outgoing" | "incoming" | "missed" | "other";
  agent: string;
  /** last four digits only */
  who: string;
  name: string;
}
export interface RunoData {
  configured: boolean;
  syncedAt: string;
  from: string;
  to: string;
  /** days that Runo could not give (shown so a gap is not mistaken for a quiet day) */
  failedDays: string[];
  /** days still being read from Runo in the background */
  pending: number;
  calls: RunoCall[];
  /** latest day Runo can export */
  lastDay: string;
}

const BASE = "https://api.runo.in/v1";
const FILE = path.join(process.cwd(), "data", "cache", "runo-calls.json");
type Stored = { t: number; d: number; ty: string; a: string; p: string; n: string };
let days: Record<string, Stored[]> | null = null;

export const runoConfigured = () => !!process.env.RUNO_API_KEY?.trim();
const key = () => (process.env.RUNO_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");

function load(): Record<string, Stored[]> {
  if (days) return days;
  try {
    days = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    days = {};
  }
  return days!;
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + ".tmp", JSON.stringify(days));
    fs.renameSync(FILE + ".tmp", FILE);
  } catch {
    /* the cache is only a speed-up */
  }
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(new Date(`${s}T00:00:00Z`).getTime() + n * 864e5));
const yesterday = () => iso(new Date(Date.now() - 864e5 + 5.5 * 36e5)); // India date

async function fetchDay(date: string): Promise<Stored[]> {
  const out: Stored[] = [];
  for (let page = 1; page <= 50; page++) {
    const res = await fetch(`${BASE}/call/logs?date=${date}&pageNo=${page}`, { headers: { "Auth-Key": key() }, cache: "no-store", signal: AbortSignal.timeout(25000) });
    if (res.status === 401 || res.status === 403) throw new Error("Runo rejected the API key. Check RUNO_API_KEY.");
    if (!res.ok) throw new Error(`Runo answered ${res.status} for ${date}.`);
    const j = (await res.json()) as { data?: { data?: Record<string, unknown>[] } };
    const rows = j.data?.data ?? [];
    for (const r of rows) {
      out.push({
        t: Number(r.startTime ?? r.createdAt) || 0,
        d: Number(r.duration) || 0,
        ty: String(r.type ?? ""),
        a: String(r.calledBy ?? "").trim(),
        p: String(r.phoneNumber ?? ""),
        n: String(r.name ?? "").trim(),
      });
    }
    if (rows.length < 100) break;
  }
  return out;
}

// Runo allows 10 requests per 10 seconds, so past days are fetched one at a time in the background, newest first.
const queue: string[] = [];
const queued = new Set<string>();
const failedAt = new Map<string, number>();
/** when each recent day was last re-read: Runo can still adjust the last few days after they end */
const refreshedAt = new Map<string, number>();
/** the last 3 days are re-read hourly, days 4 to 14 once a day (calls recorded on an agent's phone can reach Runo late) */
const HOURLY_DAYS = 3;
const DAILY_DAYS = 14;
const HOUR = 60 * 60 * 1000;
let worker: Promise<void> | null = null;
let lastError = "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchDayRetry(date: string): Promise<Stored[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchDay(date);
    } catch (e) {
      if (attempt >= 3 || !(e instanceof Error) || !/429/.test(e.message)) throw e;
      await sleep(4000);
    }
  }
}

function startWorker() {
  worker ??= (async () => {
    const store = load();
    let sinceSave = 0;
    while (queue.length) {
      const d = queue.shift()!;
      queued.delete(d);
      try {
        const fresh = await fetchDayRetry(d);
        // a day that had calls does not become empty: treat that as a hiccup on Runo's side and keep what we had
        if (fresh.length || !store[d]?.length) store[d] = fresh;
        refreshedAt.set(d, Date.now());
        failedAt.delete(d);
        lastError = "";
      } catch (e) {
        failedAt.set(d, Date.now());
        lastError = e instanceof Error ? e.message : "Runo could not be read";
      }
      if (++sinceSave >= 10) {
        save();
        sinceSave = 0;
      }
      await sleep(1100);
    }
    save();
  })().finally(() => {
    worker = null;
  });
}

/** Calls between two dates (India dates, yyyy-mm-dd). Days not read yet are fetched in the background; `pending` says how many are still to come. */
export async function getRuno(from: string, to: string): Promise<RunoData> {
  if (!runoConfigured()) return { configured: false, syncedAt: "", from, to, failedDays: [], pending: 0, calls: [], lastDay: "" };
  const last = yesterday();
  const end = to > last ? last : to;
  const store = load();
  const missing: string[] = [];
  for (let d = from; d <= end; d = addDays(d, 1)) if (!store[d]) missing.push(d);
  // recent days are re-read now and then (the old copy stays on screen until the new one arrives)
  for (let i = 0; i < DAILY_DAYS; i++) {
    const d = addDays(last, -i);
    const every = i < HOURLY_DAYS ? HOUR : 24 * HOUR;
    if (d >= from && d <= end && store[d] && Date.now() - (refreshedAt.get(d) ?? 0) > every) missing.push(d);
  }
  // newest first; a day that failed is tried again after five minutes
  for (const d of missing.reverse()) {
    if (queued.has(d) || (failedAt.get(d) && Date.now() - failedAt.get(d)! < 5 * 60 * 1000)) continue;
    queue.push(d);
    queued.add(d);
  }
  if (queue.length) startWorker();
  // let the first few days land so a quick look is not empty
  if (missing.length) await Promise.race([worker ?? Promise.resolve(), sleep(4000)]);
  const calls: RunoCall[] = [];
  const failed: string[] = [];
  let pending = 0;
  for (let d = from; d <= end; d = addDays(d, 1)) {
    if (!store[d]) {
      if (failedAt.has(d) && !queued.has(d)) failed.push(d);
      else pending++;
      continue;
    }
    for (const r of store[d]) {
      // rows with no call type and no talk time are not calls: Runo's own screens leave them out
      if (!r.ty && !r.d) continue;
      const type = r.ty === "outgoing" || r.ty === "incoming" || r.ty === "missed" ? r.ty : "other";
      calls.push({ t: r.t, d: r.d, type, agent: r.a || "Unknown", who: r.p.replace(/\D/g, "").slice(-4), name: r.n });
    }
  }
  if (failed.length && failed.length === missing.length && lastError) throw new Error(lastError);
  return { configured: true, syncedAt: new Date().toISOString(), from, to: end, failedDays: failed, pending, calls, lastDay: last };
}
