import type { DbHealth } from "./brevo-readiness-types";

/** Types shared by the Brevo Contacts and Cohorts tabs and their server code. No Node imports. */

export type MissingField = "country" | "industry" | "company";

export interface ContactRow {
  id: number;
  /** masked ("j***@example.com") unless the caller may see addresses and asked for them */
  email: string;
  emailMasked: boolean;
  name: string;
  company: string;
  country: string;
  industry: string;
  lists: { id: number; name: string }[];
  folders: string[];
  /** Brevo's own blacklist flag for the email address */
  blocked: boolean;
  /** why Brevo blocked it, when the address is on Brevo's blocked list (first 2,000 entries) */
  blockReason: string;
  blockedAt: string;
  createdAt: string;
  modifiedAt: string;
  /** the fields missing among those the account has an attribute for */
  missing: MissingField[];
  /** another address in this result is the same once case, spaces and a +tag are ignored (flagged, never deleted) */
  duplicate: boolean;
}

export interface ContactsFilters {
  list?: number;
  folder?: number;
  blocked?: "yes" | "no";
  missing?: MissingField | "any";
  q?: string;
  /** created from / to, YYYY-MM-DD */
  from?: string;
  to?: string;
}

export interface ContactsPage {
  configured: boolean;
  error?: string;
  rows: ContactRow[];
  /** where to continue in Brevo's order; null when the end was reached */
  nextOffset: number | null;
  offset: number;
  size: number;
  /** contacts read from Brevo to build this page */
  scanned: number;
  /** the scan stopped at its limit before the page was full: continue with Next */
  scanCapped: boolean;
  /** exact number of matches when Brevo itself did all the filtering, otherwise null */
  total: number | null;
  /** one line on how the filters were applied */
  note: string;
  /** this caller may see full addresses (administrators and editors) */
  canReveal: boolean;
  /** this response carries full addresses */
  revealed: boolean;
  fields: { country: string | null; industry: string | null; company: string | null };
  summary: { contactsTotal: number; blockedTotal: number; blockedByReason: { reason: string; count: number }[]; lists: number; folders: number };
  lists: { id: number; name: string; folderId: number; contacts: number }[];
  folders: { id: number; name: string }[];
}

export interface ContactDetail {
  id: number;
  email: string;
  emailMasked: boolean;
  name: string;
  company: string;
  country: string;
  industry: string;
  lists: string[];
  blocked: boolean;
  blockReason: string;
  blockedAt: string;
  createdAt: string;
  modifiedAt: string;
  /** what Brevo recorded for this one contact; counts and dates only */
  events: { event: string; count: number; last: string }[];
  recentCampaigns: { id: number; name: string; sent: string }[];
}

// ---------- cohorts ----------

export type CohortVerdict = "healthy" | "watch" | "clean" | "unmailed" | "nodata" | "empty";

/** Data quality of one cohort, measured on its newest contacts on request. */
export interface CohortQuality {
  measuredAt: string;
  sample: number;
  of: number;
  fields: { country: string | null; industry: string | null; company: string | null };
  blockedShare: number | null;
  /** shares of the sample missing a field the account has (null: no such attribute) */
  missingCountry: number | null;
  missingIndustry: number | null;
  missingCompany: number | null;
  missingAny: number | null;
  /** of the sample, on Brevo's blocked list for a hard bounce */
  hardBouncedShare: number | null;
  duplicates: number;
  createdFrom: string;
  createdTo: string;
  modifiedLast: string;
}

export interface CohortRow {
  key: string;
  kind: "list" | "folder";
  id: number;
  name: string;
  /** folder name for a list; the lists inside for a folder */
  folder: string;
  listCount: number;
  contacts: number;
  shareOfBase: number | null;
  blocked: number;
  blockedShare: number | null;
  /** campaigns sent that targeted this cohort (alone or with other lists) */
  campaigns: number;
  /** campaigns sent to this cohort alone: only these can be attributed to it */
  soloCampaigns: number;
  sent: number;
  delivered: number;
  hardBounces: number;
  unsubscribes: number;
  complaints: number;
  lastSent: string;
  /** from the solo campaigns; null when too little was sent to judge */
  hardBounceRate: number | null;
  unsubscribeRate: number | null;
  complaintRate: number | null;
  quality: CohortQuality | null;
  verdict: CohortVerdict;
  reasons: string[];
}

export interface CohortsReport {
  configured: boolean;
  error?: string;
  generatedAt: string;
  brevoSyncedAt: string | null;
  group: "list" | "folder";
  rows: CohortRow[];
  health: DbHealth & { eligibleApprox: number; measuredCohorts: number };
  thresholds: { hardBounceWarn: number; hardBounceCritical: number; complaintWarn: number; complaintCritical: number; unsubWarn: number; unsubCritical: number; missingFieldWarnPct: number; minSample: number; blockedWatchShare: number; blockedCleanShare: number };
  canMeasure: boolean;
  /** what cannot be shown until Brevo's events reach this dashboard */
  needsEventFeed: string[];
}

export const BLOCKED_WATCH_SHARE = 10;
export const BLOCKED_CLEAN_SHARE = 25;

export const VERDICT_LABEL: Record<CohortVerdict, string> = {
  healthy: "Healthy",
  watch: "Watch",
  clean: "Clean before sending",
  unmailed: "Not mailed yet",
  nodata: "Not enough data",
  empty: "Empty list",
};
