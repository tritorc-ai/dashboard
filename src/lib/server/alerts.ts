import type { Alert } from "../alerts";

/**
 * Alerts that need a call to an outside service: the Meta access token and the Brevo plan.
 * Each check is cached for a while and fails quietly (no alert) when the service can't be reached.
 */
const DAY = 86_400_000;
const TTL_MS = 6 * 3600_000;
let cache: { at: number; alerts: Alert[] } | null = null;

const dayText = (n: number) => (n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`);

async function metaToken(): Promise<Alert[]> {
  const token = process.env.META_ACCESS_TOKEN?.trim();
  if (!token) return [];
  // the token is sent in a header and in the debug call's input, and never logged or returned
  const u = new URL(`https://graph.facebook.com/${process.env.META_GRAPH_VERSION?.trim() || "v23.0"}/debug_token`);
  u.searchParams.set("input_token", token);
  const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const d = ((await res.json()) as { data?: { is_valid?: boolean; expires_at?: number; data_access_expires_at?: number } }).data;
  if (!d) return [];
  if (d.is_valid === false)
    return [{ id: "meta-token", level: "bad", title: "The Meta access token is no longer valid", detail: "Facebook and Instagram stop syncing until a new token is added to .env.local.", href: "/settings" }];
  // expires_at 0 means the token itself never expires; Meta still ends data access on the second date
  const ends = [d.expires_at, d.data_access_expires_at].filter((x): x is number => !!x && x > 0).map((x) => x * 1000);
  if (!ends.length) return [];
  const soonest = Math.min(...ends);
  const left = Math.ceil((soonest - Date.now()) / DAY);
  if (left > 30) return [];
  return [{
    id: "meta-token",
    level: left <= 7 ? "bad" : "warn",
    title: `Meta data access ends ${dayText(left)}`,
    detail: `On ${new Date(soonest).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} Facebook and Instagram will stop syncing unless the app is re-authorised and a fresh token is added to .env.local.`,
    href: "/settings",
  }];
}

async function brevoPlan(): Promise<Alert[]> {
  const key = process.env.BREVO_API_KEY?.trim();
  if (!key) return [];
  const res = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": key, accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return [];
  const plan = ((await res.json()) as { plan?: { endDate?: string; credits?: number }[] }).plan?.[0];
  const out: Alert[] = [];
  if (plan?.endDate) {
    // whole days between today and the end date (both as dates), so "today" means today
    const left = Math.round((Date.parse(plan.endDate.slice(0, 10)) - Date.parse(new Date().toISOString().slice(0, 10))) / DAY);
    if (left <= 14)
      out.push({
        id: "brevo-plan",
        level: left <= 3 ? "bad" : "warn",
        title: `Brevo plan period ends ${dayText(left)}`,
        detail: `${(plan.credits ?? 0).toLocaleString("en-IN")} sends left. If the subscription renews by itself nothing needs doing; otherwise renew it to keep sending campaigns.`,
        href: "/brevo",
      });
  }
  if (plan?.credits != null && plan.credits < 5000)
    out.push({ id: "brevo-credits", level: plan.credits < 1000 ? "bad" : "warn", title: `Only ${plan.credits.toLocaleString("en-IN")} Brevo sends left`, detail: "Top up the plan before the next campaign.", href: "/brevo" });
  return out;
}

export async function serverAlerts(): Promise<Alert[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.alerts;
  const results = await Promise.allSettled([metaToken(), brevoPlan()]);
  const alerts = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  cache = { at: Date.now(), alerts };
  return alerts;
}
