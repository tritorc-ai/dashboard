import type { Dataset, Platform, Post } from "./types";
import { PLATFORMS } from "./types";
import { addDays, startOfDay } from "./metrics";

export interface Filters {
  /** 0 = all data. For a custom range this is the number of days it spans. */
  days: number;
  /** Custom range, YYYY-MM-DD each ("" when a preset is used). Both are set together. */
  from: string;
  to: string;
  platform: Platform | "all";
  account: string; // "all" or account id
  campaign: string; // "all" | "none" | campaign id
  paid: "organic" | "paid" | "all";
}

export const DEFAULT_FILTERS: Filters = {
  days: 30,
  from: "",
  to: "",
  platform: "all",
  account: "all",
  campaign: "all",
  paid: "organic",
};

/** Quick picks next to the custom From / To dates (0 = all data). */
export const RANGE_OPTIONS = [
  { value: 7, label: "7D" },
  { value: 30, label: "30D" },
  { value: 90, label: "90D" },
  { value: 180, label: "6M" },
  { value: 365, label: "1Y" },
  { value: 0, label: "All" },
];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s: string) => ISO_DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function parseFilters(sp: URLSearchParams): Filters {
  const platform = sp.get("platform");
  const paid = sp.get("paid");
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const custom = validDay(from) && validDay(to) && from <= to;
  const raw = sp.get("days");
  const days = raw == null ? NaN : Number(raw);
  return {
    days: custom
      ? Math.min(3650, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1)
      : RANGE_OPTIONS.some((r) => r.value === days) ? days : DEFAULT_FILTERS.days,
    from: custom ? from : "",
    to: custom ? to : "",
    platform: PLATFORMS.includes(platform as Platform) ? (platform as Platform) : "all",
    account: sp.get("account") || "all",
    campaign: sp.get("campaign") || "all",
    paid: paid === "paid" || paid === "all" ? paid : "organic",
  };
}

/** Only non-default values are written to the URL so shared links stay short. */
export function filtersToParams(f: Filters, base?: URLSearchParams): URLSearchParams {
  const sp = new URLSearchParams(base);
  const set = (k: string, v: string, def: string) => (v === def ? sp.delete(k) : sp.set(k, v));
  if (f.from && f.to) {
    sp.set("from", f.from);
    sp.set("to", f.to);
    sp.delete("days");
  } else {
    sp.delete("from");
    sp.delete("to");
    set("days", String(f.days), String(DEFAULT_FILTERS.days));
  }
  set("platform", f.platform, "all");
  set("account", f.account, "all");
  set("campaign", f.campaign, "all");
  set("paid", f.paid, DEFAULT_FILTERS.paid);
  return sp;
}

export interface DateRange {
  from: Date;
  to: Date;
  prevFrom: Date;
  prevTo: Date;
  days: number;
}

/** Range ends on the most recent day that has data (yesterday or today). */
export function getRange(f: Filters, today: Date, earliest: Date): DateRange {
  const t = startOfDay(today);
  // a custom range keeps its own dates (an end date in the future is cut back to today)
  if (f.from && f.to) {
    const cFrom = startOfDay(new Date(`${f.from}T00:00:00Z`));
    const cTo = new Date(Math.min(startOfDay(new Date(`${f.to}T00:00:00Z`)).getTime(), t.getTime()));
    const n = Math.max(1, Math.round((cTo.getTime() - cFrom.getTime()) / 86400000) + 1);
    const prevTo = addDays(cFrom, -1);
    return { from: cFrom, to: cTo, prevFrom: addDays(prevTo, -(n - 1)), prevTo, days: n };
  }
  const to = t;
  const days = f.days || Math.round((to.getTime() - earliest.getTime()) / 86400000) + 1;
  const from = addDays(to, -(days - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  return { from, to, prevFrom, prevTo, days };
}

export function accountIdsFor(ds: Dataset, f: Filters): string[] {
  return ds.accounts
    .filter(
      (a) =>
        (f.platform === "all" || a.platform === f.platform) &&
        (f.account === "all" || a.id === f.account),
    )
    .map((a) => a.id);
}

export function matchesFilters(p: Post, f: Filters, accountIds: Set<string>): boolean {
  if (!accountIds.has(p.accountId)) return false;
  if (f.paid === "organic" && p.paid) return false;
  if (f.paid === "paid" && !p.paid) return false;
  if (f.campaign === "none" && p.campaignId) return false;
  if (f.campaign !== "all" && f.campaign !== "none" && p.campaignId !== f.campaign) return false;
  return true;
}

export function inRange(p: Post, from: Date, to: Date) {
  const t = new Date(p.publishedAt).getTime();
  return t >= from.getTime() && t < addDays(to, 1).getTime();
}

export const PLATFORM_COLOR: Record<Platform, string> = {
  LinkedIn: "var(--c-linkedin)",
  Instagram: "var(--c-instagram)",
  Facebook: "var(--c-facebook)",
  YouTube: "var(--c-youtube)",
};
