import fs from "node:fs";
import { denyViewer } from "@/lib/server/role";
import path from "node:path";
import { connection } from "next/server";
import * as XLSX from "xlsx";

/**
 * Upload LinkedIn Page analytics exports (.xls / .xlsx) straight from the Settings page.
 * Each file is recognised by its sheets (content, followers or visitors) and saved as
 * data/linkedin-exports/<account>-<kind>_<date>.xls, replacing the earlier file of that kind.
 */
const ACCOUNTS = ["tritorc-main", "peru", "africa", "in-action", "inc", "precomtec", "ozat"];
const DIR = path.join(process.cwd(), "data", "linkedin-exports");

function kindOf(names: string[]): "content" | "followers" | "visitors" | null {
  if (names.includes("All posts")) return "content";
  if (names.includes("New followers")) return "followers";
  if (names.includes("Visitor metrics")) return "visitors";
  return null;
}

export async function POST(request: Request) {
  const denied = denyViewer(request);
  if (denied) return denied;
  await connection();
  try {
    const form = await request.formData();
    const account = String(form.get("account") ?? "");
    if (!ACCOUNTS.includes(account)) throw new Error("Choose which LinkedIn page these files are for");
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (!files.length) throw new Error("Choose at least one file");
    const stamp = new Date().toISOString().slice(0, 10);
    const saved: { name: string; kind: string }[] = [];
    const skipped: { name: string; reason: string }[] = [];
    for (const f of files) {
      if (f.size > 15 * 1024 * 1024) { skipped.push({ name: f.name, reason: "larger than 15 MB" }); continue; }
      const buf = Buffer.from(await f.arrayBuffer());
      let kind: ReturnType<typeof kindOf> = null;
      try { kind = kindOf(XLSX.read(buf).SheetNames); } catch { /* not a spreadsheet */ }
      if (!kind) { skipped.push({ name: f.name, reason: "not a LinkedIn content, followers or visitors export" }); continue; }
      fs.mkdirSync(DIR, { recursive: true });
      for (const old of fs.readdirSync(DIR)) if (old.toLowerCase().startsWith(`${account}-${kind}_`)) fs.unlinkSync(path.join(DIR, old));
      fs.writeFileSync(path.join(DIR, `${account}-${kind}_${stamp}_to_${stamp}.xls`), buf);
      saved.push({ name: f.name, kind });
    }
    return Response.json({ saved, skipped });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
