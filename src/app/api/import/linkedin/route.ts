import fs from "node:fs";
import { denyViewer } from "@/lib/server/role";
import path from "node:path";
import { connection } from "next/server";
import * as XLSX from "xlsx";

/**
 * Upload LinkedIn Page analytics exports (.xls / .xlsx) straight from the Settings page.
 * Each file is recognised by its sheets (content, followers or visitors); the page is read from the file name
 * LinkedIn gave it (tritorc-africa_followers_….xls) unless one was chosen. Files are saved as
 * data/linkedin-exports/<account>-<kind>_<from>_to_<to>.xls and the earlier file of that kind is moved to
 * data/linkedin-exports-archive/<date>/ instead of being deleted. When two uploaded files are the same kind for
 * the same page (say a 30-day and a 365-day followers export) the one with more rows wins.
 */
const ACCOUNTS = ["tritorc-main", "peru", "africa", "in-action", "inc", "precomtec", "ozat"];
/** upload account -> id in the dataset / data/accounts.json */
const ACCOUNT_ID: Record<string, string> = {
  "tritorc-main": "li-main",
  peru: "li-peru",
  africa: "li-africa",
  "in-action": "li-action",
  inc: "li-inc",
  precomtec: "li-precomtec",
  ozat: "li-ozat",
};
const ROOT = path.join(process.cwd(), "data");
const DIR = path.join(ROOT, "linkedin-exports");
const ARCHIVE = path.join(ROOT, "linkedin-exports-archive");
const ACCOUNTS_FILE = path.join(ROOT, "accounts.json");

type Kind = "content" | "followers" | "visitors";

function kindOf(names: string[]): Kind | null {
  if (names.includes("All posts")) return "content";
  if (names.includes("New followers")) return "followers";
  if (names.includes("Visitor metrics")) return "visitors";
  return null;
}

/** Which page an export belongs to, from LinkedIn's file name ("tritorc-in-action_content_1797….xls"). */
function accountFromName(fileName: string): string | null {
  const base = fileName
    .toLowerCase()
    .replace(/\.xlsx?$/, "")
    .split(/_(?:content|followers|visitors)(?:_|\s|$)/)[0]
    .trim();
  if (ACCOUNTS.includes(base)) return base;
  const rules: [RegExp, string][] = [
    [/^tritorc$/, "tritorc-main"],
    [/^tritorc-africa/, "africa"],
    [/^tritorc-in-action/, "in-action"],
    [/^tritorc-inc/, "inc"],
    [/^tritorc-per/, "peru"],
    [/^precomtec/, "precomtec"],
    [/^ozat/, "ozat"],
  ];
  return rules.find(([re]) => re.test(base))?.[1] ?? null;
}

const usIso = (s: unknown) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? "").trim());
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

/** How much data a file holds: number of dated rows (followers, visitors) or posts (content), plus its date span. */
function measure(buf: Buffer, kind: Kind) {
  const wb = XLSX.read(buf);
  const ws = wb.Sheets[kind === "content" ? "All posts" : kind === "followers" ? "New followers" : "Visitor metrics"];
  const rows = ws ? (XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }) as unknown[][]) : [];
  const dated = rows.map((r) => ({ iso: usIso(r[0]), r })).filter((x) => x.iso);
  if (kind === "content") return { rows: Math.max(0, rows.length - 2), from: null as string | null, to: null as string | null, dayNew: new Map<string, number>() };
  const dates = dated.map((x) => x.iso as string).sort();
  const dayNew = new Map<string, number>();
  if (kind === "followers") for (const x of dated) dayNew.set(x.iso as string, Number(x.r[4]) || 0);
  return { rows: dated.length, from: dates[0] ?? null, to: dates.at(-1) ?? null, dayNew };
}

function readAccounts(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(ACCOUNTS_FILE, "utf8"));
  } catch {
    return {};
  }
}
function writeAccounts(a: Record<string, unknown>) {
  fs.mkdirSync(ROOT, { recursive: true });
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(a, null, 2) + "\n", "utf8");
}

type Total = { followers: number; asOf: string };
const totalOf = (a: Record<string, unknown>, id: string): Total | null => {
  const v = a[id] as Partial<Total> | undefined;
  return v && typeof v.followers === "number" && typeof v.asOf === "string" ? { followers: v.followers, asOf: v.asOf } : null;
};

/** Current follower totals the dashboard anchors each LinkedIn page's history on. */
export async function GET() {
  await connection();
  const a = readAccounts();
  const totals: Record<string, Total | null> = {};
  for (const [slug, id] of Object.entries(ACCOUNT_ID)) totals[slug] = totalOf(a, id);
  return Response.json({ totals }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const denied = denyViewer(request);
  if (denied) return denied;
  await connection();
  try {
    const form = await request.formData();
    const chosen = String(form.get("account") ?? "auto");
    if (chosen !== "auto" && !ACCOUNTS.includes(chosen)) throw new Error("Choose which LinkedIn page these files are for");
    const files = form.getAll("files").filter((f): f is File => f instanceof File);

    // exact totals typed in Settings: { "tritorc-main": 21124, ... }, dated to the newest follower day we hold
    let exact: Record<string, number> = {};
    try {
      exact = JSON.parse(String(form.get("totals") ?? "{}"));
    } catch {
      throw new Error("The follower totals could not be read");
    }
    if (!files.length && !Object.keys(exact).length) throw new Error("Choose at least one file");

    const stamp = new Date().toISOString().slice(0, 10);
    const saved: { name: string; kind: Kind; account: string; from?: string | null; to?: string | null }[] = [];
    const skipped: { name: string; reason: string }[] = [];

    // 1. classify every file, then keep the biggest of each page + kind
    const best = new Map<string, { f: File; buf: Buffer; account: string; kind: Kind; m: ReturnType<typeof measure> }>();
    for (const f of files) {
      if (f.size > 15 * 1024 * 1024) { skipped.push({ name: f.name, reason: "larger than 15 MB" }); continue; }
      const buf = Buffer.from(await f.arrayBuffer());
      let kind: Kind | null = null;
      try { kind = kindOf(XLSX.read(buf).SheetNames); } catch { /* not a spreadsheet */ }
      if (!kind) { skipped.push({ name: f.name, reason: "not a LinkedIn content, followers or visitors export" }); continue; }
      const account = chosen === "auto" ? accountFromName(f.name) : chosen;
      if (!account) { skipped.push({ name: f.name, reason: "could not tell which page this is for: pick the page, or keep LinkedIn's file name" }); continue; }
      const m = measure(buf, kind);
      const key = `${account}|${kind}`;
      const prev = best.get(key);
      if (!prev || m.rows >= prev.m.rows) {
        if (prev) skipped.push({ name: prev.f.name, reason: `a larger ${kind} export for this page was in the same upload` });
        best.set(key, { f, buf, account, kind, m });
      } else {
        skipped.push({ name: f.name, reason: `a larger ${kind} export for this page was in the same upload` });
      }
    }

    // 2. save, archiving what they replace
    const accounts = readAccounts();
    const followerNotes: { account: string; followers: number; asOf: string; estimated: boolean }[] = [];
    let accountsChanged = false;
    for (const { f, buf, account, kind, m } of best.values()) {
      fs.mkdirSync(DIR, { recursive: true });
      for (const old of fs.readdirSync(DIR)) {
        if (!old.toLowerCase().startsWith(`${account}-${kind}_`)) continue;
        fs.mkdirSync(path.join(ARCHIVE, stamp), { recursive: true });
        fs.renameSync(path.join(DIR, old), path.join(ARCHIVE, stamp, old));
      }
      const from = m.from ?? stamp;
      const to = m.to ?? stamp;
      fs.writeFileSync(path.join(DIR, `${account}-${kind}_${from}_to_${to}.xls`), buf);
      saved.push({ name: f.name, kind, account, from: m.from, to: m.to });

      // The export has daily gains but not the page's total: carry the stored total forward by the gains
      // since it was set (unfollows aren't in the export, so this is an estimate until the exact count is typed in).
      if (kind === "followers" && m.to && exact[account] == null) {
        const id = ACCOUNT_ID[account];
        const cur = totalOf(accounts, id);
        if (cur && m.to > cur.asOf) {
          let gained = 0;
          for (const [d, n] of m.dayNew) if (d > cur.asOf) gained += n;
          accounts[id] = { followers: cur.followers + gained, asOf: m.to };
          followerNotes.push({ account, followers: cur.followers + gained, asOf: m.to, estimated: true });
          accountsChanged = true;
        }
      }
    }

    // 3. exact totals typed in Settings, dated to the newest day of that page's follower file
    for (const [slug, n] of Object.entries(exact)) {
      if (!ACCOUNTS.includes(slug) || !Number.isFinite(n) || n < 0) continue;
      const id = ACCOUNT_ID[slug];
      const upl = best.get(`${slug}|followers`);
      const cur = totalOf(accounts, id);
      let asOf = upl?.m.to ?? cur?.asOf ?? stamp;
      if (!upl) {
        // no new file: date it to the newest follower day in the saved export
        const file = fs.existsSync(DIR) ? fs.readdirSync(DIR).find((x) => x.toLowerCase().startsWith(`${slug}-followers_`)) : undefined;
        if (file) asOf = measure(fs.readFileSync(path.join(DIR, file)), "followers").to ?? asOf;
      }
      accounts[id] = { followers: Math.round(n), asOf };
      followerNotes.push({ account: slug, followers: Math.round(n), asOf, estimated: false });
      accountsChanged = true;
    }
    if (accountsChanged) writeAccounts(accounts);

    return Response.json({ saved, skipped, followers: followerNotes });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
