import type { Platform, Post, UtmLink } from "./types";

/** Every tagged link uses the same medium so Google Analytics groups them as organic social. */
export const UTM_MEDIUM = "organic_social";

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);

/** The link to paste into a post: page URL + source/medium/campaign + the link's own id as content. */
export function buildTaggedUrl(pageUrl: string, platform: Platform, campaignSlug: string, id: string): string {
  const u = new URL(pageUrl);
  u.searchParams.set("utm_source", platform.toLowerCase());
  u.searchParams.set("utm_medium", UTM_MEDIUM);
  if (campaignSlug) u.searchParams.set("utm_campaign", campaignSlug);
  u.searchParams.set("utm_content", id);
  return u.toString();
}

const linkKey = (u: string) => u.split("?")[0].replace(/\/+$/, "").toLowerCase();

/**
 * Post links come in several shapes (share links, feed links, short links), so besides the plain link
 * also compare the ids hidden inside them: LinkedIn activity ids, Facebook ids, Instagram and YouTube codes.
 */
function urlTokens(u: string): Set<string> {
  const out = new Set<string>();
  const [path, query = ""] = u.split("?");
  for (const m of path.matchAll(/\d{10,}/g)) out.add(m[0]);
  for (const m of query.matchAll(/(?:story_fbid|fbid|v)=([A-Za-z0-9_-]+)/g)) out.add(m[1]);
  for (const m of path.matchAll(/(?:\/p\/|\/reels?\/|\/tv\/|\/shorts\/|\/live\/|youtu\.be\/)([A-Za-z0-9_-]+)/g)) out.add(m[1]);
  return out;
}
const idToken = (id: string) => id.replace(/^(fb|ig|li|yt)-/, "").split("_").at(-1) ?? id;

/** The post a pasted link points to, or undefined when it is not in the data (yet). */
export function findPostByUrl(url: string, posts: Post[]): Post | undefined {
  const k = linkKey(url);
  const tokens = urlTokens(url);
  return (
    posts.find((p) => p.url && p.url !== "#" && linkKey(p.url) === k) ??
    posts.find((p) => {
      if (tokens.has(idToken(p.id))) return true;
      const own = p.url && p.url !== "#" ? urlTokens(p.url) : null;
      return own ? [...own].some((x) => tokens.has(x)) : false;
    })
  );
}

/**
 * Which post each tagged link belongs to (link id -> post id). A link is attached either by the post
 * chosen for it, or by the post URL pasted for it once that post shows up in the dashboard.
 */
export function resolveLinkPosts(links: UtmLink[] | undefined, posts: Post[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!links?.length) return out;
  const byId = new Set(posts.map((p) => p.id));
  for (const l of links) {
    if (l.postId && byId.has(l.postId)) out.set(l.id, l.postId);
    else if (l.postUrl) {
      const hit = findPostByUrl(l.postUrl, posts.filter((p) => p.platform === l.platform));
      if (hit) out.set(l.id, hit.id);
    }
  }
  return out;
}
