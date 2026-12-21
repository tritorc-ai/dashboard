import fs from "node:fs";
import path from "node:path";
import { DEFAULT_RAMP, DEFAULT_THRESHOLDS, THRESHOLD_FIELDS, type GateDecision, type ManualRecord, type RampStage, type SettingsChange, type Thresholds } from "../brevo-readiness-types";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Settings and records of the Brevo readiness section: thresholds, the warm-up ramp plan, manual confirmations
 * ("DMARC alignment verified by a test header" and so on) and the launch-gate decisions.
 * Kept in MongoDB when MONGODB_URI is set (the whole team sees the same), otherwise in data/brevo-readiness.json,
 * which is git-ignored with the rest of data/.
 * "Who" is the sign-in login when nginx passes it (x-tritorc-user, with x-tritorc-name) plus the role (x-tritorc-role);
 * without those headers (local development) it is just "local".
 *
 * A missing file or document is an empty store. Anything else that goes wrong while reading (a corrupt file, a database
 * that does not answer) throws, and nothing is written: otherwise a failed read would be saved back as an empty store and
 * wipe the approvals, thresholds and decisions on file.
 */
const FILE = path.join(process.cwd(), "data", "brevo-readiness.json");
const KEY = "brevo_readiness";
/** the audit logs are kept long; they are never cut at a few hundred entries */
const LOG_CAP = 2000;

export interface Actor {
  /** for display: "login (role)", or the role alone */
  by: string;
  role: string;
  login?: string;
  name?: string;
}

export interface ManualLogEntry {
  id: string;
  confirmed: boolean;
  by: string;
  role?: string;
  login?: string;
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
  settingsHistory: SettingsChange[];
  manual: Record<string, ManualRecord>;
  manualLog: ManualLogEntry[];
  gateLog: GateDecision[];
}

const blank = (): ReadinessStore => ({
  thresholds: { ...DEFAULT_THRESHOLDS },
  ramp: DEFAULT_RAMP.map((r) => ({ ...r })),
  settingsVersion: 1,
  settingsHistory: [],
  manual: {},
  manualLog: [],
  gateLog: [],
});

/** What is stored, completed with defaults so an older file never breaks the page. Throws when the root is not an object. */
function normalise(raw: unknown): ReadinessStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("the stored records are not in the expected shape");
  const out = blank();
  const r = raw as Partial<ReadinessStore>;
  // stored thresholds that do not pass today's rules (hand-edited, say) are ignored in favour of the defaults
  if (r.thresholds && typeof r.thresholds === "object" && !validateThresholds(r.thresholds)) out.thresholds = { ...DEFAULT_THRESHOLDS, ...(r.thresholds as Thresholds) };
  if (Array.isArray(r.ramp) && r.ramp.length && !validateRamp(r.ramp)) out.ramp = r.ramp;
  if (typeof r.settingsVersion === "number") out.settingsVersion = r.settingsVersion;
  if (typeof r.settingsBy === "string") out.settingsBy = r.settingsBy;
  if (typeof r.settingsAt === "string") out.settingsAt = r.settingsAt;
  if (Array.isArray(r.settingsHistory)) out.settingsHistory = r.settingsHistory;
  if (r.manual && typeof r.manual === "object") out.manual = r.manual as Record<string, ManualRecord>;
  if (Array.isArray(r.manualLog)) out.manualLog = r.manualLog;
  if (Array.isArray(r.gateLog)) out.gateLog = r.gateLog;
  return out;
}

/** A readable reason that never carries a path, a connection string or a key. */
function reasonOf(e: unknown): string {
  if (e instanceof SyntaxError) return "the file is not valid JSON";
  const code = (e as { code?: string })?.code;
  if (code) return String(code);
  return e instanceof Error ? e.message.replace(/mongodb(\+srv)?:\/\/\S+/gi, "[database]").slice(0, 120) : "read error";
}

export class ReadinessStoreError extends Error {
  constructor(reason: string) {
    super(`The saved readiness records could not be read (${reason}). Nothing was changed; fix the problem and try again.`);
  }
}

export async function readReadiness(): Promise<ReadinessStore> {
  try {
    if (mongoConfigured()) {
      const doc = await readState<ReadinessStore>(KEY);
      return doc == null ? blank() : normalise(doc);
    }
    let text: string;
    try {
      text = fs.readFileSync(FILE, "utf8");
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return blank();
      throw e;
    }
    return normalise(JSON.parse(text));
  } catch (e) {
    throw new ReadinessStoreError(reasonOf(e));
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

/**
 * Null when the thresholds are valid, otherwise the reason. Each warning level must be below its critical level, and
 * every value stays within a realistic range, so a critical level of 100 cannot silence a failing check.
 */
export function validateThresholds(t: unknown): string | null {
  if (!t || typeof t !== "object") return "Thresholds are missing.";
  const v = t as Record<string, unknown>;
  for (const f of THRESHOLD_FIELDS) {
    const x = v[f.key];
    if (typeof x !== "number" || !Number.isFinite(x)) return `${f.label}: enter a number.`;
    if (x < f.min || x > f.max) return `${f.label}: use a value from ${f.min} to ${f.max}.`;
  }
  const n = v as unknown as Thresholds;
  if (n.hardBounceWarn >= n.hardBounceCritical) return "The hard bounce warning level must be below its pause level.";
  if (n.complaintWarn >= n.complaintCritical) return "The complaint warning level must be below its critical level.";
  if (n.unsubWarn >= n.unsubCritical) return "The unsubscribe warning level must be below its risk level.";
  if (!Number.isInteger(n.freqCap) || !Number.isInteger(n.minSample) || !Number.isInteger(n.brevoMaxAgeHours)) return "The frequency cap, smallest campaign and data age must be whole numbers.";
  return null;
}

const show = (v: unknown) => (typeof v === "object" ? JSON.stringify(v) : String(v));

export async function saveSettings(input: { thresholds?: unknown; ramp?: unknown; reset?: boolean }, who: Actor): Promise<ReadinessStore> {
  const s = await readReadiness();
  const changes: SettingsChange["changes"] = [];
  const before = { thresholds: { ...s.thresholds }, ramp: s.ramp.map((r) => ({ ...r })) };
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
  for (const f of THRESHOLD_FIELDS) if (before.thresholds[f.key] !== s.thresholds[f.key]) changes.push({ key: f.key, from: show(before.thresholds[f.key]), to: show(s.thresholds[f.key]) });
  if (JSON.stringify(before.ramp) !== JSON.stringify(s.ramp)) changes.push({ key: "ramp", from: show(before.ramp), to: show(s.ramp) });
  if (!changes.length) return s; // nothing changed: no new version, no log entry
  s.settingsVersion += 1;
  s.settingsBy = who.by;
  s.settingsAt = new Date().toISOString();
  s.settingsHistory = [{ at: s.settingsAt, by: who.by, version: s.settingsVersion, changes: input.reset ? [{ key: "reset", from: "", to: "defaults" }, ...changes] : changes }, ...s.settingsHistory].slice(0, LOG_CAP);
  await write(s);
  return s;
}

/** Records or withdraws a manual confirmation, and keeps a log of both. */
export async function setManual(id: string, confirmed: boolean, who: Actor, note?: string): Promise<ReadinessStore> {
  const s = await readReadiness();
  const at = new Date().toISOString();
  const clean = note?.trim().slice(0, 300) || undefined;
  const who2 = { by: who.by, role: who.role, ...(who.login ? { login: who.login } : {}), ...(who.name ? { name: who.name } : {}) };
  if (confirmed) s.manual[id] = { ...who2, at, ...(clean ? { note: clean } : {}) };
  else delete s.manual[id];
  s.manualLog = [{ id, confirmed, by: who.by, role: who.role, ...(who.login ? { login: who.login } : {}), at, ...(clean ? { note: clean } : {}) }, ...s.manualLog].slice(0, LOG_CAP);
  await write(s);
  return s;
}

/** Appends a launch decision, stamped with the settings version in force. */
export async function addGateDecision(d: GateDecision): Promise<GateDecision> {
  const s = await readReadiness();
  const full = { ...d, settingsVersion: s.settingsVersion };
  s.gateLog = [full, ...s.gateLog].slice(0, LOG_CAP);
  await write(s);
  return full;
}
