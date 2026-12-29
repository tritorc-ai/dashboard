/** Shared definitions for the calendars (planning, content, festivals) and the lists the admin keeps (media, hidden items). */
export type CalKind = "plan" | "content" | "festival" | "media" | "hidden" | "postdate" | "emailstage";

export interface CalRecord {
  id: string;
  [field: string]: string | string[];
}

/** Fields each list may hold; anything else sent by a client is dropped. */
export const CAL_FIELDS: Record<CalKind, string[]> = {
  // "source" marks a plan row created from another calendar (e.g. "festival:<id>"), so it is not added twice
  // "postIds" are the live posts the server matched to the row when it marked it Published (src/lib/plan-match.ts)
  // "accounts" are the dashboard account ids the post is for (li-main, li-ozat, …), so the Account filter shows only that page's plans
  plan: ["date", "topic", "format", "platforms", "accounts", "status", "docLink", "refLink", "source", "postIds"],
  content: ["date", "type", "title", "owner", "status", "link", "notes"],
  // "postDate" is the day to post for a festival; when empty it is the festival date minus the chosen lead time
  festival: ["date", "name", "country", "kind", "note", "postDate"],
  media: ["name"],
  hidden: ["label", "kind"],
  // posting dates changed by hand on public-holiday rows (which come from a feed); the row id is the festival id
  postdate: ["postDate"],
  // the funnel stage (TOFU / MOFU / BOFU) chosen by hand for a Brevo campaign; the row id is the campaign number
  emailstage: ["stage"],
};

export const isCalKind = (k: string): k is CalKind => k in CAL_FIELDS;

export const PLAN_STATUS = ["Idea", "Planned", "In design", "Scheduled", "Published"];
export const PLAN_FORMATS = ["Static", "Static / Photos", "Carousel", "Video", "Reel", "Short", "Infographic", "Case study", "Comparison static", "Poll", "Text post", "Article"];
export const CONTENT_TYPES = ["Blog", "Newsletter", "White paper", "Webinar", "Case study", "Scientific paper"];
export const CONTENT_STATUS = ["Idea", "Drafting", "In review", "Scheduled", "Published"];
/** Facebook and Instagram are planned together under one "Meta" sheet. */
export const META = ["Instagram", "Facebook"];
export const BASE_MEDIA = ["LinkedIn", "Instagram", "Facebook", "YouTube", "WhatsApp channel"];

export const COUNTRIES: Record<string, string> = {
  IN: "India", AE: "UAE", SA: "Saudi Arabia", QA: "Qatar", OM: "Oman", KW: "Kuwait", BH: "Bahrain",
  US: "United States", GB: "United Kingdom", NL: "Netherlands", PL: "Poland", DE: "Germany", BR: "Brazil", PE: "Peru",
  AU: "Australia", CA: "Canada", SG: "Singapore", ZA: "South Africa", EG: "Egypt", NG: "Nigeria",
};
export const DEFAULT_COUNTRIES = ["IN", "AE", "SA", "QA", "OM", "KW"];
