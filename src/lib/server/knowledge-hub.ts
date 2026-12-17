import type { HubItem } from "../cadence";

/**
 * What the website's Knowledge Hub (tritorc.com/knowledge-hub) has published: blogs, newsletters, white papers and
 * webinar recordings. Read from the public page and cached for an hour; when the page can't be read the last good copy
 * is kept (or nothing), and the dashboard simply counts what is typed into the Content calendar.
 */
const URL_ = process.env.KNOWLEDGE_HUB_URL?.trim() || "https://www.tritorc.com/knowledge-hub";
const TTL_MS = 3600_000;
const PANELS: [string, string][] = [
  ["kh-blogs", "Blog"],
  ["kh-newsletters", "Newsletter"],
  ["kh-white-papers", "White paper"],
  ["kh-webinars", "Webinar"],
];

const g = globalThis as unknown as { __hub?: { at: number; items: HubItem[]; ok: boolean } };
const strip = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

function isoDate(text: string): string {
  const t = Date.parse(`${text} UTC`);
  return Number.isNaN(t) || !/\d{4}/.test(text) || !/[A-Za-z]{3}/.test(text) ? "" : new Date(t).toISOString().slice(0, 10);
}

export function parseHub(html: string, origin = "https://www.tritorc.com"): HubItem[] {
  const out: HubItem[] = [];
  for (const [id, type] of PANELS) {
    const start = html.indexOf(`id="${id}"`);
    if (start < 0) continue;
    const next = html.indexOf('class="kh-panel"', start + 10);
    const panel = html.slice(start, next < 0 ? undefined : next);
    for (const a of panel.matchAll(/<article\b[\s\S]*?<\/article>/g)) {
      const block = a[0];
      const title = strip(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? "");
      if (!title) continue;
      const meta = block.match(/<div class="meta">([\s\S]*?)<\/div>/)?.[1] ?? block.match(/class="wb-when">([\s\S]*?)<\/span>/)?.[1] ?? "";
      const href = block.match(/class="lk"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*class="lk"/);
      const path = href?.[1] ?? href?.[2] ?? "";
      out.push({ type, title, date: isoDate(strip(meta.replace(/<span[\s\S]*?<\/span>/g, ""))), url: path ? new URL(path, origin).href : "" });
    }
  }
  return out;
}

export async function hubItems(): Promise<{ items: HubItem[]; ok: boolean }> {
  const c = g.__hub;
  if (c && Date.now() - c.at < TTL_MS) return { items: c.items, ok: c.ok };
  try {
    const res = await fetch(URL_, { headers: { "User-Agent": "TRITORC-dashboard", Accept: "text/html" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseHub(await res.text(), new URL(URL_).origin);
    g.__hub = { at: Date.now(), items, ok: true };
    return { items, ok: true };
  } catch {
    // keep the last good copy, and try again in a few minutes
    g.__hub = { at: Date.now() - TTL_MS + 5 * 60_000, items: c?.items ?? [], ok: false };
    return { items: c?.items ?? [], ok: false };
  }
}
