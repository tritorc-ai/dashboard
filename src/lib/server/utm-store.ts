import fs from "node:fs";
import path from "node:path";
import { PLATFORMS, type Platform, type UtmLink } from "../types";
import { buildTaggedUrl, slugify } from "../utm";
import { mongoConfigured, readState, writeState } from "./mongo";

/**
 * Tagged links created on the UTM links page. Stored in data/utm-links.json for now (next to the exports);
 * when the shared database is connected this module reads and writes it instead, and nothing else changes.
 */
const FILE = path.join(process.cwd(), "data", "utm-links.json");

export async function readLinks(): Promise<UtmLink[]> {
  if (mongoConfigured()) {
    const list = await readState<UtmLink[]>("utm_links");
    return Array.isArray(list) ? list : [];
  }
  try {
    const list = JSON.parse(fs.readFileSync(FILE, "utf8")) as UtmLink[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function writeLinks(list: UtmLink[]) {
  if (mongoConfigured()) return writeState("utm_links", list);
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf8");
  fs.renameSync(tmp, FILE);
}

/** Short, lowercase, GA-safe id, e.g. "u8k2f9a". */
function newId(existing: Set<string>): string {
  for (;;) {
    const id = "u" + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5);
    if (!existing.has(id)) return id;
  }
}

export interface NewLink {
  platform: string;
  pageUrl: string;
  campaign?: string;
  label: string;
}

export async function createLink(input: NewLink): Promise<UtmLink> {
  if (!PLATFORMS.includes(input.platform as Platform)) throw new Error("Choose a platform");
  const label = String(input.label ?? "").trim().slice(0, 120);
  if (!label) throw new Error("Add a short name for the post");
  let pageUrl: string;
  try {
    const u = new URL(String(input.pageUrl ?? "").trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
    // keep the page as the team typed it, without tags they may have pasted in
    for (const k of [...u.searchParams.keys()]) if (k.startsWith("utm_")) u.searchParams.delete(k);
    pageUrl = u.toString();
  } catch {
    throw new Error("Enter the full page link, starting with https://");
  }
  const campaign = slugify(String(input.campaign ?? ""));
  const list = await readLinks();
  const id = newId(new Set(list.map((l) => l.id)));
  const link: UtmLink = {
    id,
    createdAt: new Date().toISOString(),
    platform: input.platform as Platform,
    pageUrl,
    campaign,
    label,
    taggedUrl: buildTaggedUrl(pageUrl, input.platform as Platform, campaign, id),
  };
  await writeLinks([link, ...list]);
  return link;
}

/** Share links that only redirect to the real post (the post id is not in them). */
const SHORT_HOSTS = new Set(["fb.watch", "fb.me", "lnkd.in", "instagr.am"]);

/** Follow a share link to the post it points to (at most 5 hops, only through known short-link hosts). */
async function expandShortLink(url: string): Promise<string> {
  let cur = url;
  for (let i = 0; i < 5; i++) {
    const host = new URL(cur).hostname.replace(/^www\./, "");
    if (!SHORT_HOSTS.has(host)) return cur;
    try {
      const res = await fetch(cur, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0" } });
      const next = res.headers.get("location");
      if (!next) return cur;
      cur = new URL(next, cur).toString();
    } catch {
      return cur;
    }
  }
  return cur;
}

export async function attachLink(id: string, patch: { postId?: string | null; postUrl?: string | null }): Promise<UtmLink> {
  const list = await readLinks();
  const link = list.find((l) => l.id === id);
  if (!link) throw new Error("Link not found");
  if ("postId" in patch) link.postId = patch.postId || undefined;
  if ("postUrl" in patch) {
    const url = (patch.postUrl ?? "").trim();
    if (url) {
      try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error();
      } catch {
        throw new Error("Enter the full link of the published post, starting with https://");
      }
    }
    link.postUrl = url ? await expandShortLink(url) : undefined;
  }
  await writeLinks(list);
  return link;
}

export async function deleteLink(id: string): Promise<boolean> {
  const list = await readLinks();
  const next = list.filter((l) => l.id !== id);
  if (next.length === list.length) return false;
  await writeLinks(next);
  return true;
}
