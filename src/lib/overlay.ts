import type { Campaign, Dataset, PlannedPost, PostEdit, WebRow } from "./types";
import { isSocial } from "./web";
import { resolveLinkPosts } from "./utm";

/**
 * A keyword rule the team keeps in Settings: posts whose caption contains one of the words get this product and/or
 * category. Rules apply top to bottom (the first match wins); a tag set by hand on a post always wins over a rule.
 */
export interface TagRule {
  id: string;
  /** comma-separated; each matches the start of a word, so "tension" also finds "tensioners" */
  words: string;
  product: string;
  category: string;
}

/** The changes the team makes in the dashboard (tags, leads, notes, campaigns, targets, tag rules), shared through /api/state. */
export interface Overlay {
  edits: Record<string, PostEdit>;
  planned: PlannedPost[];
  campaigns: Campaign[];
  targets: Record<string, number>;
  tagRules?: TagRule[];
}
export const EMPTY_OVERLAY: Overlay = { edits: {}, planned: [], campaigns: [], targets: {}, tagRules: [] };

export const ruleWords = (r: Pick<TagRule, "words">) =>
  r.words
    .split(/[,;\n]/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A function giving the product and category the rules assign to a caption (empty when no rule matches). */
export function compileTagRules(rules: TagRule[] | undefined): (caption: string) => { product?: string; category?: string } {
  const compiled = (rules ?? [])
    .map((r) => {
      const ws = ruleWords(r);
      return { re: ws.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${ws.map(escapeRe).join("|")})`, "iu") : null, product: r.product?.trim(), category: r.category?.trim() };
    })
    .filter((r) => r.re && (r.product || r.category));
  if (!compiled.length) return () => ({});
  return (caption) => {
    const out: { product?: string; category?: string } = {};
    for (const r of compiled) {
      if (out.product && out.category) break;
      if (!r.re!.test(caption)) continue;
      if (r.product && !out.product) out.product = r.product;
      if (r.category && !out.category) out.category = r.category;
    }
    return out;
  };
}

/**
 * The dataset as the team sees it: removed posts left out, tag rules and hand edits applied, campaigns and targets
 * added, and website sessions per post from Google Analytics (an imported GA4 file replaces the live rows).
 * Used by the browser (data-provider) and by the server's emails, so both show the same numbers.
 */
export function applyOverlay(base: Dataset, o: { overlay: Overlay; hidden?: Set<string>; web?: WebRow[] | null }): Dataset {
  const { overlay } = o;
  const webOverride = o.web ?? null;
  const web = webOverride ?? base.web;
  // sessions per post come from GA4: social rows whose utm_content is the post ID
  // utm_content is either a post ID (old links) or a tagged link's id that has been attached to a post
  const linkPost = resolveLinkPosts(base.utmLinks, base.posts);
  const sessionsByPost = new Map<string, number>();
  for (const r of web) {
    if (!r.content || !isSocial(r)) continue;
    const pid = linkPost.get(r.content) ?? r.content;
    sessionsByPost.set(pid, (sessionsByPost.get(pid) ?? 0) + r.sessions);
  }
  const gone = o.hidden ?? new Set<string>();
  const tags = compileTagRules(overlay.tagRules);
  const posts = base.posts
    .filter((p) => !gone.has(p.id))
    .map((p) => {
      const e = overlay.edits?.[p.id];
      const t = tags(p.caption);
      const q = e || t.product || t.category ? { ...p, ...t, ...e } : p;
      if (webOverride) return { ...q, sessions: sessionsByPost.get(q.id) ?? null };
      return sessionsByPost.has(q.id) ? { ...q, sessions: sessionsByPost.get(q.id)! } : q;
    });
  return {
    ...base,
    web,
    posts,
    campaigns: [...base.campaigns, ...(overlay.campaigns ?? [])],
    targets: base.targets.map((t) => (overlay.targets?.[t.id] != null ? { ...t, monthly: overlay.targets[t.id] } : t)),
  };
}
