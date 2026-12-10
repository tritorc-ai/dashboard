import fs from "node:fs";
import path from "node:path";
import { CAL_FIELDS, type CalKind, type CalRecord } from "../cal";
import { mongoConfigured, readState, writeState } from "./mongo";

/** One list per calendar kind: MongoDB when configured (shared by the team), else a file in data/. Never throws on reads. */
const file = (kind: CalKind) => path.join(process.cwd(), "data", `cal-${kind}.json`);

export async function readCal(kind: CalKind): Promise<CalRecord[]> {
  try {
    if (mongoConfigured()) {
      const v = await readState<CalRecord[]>(`cal_${kind}`);
      return Array.isArray(v) ? v : [];
    }
    const v = JSON.parse(fs.readFileSync(file(kind), "utf8"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

async function writeCal(kind: CalKind, list: CalRecord[]) {
  if (mongoConfigured()) return writeState(`cal_${kind}`, list);
  fs.mkdirSync(path.dirname(file(kind)), { recursive: true });
  const tmp = file(kind) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
  fs.renameSync(tmp, file(kind));
}

const text = (v: unknown, max = 600) => String(v ?? "").slice(0, max);
function pick(kind: CalKind, input: Record<string, unknown>, into: Record<string, string | string[]>, onlyPresent = false) {
  for (const f of CAL_FIELDS[kind]) {
    if (onlyPresent && !(f in input)) continue;
    const v = input[f];
    into[f] = Array.isArray(v) ? v.slice(0, 12).map((x) => text(x, 60)) : text(v, f === "notes" || f === "topic" || f === "title" ? 2000 : 400);
  }
}

export async function createCal(kind: CalKind, input: Record<string, unknown>): Promise<CalRecord> {
  const list = await readCal(kind);
  // hidden items and posting dates are keyed by the item they belong to, so saving twice replaces the first
  const id = (kind === "hidden" || kind === "postdate" || kind === "emailstage") && input.id ? text(input.id, 200) : "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const row: CalRecord = { id };
  pick(kind, input, row);
  await writeCal(kind, [...list.filter((r) => r.id !== id), row]);
  return row;
}

export async function updateCal(kind: CalKind, id: string, patch: Record<string, unknown>): Promise<CalRecord> {
  const list = await readCal(kind);
  const row = list.find((r) => r.id === id);
  if (!row) throw new Error("Row not found");
  pick(kind, patch, row, true);
  await writeCal(kind, list);
  return row;
}

export async function deleteCal(kind: CalKind, id: string): Promise<boolean> {
  const list = await readCal(kind);
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return false;
  await writeCal(kind, next);
  return true;
}
