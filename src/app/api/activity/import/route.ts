import { connection } from "next/server";
import { parseActivityFile } from "@/lib/server/activity-import";
import { importRows } from "@/lib/server/activity-store";
import { denyViewer } from "@/lib/server/role";

/** Mass upload: a .csv / .xls / .xlsx with the activity columns adds its rows to the activity calendar. */
export async function POST(request: Request) {
  await connection();
  const denied = denyViewer(request);
  if (denied) return denied;
  try {
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) throw new Error("Choose a file");
    if (file.size > 10 * 1024 * 1024) throw new Error("File is larger than 10 MB");
    const parsed = parseActivityFile(Buffer.from(await file.arrayBuffer()));
    if (!parsed.rows.length) {
      throw new Error("No rows found. The first row must have headings such as Date, Description, Responsible, Launch date, Time of launch, Category, Type of media, Platform.");
    }
    const res = await importRows(parsed.rows);
    return Response.json({ ...res, total: parsed.rows.length, warnings: parsed.warnings.slice(0, 20), unknownColumns: parsed.unknownColumns });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 400 });
  }
}
