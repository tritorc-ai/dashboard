import { connection } from "next/server";
import { getDataset } from "@/lib/server/dataset-cache";

/**
 * The dashboard dataset: platform exports in /data plus live API data.
 * Answers at once from the last copy and refreshes in the background; `?refresh=1` ("Sync now") waits for fresh data.
 */
export async function GET(request: Request) {
  await connection();
  const force = new URL(request.url).searchParams.get("refresh") === "1";
  try {
    const { ds, stale } = await getDataset(force);
    if (!ds) return Response.json({ error: "No export files found in /data" }, { status: 404 });
    return Response.json(stale ? { ...ds, stale: true } : ds, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Failed to build the dataset" }, { status: 500 });
  }
}
