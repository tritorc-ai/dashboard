/**
 * Zendesk support tickets, read-only. Needs ZENDESK_SUBDOMAIN, ZENDESK_CLIENT_ID and ZENDESK_CLIENT_SECRET in .env.local
 * (an OAuth client that is allowed the tickets:read scope). Names, e-mail addresses and message text are never passed on:
 * only ticket numbers, dates, status and the timing figures.
 */

export interface ZdTicket {
  id: number;
  createdAt: string;
  updatedAt: string;
  status: string;
  channel: string;
  priority: string;
  /** replies from the team */
  replies: number;
  reopens: number;
  /** minutes until the first reply (null = no reply yet) */
  firstReplyMin: number | null;
  /** minutes until solved (null = not solved) */
  resolveMin: number | null;
  solvedAt: string;
  /** the customer went quiet and Zendesk sent reminders */
  reminded: boolean;
  satisfaction: string;
  /** false for archived tickets: Zendesk keeps no reply or resolve timings for them */
  hasMetrics: boolean;
}
export interface ZdData {
  configured: boolean;
  syncedAt: string;
  /** where a ticket opens in Zendesk: append the ticket number */
  agentBase: string;
  tickets: ZdTicket[];
  /** how the account is set up, as far as this key can see */
  note: string;
}

const TTL = 10 * 60 * 1000;
let cache: { at: number; value: ZdData } | null = null;
let running: Promise<ZdData> | null = null;
let token: { at: number; value: string } | null = null;

export const zendeskConfigured = () => !!(process.env.ZENDESK_SUBDOMAIN && process.env.ZENDESK_CLIENT_ID && process.env.ZENDESK_CLIENT_SECRET);
const clean = (v?: string) => (v ?? "").trim().replace(/^["']|["']$/g, "");
const host = () => `https://${clean(process.env.ZENDESK_SUBDOMAIN).replace(/\.zendesk\.com.*$/, "")}.zendesk.com`;

async function accessToken(): Promise<string> {
  if (token && Date.now() - token.at < 25 * 60 * 1000) return token.value;
  const res = await fetch(`${host()}/oauth/tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: clean(process.env.ZENDESK_CLIENT_ID), client_secret: clean(process.env.ZENDESK_CLIENT_SECRET), scope: "tickets:read" }),
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Zendesk sign-in failed${j.error_description ? `: ${j.error_description}` : ""}. Check the Zendesk client ID, secret and subdomain.`);
  token = { at: Date.now(), value: j.access_token };
  return j.access_token;
}

async function get(path: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${host()}/api/v2/${path}`, { headers: { Authorization: `Bearer ${await accessToken()}` }, cache: "no-store", signal: AbortSignal.timeout(30000) });
  if (res.status === 401) token = null;
  if (!res.ok) throw new Error(`Zendesk answered ${res.status}.`);
  return (await res.json()) as Record<string, unknown>;
}

async function all<T>(path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 80; page++) {
    const j = await get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    out.push(...((j[key] as T[]) ?? []));
    if (!j.next_page) break;
  }
  return out;
}

const mins = (v: unknown): number | null => {
  const m = (v as { calendar?: number | null } | undefined)?.calendar;
  return typeof m === "number" ? m : null;
};

/** Every ticket including archived closed ones (the plain tickets list stops at about four months). */
async function allTickets<T>(): Promise<T[]> {
  const out: T[] = [];
  let url = `${host()}/api/v2/incremental/tickets/cursor.json?start_time=0&per_page=1000`;
  for (let i = 0; i < 60 && url; i++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` }, cache: "no-store", signal: AbortSignal.timeout(60000) });
    if (res.status === 401) token = null;
    if (!res.ok) throw new Error(`Zendesk answered ${res.status}.`);
    const j = (await res.json()) as { tickets?: T[]; end_of_stream?: boolean; after_url?: string };
    out.push(...(j.tickets ?? []));
    url = j.end_of_stream ? "" : (j.after_url ?? "");
  }
  return out;
}

async function build(): Promise<ZdData> {
  type RawT = { id: number; created_at: string; updated_at: string; status: string; priority?: string; via?: { channel?: string }; tags?: string[]; satisfaction_rating?: { score?: string } };
  type RawM = { ticket_id: number; replies?: number; reopens?: number; solved_at?: string | null; reply_time_in_minutes?: unknown; full_resolution_time_in_minutes?: unknown };
  const [tickets, metrics] = await Promise.all([allTickets<RawT>(), all<RawM>("ticket_metrics.json", "ticket_metrics")]);
  const m = new Map(metrics.map((x) => [x.ticket_id, x]));
  const out: ZdTicket[] = tickets.filter((t) => t.status !== "deleted").map((t) => {
    const x = m.get(t.id);
    return {
      id: t.id,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      status: t.status,
      channel: t.via?.channel ?? "unknown",
      priority: t.priority ?? "normal",
      replies: x?.replies ?? 0,
      reopens: x?.reopens ?? 0,
      firstReplyMin: mins(x?.reply_time_in_minutes),
      resolveMin: mins(x?.full_resolution_time_in_minutes),
      solvedAt: x?.solved_at ?? "",
      reminded: (t.tags ?? []).some((g) => g.startsWith("messaging_reminder")),
      satisfaction: t.satisfaction_rating?.score ?? "unoffered",
      hasMetrics: !!x,
    };
  });
  return { configured: true, syncedAt: new Date().toISOString(), agentBase: `${host()}/agent/tickets/`, tickets: out, note: "" };
}

/** Cached for ten minutes; if Zendesk is briefly unreachable the last good copy is shown. */
export async function getZendesk(force = false): Promise<ZdData> {
  if (!zendeskConfigured()) return { configured: false, syncedAt: "", agentBase: "", tickets: [], note: "" };
  if (!force && cache && Date.now() - cache.at < TTL) return cache.value;
  running ??= build()
    .then((v) => {
      cache = { at: Date.now(), value: v };
      return v;
    })
    .finally(() => {
      running = null;
    });
  try {
    return await running;
  } catch (e) {
    if (cache) return cache.value;
    throw e;
  }
}
