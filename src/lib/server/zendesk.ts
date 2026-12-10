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

const TTL = 60 * 1000;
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

type RawT = { id: number; created_at: string; updated_at: string; status: string; priority?: string; via?: { channel?: string }; tags?: string[]; satisfaction_rating?: { score?: string } };
type RawM = {
  ticket_id: number;
  replies?: number;
  reopens?: number;
  solved_at?: string | null;
  reply_time_in_seconds?: { calendar?: number | null };
  reply_time_in_minutes?: { calendar?: number | null };
  full_resolution_time_in_minutes?: { calendar?: number | null };
};
type Page = { tickets?: RawT[]; metric_sets?: RawM[]; end_of_stream?: boolean; after_url?: string };

async function fetchPage(url: string): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken()}` }, cache: "no-store", signal: AbortSignal.timeout(60000) });
    if (res.status === 401) token = null;
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get("retry-after")) || 5) * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`Zendesk answered ${res.status}.`);
    return (await res.json()) as Page;
  }
}

/**
 * Every ticket with its timings, archived closed ones included (the plain tickets list stops at about four months).
 * Zendesk's incremental export can skip a few tickets, so any ticket number below the highest one that did not come
 * back is asked for by number; numbers Zendesk no longer has (permanently deleted) simply stay out.
 */
async function everything(): Promise<{ tickets: RawT[]; metrics: Map<number, RawM> }> {
  const tickets = new Map<number, RawT>();
  const metrics = new Map<number, RawM>();
  const take = (j: Page) => {
    for (const t of j.tickets ?? []) tickets.set(t.id, t);
    for (const m of j.metric_sets ?? []) metrics.set(m.ticket_id, m);
  };
  let url = `${host()}/api/v2/incremental/tickets/cursor.json?start_time=0&per_page=1000&include=metric_sets`;
  for (let i = 0; i < 60 && url; i++) {
    const j = await fetchPage(url);
    take(j);
    url = j.end_of_stream ? "" : (j.after_url ?? "");
  }
  const top = Math.max(0, ...tickets.keys());
  const gaps: number[] = [];
  for (let id = 1; id < top; id++) if (!tickets.has(id)) gaps.push(id);
  for (let i = 0; i < gaps.length; i += 100) take(await fetchPage(`${host()}/api/v2/tickets/show_many.json?ids=${gaps.slice(i, i + 100).join(",")}&include=metric_sets`));
  return { tickets: [...tickets.values()], metrics };
}

const secs = (iso: string | null | undefined, from: string) => {
  const a = iso ? Date.parse(iso) : NaN;
  const b = Date.parse(from);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, (a - b) / 1000) : null;
};

async function build(): Promise<ZdData> {
  const { tickets, metrics } = await everything();
  const out: ZdTicket[] = tickets
    // Zendesk's own welcome example ("SAMPLE: How does Zendesk work") is not a customer conversation
    .filter((t) => t.status !== "deleted" && t.via?.channel !== "sample_ticket")
    .sort((p, q) => p.id - q.id)
    .map((t) => {
      const x = metrics.get(t.id);
      const reply = x?.reply_time_in_seconds?.calendar;
      const solvedAt = x?.solved_at ?? "";
      const solvedSecs = secs(solvedAt, t.created_at);
      const resolveWhole = x?.full_resolution_time_in_minutes?.calendar;
      return {
        id: t.id,
        createdAt: t.created_at,
        updatedAt: t.updated_at,
        status: t.status,
        channel: t.via?.channel ?? "unknown",
        priority: t.priority ?? "normal",
        replies: x?.replies ?? 0,
        reopens: x?.reopens ?? 0,
        // exact to the second where Zendesk gives seconds, whole minutes otherwise
        firstReplyMin: typeof reply === "number" ? reply / 60 : typeof x?.reply_time_in_minutes?.calendar === "number" ? x.reply_time_in_minutes.calendar : null,
        resolveMin: typeof resolveWhole === "number" ? (solvedSecs != null ? solvedSecs / 60 : resolveWhole) : null,
        solvedAt,
        reminded: (t.tags ?? []).some((g) => g.startsWith("messaging_reminder")),
        satisfaction: t.satisfaction_rating?.score ?? "unoffered",
        hasMetrics: !!x,
      };
    });
  return { configured: true, syncedAt: new Date().toISOString(), agentBase: `${host()}/agent/tickets/`, tickets: out, note: "" };
}

/** Cached for one minute; if Zendesk is briefly unreachable the last good copy is shown. */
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
