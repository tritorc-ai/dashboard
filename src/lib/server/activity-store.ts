import fs from "node:fs";
import path from "node:path";
import { ACTIVITY_FIELDS, type ActivityRow } from "../activity";

/** Rows of the activity calendar. data/activity-calendar.json for now; the shared database replaces this module later. */
const FILE = path.join(process.cwd(), "data", "activity-calendar.json");

export function readActivity(): ActivityRow[] {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, "utf8")) as ActivityRow[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(list: ActivityRow[]) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
  fs.renameSync(tmp, FILE);
}

const clean = (v: unknown, max = 500) => String(v ?? "").slice(0, max);

export function createRow(input: Partial<ActivityRow>): ActivityRow {
  const row = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) } as ActivityRow;
  for (const f of ACTIVITY_FIELDS) row[f] = clean(input[f], f === "desc" ? 2000 : 200);
  write([...readActivity(), row]);
  return row;
}

export function updateRow(id: string, patch: Partial<ActivityRow>): ActivityRow {
  const list = readActivity();
  const row = list.find((r) => r.id === id);
  if (!row) throw new Error("Row not found");
  for (const f of ACTIVITY_FIELDS) if (f in patch) row[f] = clean(patch[f], f === "desc" ? 2000 : 200);
  write(list);
  return row;
}

export function deleteRow(id: string): boolean {
  const list = readActivity();
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return false;
  write(next);
  return true;
}

const sig = (r: Partial<ActivityRow>) => [r.date, r.desc, r.category].map((x) => String(x ?? "").trim().toLowerCase()).join("|");

/** Adds uploaded rows; a row with the same date, description and category already in the sheet is skipped. */
export function importRows(rows: Partial<ActivityRow>[]): { added: number; skipped: number } {
  const list = readActivity();
  const seen = new Set(list.map(sig));
  let added = 0;
  let skipped = 0;
  for (const input of rows) {
    if (seen.has(sig(input))) {
      skipped++;
      continue;
    }
    seen.add(sig(input));
    const row = { id: "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) } as ActivityRow;
    for (const f of ACTIVITY_FIELDS) row[f] = clean(input[f], f === "desc" ? 2000 : 200);
    list.push(row);
    added++;
  }
  if (added) write(list);
  return { added, skipped };
}

/** "Responsible" typed on an automatic (published post) row: post id -> name. */
const OVERRIDES = path.join(process.cwd(), "data", "activity-responsible.json");

export function readResponsible(): Record<string, string> {
  try {
    const o = JSON.parse(fs.readFileSync(OVERRIDES, "utf8"));
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

export function setResponsible(postId: string, name: string) {
  const o = readResponsible();
  const v = clean(name, 200).trim();
  if (v) o[postId] = v;
  else delete o[postId];
  fs.mkdirSync(path.dirname(OVERRIDES), { recursive: true });
  fs.writeFileSync(OVERRIDES, JSON.stringify(o, null, 2), "utf8");
}
