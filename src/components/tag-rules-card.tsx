"use client";

import { useMemo } from "react";
import { Plus, X } from "lucide-react";
import { Button, Card, CardHeader } from "@/components/ui";
import { useMe } from "@/components/cal-ui";
import { useData } from "@/components/data-provider";
import { compileTagRules, type TagRule } from "@/lib/overlay";
import { CATEGORIES, PRODUCTS } from "@/lib/sample-data";

const field = "h-8 w-full min-w-0 rounded-lg border border-line bg-surface px-2 text-[13px] outline-none focus:border-brand disabled:opacity-70";

/** Keyword rules that tag posts with a product and category. Saved for the whole team; a tag set by hand on a post always wins. */
export function TagRulesCard() {
  const { ds, tagRules, setTagRules } = useData();
  const { canEdit } = useMe();

  // how many posts each rule tags (a rule only counts where no rule above it already gave that field)
  const counts = useMemo(() => tagRules.map((r) => (ds ? ds.posts.filter((p) => Object.keys(compileTagRules([r])(p.caption)).length).length : 0)), [ds, tagRules]);

  const change = (id: string, patch: Partial<TagRule>) => setTagRules(tagRules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () => setTagRules([...tagRules, { id: "t" + Date.now().toString(36), words: "", product: "", category: "" }]);

  return (
    <Card>
      <CardHeader
        title="Auto-tag rules"
        hint="Posts whose caption contains one of the words get this product and category. The first matching rule wins; a tag set by hand on a post always wins, and the built-in rules cover the rest."
      />
      {tagRules.length === 0 ? (
        <p className="text-sm text-muted">No rules yet. Example: words “flange, gasket” → product “On-site Machining”.</p>
      ) : (
        <ul className="space-y-2">
          <li className="hidden grid-cols-[1fr_9.5rem_7.5rem_3.5rem_1.75rem] gap-2 text-[11px] font-bold uppercase tracking-wide text-muted sm:grid">
            <span>Words (comma-separated)</span>
            <span>Product</span>
            <span>Category</span>
            <span className="text-right">Posts</span>
            <span />
          </li>
          {tagRules.map((r, i) => (
            <li key={r.id} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[1fr_9.5rem_7.5rem_3.5rem_1.75rem]">
              <input className={`${field} col-span-2 sm:col-span-1`} value={r.words} disabled={!canEdit} placeholder="e.g. flange, gasket" aria-label="Words" onChange={(e) => change(r.id, { words: e.target.value })} />
              <select className={field} value={r.product} disabled={!canEdit} aria-label="Product" onChange={(e) => change(r.id, { product: e.target.value })}>
                <option value="">No change</option>
                {PRODUCTS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <select className={field} value={r.category} disabled={!canEdit} aria-label="Category" onChange={(e) => change(r.id, { category: e.target.value })}>
                <option value="">No change</option>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <span className="tabular text-right text-[13px] text-muted" title="Posts whose caption has one of the words">
                {counts[i]}
              </span>
              {canEdit ? (
                <button type="button" aria-label="Delete rule" onClick={() => setTagRules(tagRules.filter((x) => x.id !== r.id))} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-bad">
                  <X className="size-4" />
                </button>
              ) : (
                <span />
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <Button size="sm" className="mt-3" onClick={add}>
          <Plus className="size-4" /> Add rule
        </Button>
      )}
    </Card>
  );
}
