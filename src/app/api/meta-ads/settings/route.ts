import { connection } from "next/server";
import { requireAdmin } from "@/lib/server/role";
import { adsTokenStatus, clearAdsToken, saveAdsToken } from "@/lib/server/meta-ads-token";
import { resetMetaAdsCache } from "@/lib/server/meta-ads";
import { getDataset } from "@/lib/server/dataset-cache";

/** Settings > Meta Ads (administrators only). GET -> status (never the token). PUT { token } -> checks it with Meta and saves it. DELETE -> removes it. */
const nostore = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  return Response.json(adsTokenStatus(), { headers: nostore });
}

export async function PUT(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  let body: { token?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request could not be read" }, { status: 400 });
  }
  try {
    const acct = await saveAdsToken(String(body.token ?? ""));
    resetMetaAdsCache();
    void getDataset(true).catch(() => {}); // rebuild in the background so the ads appear without waiting for the next refresh
    return Response.json({ ...adsTokenStatus(), accountName: acct.name, currency: acct.currency }, { headers: nostore });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not save the token." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  await connection();
  const denied = requireAdmin(request);
  if (denied) return denied;
  clearAdsToken();
  resetMetaAdsCache();
  return Response.json(adsTokenStatus(), { headers: nostore });
}
