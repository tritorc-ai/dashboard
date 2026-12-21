import fs from "node:fs";
import path from "node:path";
import { DEFAULT_RAMP, DEFAULT_THRESHOLDS, THRESHOLD_FIELDS, type GateDecision, type ManualRecord, type RampStage, type Thresholds } from "../brevo-readiness-types";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Settings and records of the Brevo readiness section: thresholds, the warm-up ramp plan, manual confirmations
 * ("DMARC alignment verified by a test header" and so on) and the launch-gate decisions.
 * Kept in MongoDB when MONGODB_URI is set (the whole team sees the same), otherwise in data/brevo-readiness.json,
 * which is git-ignored with the rest of data/. The app only knows the signed-in role (the x-tritorc-role header), so
 * "who" is the role, with the time.
 */
const FILE = path.join(process.cwd(), "data", "brevo-readiness.json");
const KEY = "brevo_readiness";

export interface ManualLogEntry {
  id: string;
  confirmed: boolean;
  by: string;
  at: string;
  note?: string;
}
export interface ReadinessStore {
  thresholds: Thresholds;
  ramp: RampStage[];
  /** counts changes to the thresholds and ramp, so a decision can be traced to the rules in force */
  settingsVersion: number;
  settingsBy?: string;
  settingsAt?: string;
  manual: Record<string, ManualRecord>;
  manualLog: ManualLogEntry[];
  gateLog: GateDecision[];
}

const blank = (): ReadinessStore => ({
  thresholds: { ...DEFAULT_THRESHOLDS },
  ramp: DEFAULT_RAMP.map((r) => ({ ...r })),
  settingsVersion: 1,
  manual: {},
  manualLog: [],
  gateLog: [],
});

/** What is stored, completed with defaults so an older file or a hand-edited one never breaks the page. */
function normalise(raw: unknown): ReadinessStore {
  const out = blank();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Partial<ReadinessStore>;
  if (r.thresholds && typeof r.thresholds === "object") {
    for (const f of THRESHOLD_FIELDS) {
      const v = (r.thresholds as unknown as Record<string, unknown>)[f.key];
      if (typeof v === "number" && Number.isFinite(v)) out.thresholds[f.key] = v;
    }
  }
  if (Array.isArray(r.ramp) && r.ramp.length && !validateRamp(r.ramp)) out.ramp = r.ramp;
  if (typeof r.settingsVersion === "number") out.settingsVersion = r.settingsVersion;
  if (typeof r.settingsBy === "string") out.settingsBy = r.settingsBy;
  if (typeof r.settingsAt === "string") out.settingsAt = r.settingsAt;
  if (r.manual && typeof r.manual === "object") out.manual = r.manual as Record<string, ManualRecord>;
  if (Array.isArray(r.manualLog)) out.manualLog = r.manualLog;
  if (Array.isArray(r.gateLog)) out.gateLog = r.gateLog;
  return out;
}

export async function readReadiness(): Promise<ReadinessStore> {
  try {
    if (mongoConfigured()) return normalise(await readState<ReadinessStore>(KEY));
    return normalise(JSON.parse(fs.readFileSync(FILE, "utf8")));
  } catch {
    return blank();
  }
}

async function write(s: ReadinessStore) {
  if (mongoConfigured()) return writeState(KEY, s);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2), "utf8");
  fs.renameSync(tmp, FILE);
}

/** Null when the plan is valid, otherwise the reason it is not. */
export function validateRamp(ramp: unknown): string | null {
  if (!Array.isArray(ramp) || ramp.length < 1 || ramp.length > 12) return "The ramp plan needs between 1 and 12 stages.";
  let prevTo = 0;
  for (let i = 0; i < ramp.length; i++) {
    const s = ramp[i] as Partial<RampStage>;
    if (!s || !Number.isInteger(s.from) || !Number.isInteger(s.to) || !Number.isInteger(s.max)) return `Stage ${i + 1}: use whole numbers.`;
    if (s.from !== prevTo + 1) return `Stage ${i + 1} must start on day ${prevTo + 1}.`;
    if ((s.to as number) < (s.from as number)) return `Stage ${i + 1} ends before it starts.`;
    if ((s.max as number) < 1 || (s.max as number) > 10_000_000) return `Stage ${i + 1}: the daily maximum must be between 1 and 10,000,000.`;
    prevTo = s.to as number;
  }
  if (prevTo !== 99999) return "The last stage must run onwards (to day 99999).";
  return null;
}

/** Null when the thresholds are valid, otherwise the reason. Warning levels must not exceed their critical levels. */
export function validateThresholds(t: unknown): string | null {
  if (!t || typeof t !== "object") return "Thresholds are missing.";
  const v = t as Record<string, unknown>;
  for (const f of THRESHOLD_FIELDS) {
    const x = v[f.key];
    if (typeof x !== "number" || !Number.isFinite(x)) return `${f.label}: enter a number.`;
    if (x < f.min || x > f.max) return `${f.label}: use a value from ${f.min} to ${f.max}.`;
  }
  const n = v as unknown as Thresholds;
  if (n.hardBounceWarn > n.hardBounceCritical) return "The hard bounce warning level cannot be above its pause level.";
  if (n.complaintWarn > n.complaintCritical) return "The complaint warning level cannot be above its critical level.";
  if (n.unsubWarn > n.unsubCritical) return "The unsubscribe warning level cannot be above its risk level.";
  if (!Number.isInteger(n.freqCap) || !Number.isInteger(n.minSample) || !Number.isInteger(n.brevoMaxAgeHours)) return "The frequency cap, smallest campaign and data age must be whole numbers.";
  return null;
}

export async function saveSettings(input: { thresholds?: unknown; ramp?: unknown; reset?: boolean }, by: string): Promise<ReadinessStore> {
  const s = await readReadiness();
  if (input.reset) {
    s.thresholds = { ...DEFAULT_THRESHOLDS };
    s.ramp = DEFAULT_RAMP.map((r) => ({ ...r }));
  } else {
    if (input.thresholds !== undefined) {
      const bad = validateThresholds(input.thresholds);
      if (bad) throw new Error(bad);
      const next = { ...DEFAULT_THRESHOLDS };
      for (const f of THRESHOLD_FIELDS) next[f.key] = (input.thresholds as Thresholds)[f.key];
      s.thresholds = next;
    }
    if (input.ramp !== undefined) {
      const bad = validateRamp(input.ramp);
      if (bad) throw new Error(bad);
      s.ramp = (input.ramp as RampStage[]).map((r) => ({ from: r.from, to: r.to, max: r.max }));
    }
  }
  s.settingsVersion += 1;
  s.settingsBy = by;
  s.settingsAt = new Date().toISOString();
  await write(s);
  return s;
}

/** Records or withdraws a manual confirmation, and keeps a log of both. */
export async function setManual(id: string, confirmed: boolean, by: string, note?: string): Promise<ReadinessStore> {
  const s = await readReadiness();
  const at = new Date().toISOString();
  const clean = note?.trim().slice(0, 300) || undefined;
  if (confirmed) s.manual[id] = { by, at, ...(clean ? { note: clean } : {}) };
  else delete s.manual[id];
  s.manualLog = [{ id, confirmed, by, at, ...(clean ? { note: clean } : {}) }, ...s.manualLog].slice(0, 300);
  await write(s);
  return s;
}

export async function addGateDecision(d: GateDecision): Promise<void> {
  const s = await readReadiness();
  s.gateLog = [d, ...s.gateLog].slice(0, 200);
  await write(s);
}
