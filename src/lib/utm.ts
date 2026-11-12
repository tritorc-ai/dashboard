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
 * Which post each tagged link belongs to (link id -> post id). A link is attached either by the post
 * chosen for it, or by the post URL pasted for it once that post shows up in the dashboard.
 */
export function resolveLinkPosts(links: UtmLink[] | undefined, posts: Post[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!links?.length) return out;
  const byId = new Set(posts.map((p) => p.id));
  const byUrl = new Map(posts.filter((p) => p.url && p.url !== "#").map((p) => [linkKey(p.url), p.id]));
  for (const l of links) {
    if (l.postId && byId.has(l.postId)) out.set(l.id, l.postId);
    else if (l.postUrl) {
      const hit = byUrl.get(linkKey(l.postUrl));
      if (hit) out.set(l.id, hit);
    }
  }
  return out;
}
