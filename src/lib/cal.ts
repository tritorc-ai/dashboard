/** Shared definitions for the calendars (planning, content, festivals) and the lists the admin keeps (media, hidden items). */
export type CalKind = "plan" | "content" | "festival" | "media" | "hidden";

export interface CalRecord {
  id: string;
  [field: string]: string | string[];
}

/** Fields each list may hold; anything else sent by a client is dropped. */
export const CAL_FIELDS: Record<CalKind, string[]> = {
  plan: ["date", "topic", "format", "platforms", "status", "docLink", "refLink"],
  content: ["date", "type", "title", "owner", "status", "link", "notes"],
  festival: ["date", "name", "country", "kind", "note"],
  media: ["name"],
  hidden: ["label", "kind"],
};

export const isCalKind = (k: string): k is CalKind => k in CAL_FIELDS;

export const PLAN_STATUS = ["Idea", "Planned", "In design", "Scheduled", "Published"];
export const PLAN_FORMATS = ["Static", "Static / Photos", "Carousel", "Video", "Reel", "Short", "Infographic", "Case study", "Comparison static", "Poll", "Text post", "Article"];
export const CONTENT_TYPES = ["Blog", "Newsletter", "Case study", "Scientific paper"];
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
