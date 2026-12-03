import * as XLSX from "xlsx";
import { ACTIVITY_CATEGORIES, type ActivityRow } from "../activity";

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Header text (any spelling the team might use) -> field */
const HEADERS: Record<string, keyof ActivityRow> = {
  date: "date",
  "planning date": "date",
  description: "desc",
  desc: "desc",
  activity: "desc",
  title: "desc",
  responsible: "responsible",
  owner: "responsible",
  "responsible person": "responsible",
  "launch date": "launchDate",
  "time of launch": "launchTime",
  "launch time": "launchTime",
  time: "launchTime",
  category: "category",
  sheet: "category",
  "type of media": "media",
  media: "media",
  "media type": "media",
  platform: "platform",
  channel: "platform",
};

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** -> YYYY-MM-DD or "". Day comes before month in dd/mm/yyyy (India). */
export function parseDate(v: unknown): string {
  if (v instanceof Date && !isNaN(+v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.floor(v) * 86400000 - 25569 * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v ?? "").trim();
  if (!s) return "";
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  m = /^(\d{1,2})\s+([A-Za-z]{3,})\w*,?\s+(\d{4})/.exec(s);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) return `${m[3]}-${pad(mo + 1)}-${pad(+m[1])}`;
  }
  return "";
}

/** -> HH:MM or "" */
export function parseTime(v: unknown): string {
  if (v instanceof Date && !isNaN(+v)) return `${pad(v.getHours())}:${pad(v.getMinutes())}`;
  if (typeof v === "number" && v >= 0 && v < 1) {
    const mins = Math.round(v * 1440);
    return `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`;
  }
  const m = /^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(String(v ?? "").trim());
  if (!m) return "";
  let h = +m[1];
  if (m[3]?.toLowerCase() === "pm" && h < 12) h += 12;
  if (m[3]?.toLowerCase() === "am" && h === 12) h = 0;
  return h < 24 ? `${pad(h)}:${m[2]}` : "";
}

const ALIASES: Record<string, string> = {
  social: "Social media",
  youtube: "YouTube",
  "youtube calendar": "YouTube",
  "youtube calender": "YouTube",
  newsletters: "Newsletter",
  whitepapers: "Whitepaper",
  "white paper": "Whitepaper",
  "white papers": "Whitepaper",
  "case studies": "Case study",
  events: "Event",
  webinars: "Webinar",
  blogs: "Blog",
};

function matchCategory(v: string): string {
  const n = norm(v);
  if (!n) return "";
  return ACTIVITY_CATEGORIES.find((c) => norm(c.name) === n)?.name ?? ALIASES[n] ?? v.trim();
}

function matchMedia(category: string, v: string): string {
  const n = norm(v);
  if (!n) return "";
  const opts = ACTIVITY_CATEGORIES.find((c) => c.name === category)?.media ?? ACTIVITY_CATEGORIES.flatMap((c) => c.media);
  return opts.find((m) => norm(m) === n || norm(m) + "s" === n || norm(m) === n + "s") ?? v.trim();
}

export interface ImportResult {
  rows: Partial<ActivityRow>[];
  /** problems found, one line each (row numbers are the spreadsheet's own) */
  warnings: string[];
  unknownColumns: string[];
}

/** Reads a .csv / .xls / .xlsx upload into activity rows. */
export function parseActivityFile(buf: Buffer): ImportResult {
  const wb = XLSX.read(buf, { raw: true });
  const out: ImportResult = { rows: [], warnings: [], unknownColumns: [] };
  for (const name of wb.SheetNames) {
    const table = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "", raw: true });
    const hi = table.findIndex((r) => r.some((c) => HEADERS[norm(c)] === "desc" || HEADERS[norm(c)] === "launchDate"));
    if (hi < 0) continue;
    const cols = table[hi].map((c) => HEADERS[norm(c)]);
    table[hi].forEach((c, i) => {
      if (String(c).trim() && !cols[i] && !out.unknownColumns.includes(String(c))) out.unknownColumns.push(String(c));
    });
    // a sheet named after a category (e.g. "Blog") supplies the category when there is no Category column
    const sheetCat = matchCategory(name);
    const sheetIsCat = ACTIVITY_CATEGORIES.some((c) => c.name === sheetCat);
    table.slice(hi + 1).forEach((r, k) => {
      if (r.every((c) => String(c).trim() === "")) return;
      const row: Partial<ActivityRow> = {};
      cols.forEach((f, i) => {
        if (!f) return;
        const v = r[i];
        if (f === "date" || f === "launchDate") row[f] = parseDate(v);
        else if (f === "launchTime") row[f] = parseTime(v);
        else row[f] = String(v instanceof Date ? "" : (v ?? "")).trim();
        if ((f === "date" || f === "launchDate") && String(v ?? "").trim() && !row[f]) {
          out.warnings.push(`${name} row ${hi + k + 2}: could not read the date "${String(v)}"`);
        }
      });
      if (!row.category && sheetIsCat) row.category = sheetCat;
      row.category = matchCategory(row.category ?? "");
      row.media = matchMedia(row.category, row.media ?? "");
      if (!row.desc && !row.date && !row.launchDate) return;
      out.rows.push(row);
    });
  }
  return out;
}
