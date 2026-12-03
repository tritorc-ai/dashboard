import fs from "node:fs";
import path from "node:path";
import { ACTIVITY_FIELDS, type ActivityRow } from "../activity";
import { getDb, mongoConfigured, readState, writeState } from "./mongo";

/**
 * Rows of the activity calendar. With the shared database connected each row is one document (collection activity_calendar),
 * so several people can edit at once. Without it (local use) they stay in data/activity-calendar.json as before.
 */
const FILE = path.join(process.cwd(), "data", "activity-calendar.json");
const COL = "activity_calendar";
type Doc = ActivityRow & { _id: string; createdAt: Date };
const col = async () => (await getDb()).collection<Doc>(COL);
const strip = ({ _id, createdAt, ...row }: Doc): ActivityRow => (void _id, void createdAt, row as ActivityRow);

function readFile(): ActivityRow[] {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, "utf8")) as ActivityRow[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function writeFile(list: ActivityRow[]) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
  fs.renameSync(tmp, FILE);
}

const clean = (v: unknown, max = 500) => String(v ?? "").slice(0, max);
const newId = (extra = 3) => "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 2 + extra);
const build = (input: Partial<ActivityRow>, id: string) => {
  const row = { id } as ActivityRow;
  for (const f of ACTIVITY_FIELDS) row[f] = clean(input[f], f === "desc" ? 2000 : 200);
  return row;
};

export async function readActivity(): Promise<ActivityRow[]> {
  if (!mongoConfigured()) return readFile();
  return (await (await col()).find({}).sort({ createdAt: 1 }).toArray()).map(strip);
}

export async function createRow(input: Partial<ActivityRow>): Promise<ActivityRow> {
  const row = build(input, newId());
  if (mongoConfigured()) await (await col()).insertOne({ ...row, _id: row.id, createdAt: new Date() });
  else writeFile([...readFile(), row]);
  return row;
}

export async function updateRow(id: string, patch: Partial<ActivityRow>): Promise<ActivityRow> {
  if (mongoConfigured()) {
    const set: Partial<ActivityRow> = {};
    for (const f of ACTIVITY_FIELDS) if (f in patch) set[f] = clean(patch[f], f === "desc" ? 2000 : 200);
    const doc = await (await col()).findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: "after" });
    if (!doc) throw new Error("Row not found");
    return strip(doc);
  }
  const list = readFile();
  const row = list.find((r) => r.id === id);
  if (!row) throw new Error("Row not found");
  for (const f of ACTIVITY_FIELDS) if (f in patch) row[f] = clean(patch[f], f === "desc" ? 2000 : 200);
  writeFile(list);
  return row;
}

export async function deleteRow(id: string): Promise<boolean> {
  if (mongoConfigured()) return ((await (await col()).deleteOne({ _id: id })).deletedCount ?? 0) > 0;
  const list = readFile();
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return false;
  writeFile(next);
  return true;
}

const sig = (r: Partial<ActivityRow>) => [r.date, r.desc, r.category].map((x) => String(x ?? "").trim().toLowerCase()).join("|");

/** Adds uploaded rows; a row with the same date, description and category already in the sheet is skipped. */
export async function importRows(rows: Partial<ActivityRow>[]): Promise<{ added: number; skipped: number }> {
  const existing = await readActivity();
  const seen = new Set(existing.map(sig));
  const fresh: ActivityRow[] = [];
  let skipped = 0;
  for (const input of rows) {
    if (seen.has(sig(input))) {
      skipped++;
      continue;
    }
    seen.add(sig(input));
    fresh.push(build(input, newId(4)));
  }
  if (fresh.length) {
    if (mongoConfigured()) {
      const now = Date.now();
      await (await col()).insertMany(fresh.map((r, i) => ({ ...r, _id: r.id, createdAt: new Date(now + i) })));
    } else writeFile([...existing, ...fresh]);
  }
  return { added: fresh.length, skipped };
}

/** "Responsible" typed on an automatic (published post) row: post id -> name. */
const OVERRIDES = path.join(process.cwd(), "data", "activity-responsible.json");
const RESP_KEY = "activity_responsible";

export async function readResponsible(): Promise<Record<string, string>> {
  if (mongoConfigured()) return (await readState<Record<string, string>>(RESP_KEY)) ?? {};
  try {
    const o = JSON.parse(fs.readFileSync(OVERRIDES, "utf8"));
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

export async function setResponsible(postId: string, name: string) {
  const o = await readResponsible();
  const v = clean(name, 200).trim();
  if (v) o[postId] = v;
  else delete o[postId];
  if (mongoConfigured()) return writeState(RESP_KEY, o);
  fs.mkdirSync(path.dirname(OVERRIDES), { recursive: true });
  fs.writeFileSync(OVERRIDES, JSON.stringify(o, null, 2), "utf8");
}
