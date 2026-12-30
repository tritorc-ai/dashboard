import fs from "node:fs";
import path from "node:path";

/**
 * The Meta Ads token (System User, ads_read) can be pasted in Settings by an administrator instead of being put in the
 * server's environment. It is kept in data/meta-ads-token.json (file mode 600, git-ignored) and never sent to a browser:
 * the screen only gets the last 4 characters.
 * Order used by the ads sync: META_ADS_ACCESS_TOKEN (environment) > the token saved here > META_ACCESS_TOKEN.
 */
const FILE = () => path.join(process.cwd(), "data", "meta-ads-token.json");
const VERSION = process.env.META_GRAPH_VERSION?.trim() || "v23.0";

export function savedAdsToken(): string {
  try {
    return String(JSON.parse(fs.readFileSync(FILE(), "utf8"))?.token ?? "").trim();
  } catch {
    return "";
  }
}

export function adsAccount(): string {
  const raw = process.env.META_AD_ACCOUNT_ID?.trim() ?? "";
  return raw ? (raw.startsWith("act_") ? raw : `act_${raw}`) : "";
}

export function adsTokenStatus() {
  const env = process.env.META_ADS_ACCESS_TOKEN?.trim();
  const saved = savedAdsToken();
  const t = env || saved;
  return { configured: Boolean(t), source: env ? "environment" : saved ? "saved" : "", hint: t ? "…" + t.slice(-4) : "", account: adsAccount() };
}

/** Asks Meta for the ad account's name with this token: the name when it works, else Meta's reason. */
async function check(token: string, account: string): Promise<{ ok: true; name: string; currency: string } | { ok: false; reason: string }> {
  try {
    const r = await fetch(`https://graph.facebook.com/${VERSION}/${account}?fields=name,currency`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const j = (await r.json().catch(() => ({}))) as { name?: string; currency?: string; error?: { message?: string } };
    return r.ok && j.name ? { ok: true, name: j.name, currency: j.currency ?? "" } : { ok: false, reason: j.error?.message || `Meta answered ${r.status}` };
  } catch {
    return { ok: false, reason: "Could not reach Meta. Try again in a moment." };
  }
}

/**
 * Saves the token after Meta confirms it can read the ad account. A messy paste (the token twice, extra words, line
 * breaks) is fine: every token-shaped piece is tried and the one Meta accepts is kept.
 */
export async function saveAdsToken(pasted: string): Promise<{ name: string; currency: string }> {
  const account = adsAccount();
  if (!account) throw new Error("The ad account ID is not set on the server (META_AD_ACCOUNT_ID).");
  const pieces = [...new Set(String(pasted).slice(0, 20_000).match(/EAA[A-Za-z0-9]{40,}/g) ?? [])].slice(0, 10);
  if (!pieces.length) throw new Error("That does not look like a Meta token (they start with EAA). Copy it again from Meta's \"Token created\" box.");
  let reason = "";
  for (const p of pieces) {
    const r = await check(p, account);
    if (r.ok) {
      fs.mkdirSync(path.dirname(FILE()), { recursive: true });
      const tmp = FILE() + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify({ token: p, savedAt: new Date().toISOString() }), { encoding: "utf8", mode: 0o600 });
      fs.renameSync(tmp, FILE());
      return { name: r.name, currency: r.currency };
    }
    reason = r.reason;
  }
  throw new Error(`Meta did not accept the token: ${reason}`);
}

export function clearAdsToken() {
  try {
    fs.unlinkSync(FILE());
  } catch {
    /* nothing saved */
  }
}
