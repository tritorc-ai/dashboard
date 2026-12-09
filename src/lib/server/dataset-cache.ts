import fs from "node:fs";
import path from "node:path";
import { buildDataset } from "./build-dataset";
import type { Dataset } from "../types";

/**
 * Keeps the last built dataset in memory and on disk so a page never waits for the live APIs (about 20 seconds):
 * a stale copy is returned at once and refreshed in the background. After a restart the copy on disk is used.
 */
const FILE = path.join(process.cwd(), "data", "cache", "dataset-live.json");
const TTL_MS = 10 * 60 * 1000;

interface State {
  at: number;
  ds: Dataset | null;
  running: Promise<void> | null;
  loadedFile: boolean;
}
const g = globalThis as unknown as { __tritorcDataset?: State };
const state = (): State => (g.__tritorcDataset ??= { at: 0, ds: null, running: null, loadedFile: false });

function loadFile(s: State) {
  if (s.loadedFile) return;
  s.loadedFile = true;
  try {
    const ds = JSON.parse(fs.readFileSync(FILE, "utf8")) as Dataset;
    if (ds && Array.isArray(ds.posts)) s.ds = ds; // at stays 0: counts as stale, so a refresh follows
  } catch {
    /* no copy yet */
  }
}

function refresh(s: State, force: boolean): Promise<void> {
  s.running ??= (async () => {
    try {
      const ds = await buildDataset({ force });
      if (ds) {
        s.ds = ds;
        s.at = Date.now();
        try {
          fs.mkdirSync(path.dirname(FILE), { recursive: true });
          fs.writeFileSync(FILE + ".tmp", JSON.stringify(ds), "utf8");
          fs.renameSync(FILE + ".tmp", FILE);
        } catch {
          /* disk copy is only an optimisation */
        }
      }
    } finally {
      s.running = null;
    }
  })();
  return s.running;
}

/** `stale` is true when the copy returned is older than 10 minutes and a refresh is running in the background. */
export async function getDataset(force = false): Promise<{ ds: Dataset | null; stale: boolean }> {
  const s = state();
  loadFile(s);
  if (force) {
    await refresh(s, true);
    return { ds: s.ds, stale: false };
  }
  if (s.ds && Date.now() - s.at < TTL_MS) return { ds: s.ds, stale: false };
  if (s.ds) {
    void refresh(s, false).catch(() => {});
    return { ds: s.ds, stale: true };
  }
  await refresh(s, false);
  return { ds: s.ds, stale: false };
}

/** Called when the server starts so the first visitor finds the data ready. */
export function warmDataset() {
  const s = state();
  loadFile(s);
  void refresh(s, false).catch(() => {});
}
