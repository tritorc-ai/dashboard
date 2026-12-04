import fs from "node:fs";
import path from "node:path";
import { PLAN_FIELDS, PLAN_STATUSES, type BrevoPlanRow } from "../brevo-plan";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Rows of the Brevo planning calendar. Stored in the shared database when MONGODB_URI is set (so the whole team
 * sees the same sheet), otherwise in data/brevo-plan.json.
 */
const FILE = path.join(process.cwd(), "data", "brevo-plan.json");
const KEY = "brevo_plan";

export async function readPlan(): Promise<BrevoPlanRow[]> {
  if (mongoConfigured()) {
    const list = await readState<BrevoPlanRow[]>(KEY);
    return Array.isArray(list) ? list : [];
  }
  try {
    const list = JSON.parse(fs.readFileSync(FILE, "utf8")) as BrevoPlanRow[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function write(list: BrevoPlanRow[]) {
  if (mongoConfigured()) return writeState(KEY, list);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
  fs.renameSync(tmp, FILE);
}

const clean = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const max = (f: string) => (f === "notes" ? 2000 : f === "subject" || f === "name" ? 300 : 200);

export async function createPlanRow(input: Partial<BrevoPlanRow>): Promise<BrevoPlanRow> {
  const row = { id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) } as BrevoPlanRow;
  for (const f of PLAN_FIELDS) row[f] = clean(input[f], max(f));
  if (!row.status) row.status = PLAN_STATUSES[0];
  await write([...(await readPlan()), row]);
  return row;
}

export async function updatePlanRow(id: string, patch: Partial<BrevoPlanRow>): Promise<BrevoPlanRow> {
  const list = await readPlan();
  const row = list.find((r) => r.id === id);
  if (!row) throw new Error("Row not found");
  for (const f of PLAN_FIELDS) if (f in patch) row[f] = clean(patch[f], max(f));
  await write(list);
  return row;
}

export async function deletePlanRow(id: string): Promise<boolean> {
  const list = await readPlan();
  const next = list.filter((r) => r.id !== id);
  if (next.length === list.length) return false;
  await write(next);
  return true;
}
