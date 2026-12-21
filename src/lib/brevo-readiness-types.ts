/**
 * Types and constants shared by the Brevo readiness server code and the Brevo page. No Node imports here: the page
 * (a client component) imports this file at run time, the server modules import it too.
 */

/** PASS meets its rule. WARN is a non-blocking concern. FAIL breaks a rule. UNKNOWN: no evidence, stale data or never run
 *  (counts as not passed for mandatory checks). NA: does not apply, with the reason in the evidence. */
export type CheckStatus = "PASS" | "WARN" | "FAIL" | "UNKNOWN" | "NA";
export type StageId = "dom" | "snd" | "db" | "wu" | "cmp" | "dlv" | "rep";
export type CheckSource = "Brevo API" | "DNS" | "Brevo webhooks" | "Manual" | "Google Postmaster";
/** provider = a fact reported by the source named; calculation = TRITORC's own formula on provider data; manual = a person confirmed it */
export type CheckKind = "provider" | "calculation" | "manual";
export type Verdict = "NOT_READY" | "READY_WITH_WARNINGS" | "READY";

export const RULE_VERSION = "brevo-readiness-v1";

export const STAGES: { id: StageId; label: string; blurb: string }[] = [
  { id: "dom", label: "Domain", blurb: "Is the sending domain verified, authenticated and set up with SPF, DKIM and DMARC?" },
  { id: "snd", label: "Sender", blurb: "Is there an active sender on the domain, with a monitored reply address?" },
  { id: "db", label: "Database", blurb: "Are suppression, data quality and the legal basis of the contacts in order?" },
  { id: "wu", label: "Warm-up", blurb: "Does the sending volume follow the ramp plan, with healthy bounces and complaints?" },
  { id: "cmp", label: "Campaign", blurb: "Unsubscribe, frequency and the launch gate for upcoming campaigns." },
  { id: "dlv", label: "Delivery", blurb: "Hard bounces, complaints and unsubscribes of the last 30 days." },
  { id: "rep", label: "Reputation", blurb: "Gmail Postmaster data, blocklists and inbox placement tests." },
];
export const STAGE_NAME = Object.fromEntries(STAGES.map((s) => [s.id, s.label])) as Record<StageId, string>;

export interface ReadinessCheck {
  id: string;
  stage: StageId;
  label: string;
  status: CheckStatus;
  /** what was observed, with numbers */
  evidence: string;
  source: CheckSource;
  kind: CheckKind;
  owner: string;
  /** what to do when it is not PASS */
  remediation: string;
  /** mandatory: UNKNOWN and FAIL block launching */
  required: boolean;
  /** when the evidence was collected; null when there is none */
  checkedAt: string | null;
  /** set on checks a person confirms; the id to send to the confirm route */
  manualId?: string;
  confirmedBy?: string;
  confirmedAt?: string;
  note?: string;
}

export interface StageSummary {
  id: StageId;
  label: string;
  passed: number;
  /** checks that apply (everything except NA) */
  total: number;
  fail: number;
  warn: number;
  unknown: number;
  /** mandatory checks that FAIL or are UNKNOWN */
  blockers: number;
  /** worst status: FAIL, then UNKNOWN, then WARN; PASS only when every check passes; NA when none apply */
  status: CheckStatus;
}

export interface Blocker {
  id: string;
  stage: StageId;
  label: string;
  status: "FAIL" | "UNKNOWN";
  evidence: string;
  owner: string;
  remediation: string;
}

// ---------- settings ----------

export interface Thresholds {
  hardBounceWarn: number;
  hardBounceCritical: number;
  complaintWarn: number;
  complaintCritical: number;
  unsubWarn: number;
  unsubCritical: number;
  freqCap: number;
  spikePct: number;
  missingFieldWarnPct: number;
  minSample: number;
  brevoMaxAgeHours: number;
}
export const DEFAULT_THRESHOLDS: Thresholds = {
  hardBounceWarn: 1,
  hardBounceCritical: 2,
  complaintWarn: 0.1,
  complaintCritical: 0.3,
  unsubWarn: 0.5,
  unsubCritical: 1,
  freqCap: 4,
  spikePct: 50,
  missingFieldWarnPct: 10,
  minSample: 50,
  brevoMaxAgeHours: 24,
};
export const THRESHOLD_FIELDS: { key: keyof Thresholds; label: string; unit: string; step: number; min: number; max: number; hint: string }[] = [
  { key: "hardBounceWarn", label: "Hard bounce rate: warning", unit: "%", step: 0.1, min: 0, max: 10, hint: "Hard bounces divided by sent. Playbook target: below 1%." },
  { key: "hardBounceCritical", label: "Hard bounce rate: pause", unit: "%", step: 0.1, min: 0.1, max: 10, hint: "Pause the affected segment and clean the list. Playbook: 2% or more." },
  { key: "complaintWarn", label: "Complaint rate: warning", unit: "%", step: 0.01, min: 0, max: 1, hint: "Complaints divided by delivered (TRITORC internal formula, not Google's). Playbook: 0.10%." },
  { key: "complaintCritical", label: "Complaint rate: critical", unit: "%", step: 0.01, min: 0.01, max: 1, hint: "Playbook: 0.30% is critical." },
  { key: "unsubWarn", label: "Unsubscribe rate: warning", unit: "%", step: 0.1, min: 0, max: 5, hint: "Unsubscribes divided by delivered. Playbook: investigate above 0.5%." },
  { key: "unsubCritical", label: "Unsubscribe rate: risk", unit: "%", step: 0.1, min: 0.1, max: 5, hint: "Brevo treats rates above 1% as a potential account risk." },
  { key: "freqCap", label: "Marketing emails per list in 30 days", unit: "emails", step: 1, min: 1, max: 30, hint: "Playbook: no more than 4 marketing messages per contact in a rolling 30 days. Checked per list, as an upper bound." },
  { key: "spikePct", label: "Volume spike over plan", unit: "%", step: 1, min: 0, max: 500, hint: "A sending day is a spike when it exceeds the ramp plan by more than this." },
  { key: "missingFieldWarnPct", label: "Missing contact fields: warning", unit: "%", step: 1, min: 0, max: 50, hint: "Share of contacts missing country, industry or company. Twice this share is a failure." },
  { key: "minSample", label: "Smallest campaign judged", unit: "sent", step: 1, min: 0, max: 1000, hint: "Campaigns smaller than this are not flagged one by one: a single bounce would look like a huge rate." },
  { key: "brevoMaxAgeHours", label: "Brevo data counts as stale after", unit: "hours", step: 1, min: 1, max: 168, hint: "Older Brevo data turns its checks UNKNOWN instead of showing an old result." },
];

export interface RampStage {
  from: number;
  /** 99999 means "onwards" */
  to: number;
  max: number;
}
/** TRITORC's own plan, from the design preview. Not a limit set by Gmail, Outlook or Brevo. */
export const DEFAULT_RAMP: RampStage[] = [
  { from: 1, to: 7, max: 100 },
  { from: 8, to: 14, max: 250 },
  { from: 15, to: 28, max: 500 },
  { from: 29, to: 56, max: 1000 },
  { from: 57, to: 99999, max: 1500 },
];

/** Checks a person confirms. `validDays`: after that the confirmation lapses and the check goes back to UNKNOWN. */
export interface ManualDef {
  stage: StageId;
  label: string;
  /** the statement the person confirms */
  prompt: string;
  owner: string;
  validDays: number;
  required: boolean;
  remediation: string;
}
export const MANUAL_CHECKS: Record<string, ManualDef> = {
  "dom.align": {
    stage: "dom",
    label: "A test email passes DMARC, with alignment",
    prompt: "I sent a test email, read its original headers and saw dmarc=pass, with the DKIM or SPF domain matching the From domain.",
    owner: "IT",
    validDays: 180,
    required: true,
    remediation: "Send a test to Gmail and Outlook, open the original message and read Authentication-Results. A DNS record existing does not prove alignment.",
  },
  "snd.reply": {
    stage: "snd",
    label: "Reply-to address is monitored (a test reply arrived)",
    prompt: "I sent a test, replied to it and the reply reached a person.",
    owner: "Marketing Ops",
    validDays: 180,
    required: true,
    remediation: "Send a test, reply to it and confirm the reply reaches a person.",
  },
  "snd.purpose": {
    stage: "snd",
    label: "Each sender's purpose is approved",
    prompt: "The Marketing Manager agreed which sender is used for which kind of email.",
    owner: "Marketing Manager",
    validDays: 365,
    required: true,
    remediation: "Agree which sender is used for which email type.",
  },
  "db.legal": {
    stage: "db",
    label: "Legal basis reviewed for every country and source in use",
    prompt: "Legal or the privacy adviser reviewed the countries, contact sources and outreach model in use. No purchased or scraped lists.",
    owner: "Legal / privacy adviser",
    validDays: 365,
    required: true,
    remediation: "Confirm with the legal or privacy adviser before a new country, source or outreach model goes live.",
  },
  "wu.appr": {
    stage: "wu",
    label: "Current warm-up stage approved",
    prompt: "The Marketing Manager approved the current warm-up stage after its observation period.",
    owner: "Marketing Manager",
    validDays: 30,
    required: true,
    remediation: "Approve each stage after its observation period, when bounces and complaints are healthy.",
  },
  "cmp.unsub": {
    stage: "cmp",
    label: "Unsubscribe link and one-click unsubscribe header",
    prompt: "A test email shows a working unsubscribe link and the List-Unsubscribe and List-Unsubscribe-Post headers.",
    owner: "Marketing Ops",
    validDays: 365,
    required: true,
    remediation: "Turn on Brevo's unsubscribe footer and one-click headers, then check a test email's headers.",
  },
  "rep.bl": {
    stage: "rep",
    label: "Domain is on no blocklist",
    prompt: "I checked the sending domain on MXToolbox and it is on no blocklist.",
    owner: "IT",
    validDays: 7,
    required: true,
    remediation: "Check the domain on MXToolbox every week.",
  },
  "rep.seed": {
    stage: "rep",
    label: "Inbox placement test done",
    prompt: "I sent to seed inboxes (Gmail, Outlook, Yahoo) before a large launch and checked the folder each landed in.",
    owner: "Marketing Ops",
    validDays: 90,
    required: false,
    remediation: "Optional: send to seed inboxes before a large launch.",
  },
};
/** per-campaign confirmations on the launch gate */
export const GATE_MANUAL_RE = /^gate\.(\d{1,10})\.(qa|ok)$/;
/** the alignment test belongs to one domain: dom.align:<domain> */
export const DOMAIN_MANUAL_RE = /^(dom\.align|rep\.bl):([a-z0-9][a-z0-9.-]{1,251}[a-z0-9])$/;
/** the warm-up approval belongs to one domain and one stage: wu.appr:<domain>:<stage> */
export const WARMUP_MANUAL_RE = /^wu\.appr:([a-z0-9][a-z0-9.-]{1,251}[a-z0-9]):(\d{1,2})$/;
/** the domain a scoped confirmation names, if any */
export const manualDomain = (id: string): string | null => DOMAIN_MANUAL_RE.exec(id)?.[2] ?? WARMUP_MANUAL_RE.exec(id)?.[1] ?? null;
const SCOPED = new Set(["dom.align", "rep.bl", "wu.appr"]);
export const isManualId = (id: string) => (!SCOPED.has(id) && Object.hasOwn(MANUAL_CHECKS, id)) || GATE_MANUAL_RE.test(id) || DOMAIN_MANUAL_RE.test(id) || WARMUP_MANUAL_RE.test(id);

export interface ManualRecord {
  /** who, for display: "login (role)" when the sign-in is known, otherwise the role */
  by: string;
  role?: string;
  login?: string;
  name?: string;
  at: string;
  note?: string;
}

// ---------- DNS ----------

export interface DnsSpf {
  host: string;
  state: "ok" | "missing" | "multiple" | "error";
  error?: string;
  /** every SPF record found at the host */
  records: string[];
  /** terms of the (single) record */
  terms: string[];
  /** the all term, e.g. "~all" */
  all: string | null;
  /** DNS lookups the record needs, nested includes counted; null when it could not be counted */
  lookups: number | null;
  /** one line per domain looked up while counting */
  lookupTrail: string[];
  problems: string[];
}
export interface DnsDkimSelector {
  selector: string;
  host: string;
  /** Brevo's domain page names this selector; otherwise it is one of the common Brevo names */
  fromBrevo: boolean;
  found: boolean;
  kind: "CNAME" | "TXT" | null;
  /** CNAME target */
  target?: string;
  /** the target Brevo says the CNAME should have, and whether it matches */
  expectedTarget?: string;
  matchesBrevo?: boolean;
  /** RSA key size when the key could be read */
  keyBits?: number | null;
  error?: string;
  /** the lookup itself failed (timeout, server error), so a missing key is not proven */
  lookupFailed?: boolean;
}
export interface DnsDkim {
  state: "ok" | "missing" | "error";
  error?: string;
  selectors: DnsDkimSelector[];
}
export interface DnsDmarc {
  host: string;
  state: "ok" | "missing" | "multiple" | "error";
  error?: string;
  record: string | null;
  /** the domain the record came from when this domain has none of its own */
  inheritedFrom: string | null;
  policy: string | null;
  subdomainPolicy: string | null;
  pct: number | null;
  rua: string[];
  adkim: "r" | "s";
  aspf: "r" | "s";
  problems: string[];
}
export interface DnsReport {
  domain: string;
  checkedAt: string;
  resolver: string;
  spf: DnsSpf;
  dkim: DnsDkim;
  dmarc: DnsDmarc;
}

// ---------- the report ----------

export interface RateSet {
  campaigns: number;
  sent: number;
  delivered: number;
  hardBounces: number;
  softBounces: number;
  complaints: number;
  unsubscribes: number;
  uniqueClicks: number;
  /** percentages, null when the denominator is 0 */
  deliveryRate: number | null;
  hardBounceRate: number | null;
  softBounceRate: number | null;
  complaintRate: number | null;
  unsubscribeRate: number | null;
  uniqueClickRate: number | null;
}
export interface WorstCampaign {
  id: number;
  name: string;
  date: string;
  sent: number;
  hardBounceRate: number | null;
  complaintRate: number | null;
  unsubscribeRate: number | null;
  /** over a pause or warning threshold */
  flagged: boolean;
}
export interface DbHealth {
  contactsTotal: number;
  /** the contacts the numbers below are based on (Brevo's newest 1,000) */
  sampleSize: number;
  sampleBlocked: number;
  /** the attribute names found in the account for each field; null when the account has none, so the field is not checked */
  fields: { country: string | null; industry: string | null; company: string | null };
  missingCountry: number;
  missingIndustry: number;
  missingCompany: number;
  /** contacts missing at least one of the fields that exist in the account */
  missingAny: number;
  duplicates: number;
  blockedTotal: number;
  blockedByReason: { reason: string; count: number }[];
  lists: number;
}
export interface WarmupRow {
  date: string;
  day: number;
  sent: number;
  plan: number;
  hardBounces: number;
  complaints: number;
  delivered: number;
  partial?: boolean;
}
export interface WarmupReport {
  domain: string;
  firstSend: string;
  /** day number since the first send, today */
  day: number;
  stage: number;
  stageCount: number;
  cap: number;
  rows: WarmupRow[];
  lastDay: { date: string; sent: number; plan: number } | null;
  avg7: number;
  baseline: number | null;
  changePct: number | null;
  /** emails sent in the last 14 complete days; the bounce and complaint rates need a minimum of these */
  sent14: number;
  hardBounce14: number | null;
  complaint14: number | null;
  spikes: { date: string; sent: number; plan: number }[];
  healthy: boolean;
  healthReasons: string[];
  /** the domain's mandatory domain checks all pass (a stage may only advance with authentication passing) */
  authOk: boolean;
  next: { max: number; fromDay: number; daysToGo: number } | null;
  approvedBy?: string;
  approvedAt?: string;
}
export interface BrevoDnsRecord {
  name: string;
  type: string;
  host: string;
  expected: string;
  /** Brevo's own view of whether the record is published */
  brevoSeesIt: boolean | null;
}
export interface DomainCard {
  domain: string;
  verified: boolean;
  authenticated: boolean;
  provider: string;
  selected: boolean;
  records: BrevoDnsRecord[];
  recordsError?: string;
  dns: DnsReport | null;
  /** the SPF / lookup / DKIM / DMARC / alignment checks for this domain */
  checks: ReadinessCheck[];
}
export interface WebhookInfo {
  id: number;
  url: string;
  description: string;
  type: string;
  events: string[];
  batched: boolean;
  modifiedAt: string;
}
export interface WebhookAudit {
  state: "ok" | "error";
  error?: string;
  marketing: WebhookInfo[];
  transactional: WebhookInfo[];
  checkedAt: string;
}
export interface SourceStatus {
  id: string;
  name: string;
  state: "connected" | "partial" | "not connected";
  detail: string;
  needs: string;
}
export interface GateSummary {
  id: number;
  name: string;
  status: string;
  date: string;
  senderEmail: string;
  verdict: "BLOCKED" | "WARN" | "READY";
  blockers: number;
}
export interface GateDecision {
  at: string;
  campaignId: number;
  name: string;
  /** what the gate said when the decision was recorded */
  verdict: "BLOCKED" | "WARN" | "READY";
  how: "approve" | "override";
  reason: string;
  by: string;
  role?: string;
  login?: string;
  actorName?: string;
  rule: string;
  /** the thresholds and ramp plan version in force when the decision was recorded */
  settingsVersion?: number;
  /** ids of the mandatory checks that were not passing */
  blockedBy: string[];
}
export interface GateItem {
  id: string;
  label: string;
  status: CheckStatus;
  evidence: string;
  remediation: string;
  required: boolean;
  kind: CheckKind;
  manualId?: string;
  confirmedBy?: string;
  confirmedAt?: string;
}
export interface GateReport {
  campaign: {
    id: number;
    name: string;
    subject: string;
    status: string;
    date: string;
    sender: string;
    senderEmail: string;
    lists: { id: number; name: string; contacts: number }[];
    exclusionLists: string[];
    segments: number;
  };
  domain: string | null;
  verdict: "BLOCKED" | "WARN" | "READY";
  items: GateItem[];
  audienceUpperBound: number | null;
  cap: number | null;
  decisions: GateDecision[];
  ruleVersion: string;
}

export interface SettingsChange {
  at: string;
  by: string;
  version: number;
  /** one entry per value changed: what, from, to */
  changes: { key: string; from: string; to: string }[];
}

export interface ReadinessReport {
  /** false: no BREVO_API_KEY is set */
  configured: boolean;
  error?: string;
  generatedAt: string;
  ruleVersion: string;
  /** the signed-in role is allowed to confirm checks and change settings (viewers are not) */
  canEdit: boolean;
  /** an administrator (or local development): may change thresholds and override a blocked campaign */
  canAdmin: boolean;
  role: string;
  /** set when a refresh was asked for but not done (a viewer asked, or one ran less than a minute ago) */
  note?: string;
  brevoSyncedAt: string | null;
  brevoStale: boolean;
  brevoWarnings: string[];
  account: string;
  domain: string | null;
  /** how the domain was chosen */
  domainNote: string;
  domains: DomainCard[];
  verdict: Verdict;
  counts: { pass: number; warn: number; fail: number; unknown: number; na: number; blockers: number; blockersFail: number; blockersUnknown: number };
  stages: StageSummary[];
  blockers: Blocker[];
  checks: ReadinessCheck[];
  metrics: { domain30: RateSet; account30: RateSet; worst: WorstCampaign[]; database: DbHealth; lastSentCampaign: { id: number; name: string; date: string; senderEmail: string } | null };
  warmup: WarmupReport | null;
  webhooks: WebhookAudit | null;
  dedicatedIps: number | null;
  sources: SourceStatus[];
  settings: { thresholds: Thresholds; ramp: RampStage[]; version: number; updatedBy?: string; updatedAt?: string; history: SettingsChange[]; historyTotal: number };
  gates: GateSummary[];
  /** the newest decisions (gateLogTotal in all are kept) */
  gateLog: GateDecision[];
  gateLogTotal: number;
}

export const STATUS_LABEL: Record<CheckStatus, string> = { PASS: "Pass", WARN: "Warning", FAIL: "Fail", UNKNOWN: "Unknown", NA: "N/A" };
