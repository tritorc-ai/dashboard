"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty, PageHeader, PlatformTag, Select } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { useDashboard } from "@/lib/use-dashboard";
import { fmtDate, fmtNum, sum } from "@/lib/metrics";
import { resolveLinkPosts, slugify } from "@/lib/utm";
import { PLATFORMS, type Platform, type UtmLink } from "@/lib/types";

const input = "h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-sm";
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function api(method: "POST" | "PATCH" | "DELETE", body?: object, query = ""): Promise<UtmLink> {
  const res = await fetch(`/api/utm${query}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Something went wrong");
  return json as UtmLink;
}

function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard unavailable */
        }
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {done ? "Copied" : "Copy"}
    </Button>
  );
}

export default function UtmPage() {
  const { ds, d, reload } = useDashboard();
  const [platform, setPlatform] = useState<Platform>("LinkedIn");
  const [pageUrl, setPageUrl] = useState("https://www.tritorc.com/");
  const [campaign, setCampaign] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<UtmLink | null>(null);
  const [urlDraft, setUrlDraft] = useState<Record<string, string>>({});

  const view = useMemo(() => {
    if (!ds) return null;
    const links = ds.utmLinks ?? [];
    const linkPost = resolveLinkPosts(links, ds.posts);
    const attachedPostIds = new Set(linkPost.values());
    const postsById = new Map(ds.posts.map((p) => [p.id, p]));
    const sessions = new Map<string, { s: number; e: number }>();
    for (const r of ds.web) {
      if (!r.content) continue;
      const cur = sessions.get(r.content) ?? { s: 0, e: 0 };
      cur.s += r.sessions;
      cur.e += r.keyEvents;
      sessions.set(r.content, cur);
    }
    return { links, linkPost, attachedPostIds, postsById, sessions };
  }, [ds]);

  if (!ds || !d || !view) return <PageLoading />;
  const { links, linkPost, attachedPostIds, postsById, sessions } = view;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await reload(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      const link = await api("POST", { platform, pageUrl, campaign, label });
      setCreated(link);
      setLabel("");
    });

  const candidates = (l: UtmLink) =>
    ds.posts
      .filter((p) => p.platform === l.platform && !attachedPostIds.has(p.id) && p.publishedAt.slice(0, 10) >= l.createdAt.slice(0, 10))
      .sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))
      .slice(0, 15);

  // coverage: organic posts in the selected period, and whether a tagged link is attached to each
  const posts = d.inPeriod;
  const tracked = posts.filter((p) => attachedPostIds.has(p.id));
  const untracked = posts.filter((p) => !attachedPostIds.has(p.id)).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const pct = posts.length ? Math.round((tracked.length / posts.length) * 100) : null;

  return (
    <>
      <PageHeader
        title="UTM links"
        description="Before posting, create the tagged link here and paste it into the post. Website visits that arrive through it are then tied to that exact post."
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="1. Create the link" hint="Do this before the post goes out" />
          <form
            className="grid gap-2 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted">Platform</span>
              <Select value={platform} onChange={(e) => setPlatform(e.target.value as Platform)} className="w-full">
                {PLATFORMS.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted">Campaign (optional)</span>
              <Select value={campaign} onChange={(e) => setCampaign(e.target.value)} className="w-full">
                <option value="">None</option>
                {ds.campaigns.map((c) => (
                  <option key={c.id} value={slugify(c.name)}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="text-xs text-muted">Website page the post links to</span>
              <input value={pageUrl} onChange={(e) => setPageUrl(e.target.value)} className={input} placeholder="https://www.tritorc.com/products" />
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className="text-xs text-muted">What is the post? (short name)</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} className={input} placeholder="e.g. Diwali greeting" maxLength={120} />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" variant="primary" disabled={busy || !label.trim()}>
                Create link
              </Button>
            </div>
          </form>
          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-bad/12 px-3 py-2 text-sm text-bad">
              {error}
            </p>
          )}
          {created && (
            <div className="mt-3">
              <p className="mb-1 text-xs text-muted">Paste this into the post ({created.platform}):</p>
              <div className="flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded-lg bg-surface-2 p-2.5 font-mono text-xs">{created.taggedUrl}</code>
                <CopyButton text={created.taggedUrl} />
              </div>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Coverage" hint="Posts in the selected period that have a tracked link" />
          {posts.length ? (
            <>
              <div className="flex items-baseline gap-3">
                <span className="tabular text-3xl font-semibold">{pct}%</span>
                <span className="text-sm text-muted">
                  {tracked.length} of {posts.length} posts have a tracked link attached
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
              </div>
              {untracked.length > 0 && (
                <>
                  <p className="mb-1 mt-4 text-xs font-medium uppercase tracking-wide text-muted">Without a tracked link (latest first)</p>
                  <ul className="max-h-56 space-y-1.5 overflow-y-auto text-sm">
                    {untracked.slice(0, 12).map((p) => (
                      <li key={p.id} className="flex items-center gap-2">
                        <PlatformTag platform={p.platform} />
                        <span className="shrink-0 text-xs text-muted">{fmtDate(p.publishedAt, { year: undefined })}</span>
                        <span className="min-w-0 truncate" title={p.caption}>
                          {short(p.caption, 70)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {untracked.length > 12 && <p className="mt-1 text-xs text-muted">and {untracked.length - 12} more</p>}
                </>
              )}
            </>
          ) : (
            <Empty>No posts in this selection.</Empty>
          )}
          <p className="mt-3 text-xs text-muted">
            Posts older than this tool have no link, so coverage starts low. Posts that carry no website link at all don&apos;t need one.
          </p>
        </Card>
      </div>

      <Card className="mt-4 overflow-x-auto">
        <CardHeader title="2. Attach the published post" hint="After posting, link each tagged link to its post so the visits show up against it" />
        {links.length ? (
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                <th className="py-2 pr-3 font-medium">Created</th>
                <th className="py-2 pr-3 font-medium">Platform</th>
                <th className="py-2 pr-3 font-medium">Post</th>
                <th className="py-2 pr-3 text-right font-medium">Visits</th>
                <th className="py-2 pr-3 text-right font-medium">Enquiries</th>
                <th className="py-2 pr-3 font-medium">Link</th>
                <th className="py-2 pr-3 font-medium">Published post</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody className="tabular">
              {links.map((l) => {
                const pid = linkPost.get(l.id);
                const post = pid ? postsById.get(pid) : undefined;
                const s = sessions.get(l.id);
                const cands = post ? [] : candidates(l);
                return (
                  <tr key={l.id} className="border-b border-line align-top last:border-0">
                    <td className="whitespace-nowrap py-2.5 pr-3">{fmtDate(l.createdAt)}</td>
                    <td className="py-2.5 pr-3">
                      <PlatformTag platform={l.platform} />
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{l.label}</div>
                      {l.campaign && <div className="text-xs text-muted">{l.campaign}</div>}
                    </td>
                    <td className="py-2.5 pr-3 text-right">{s ? fmtNum(s.s) : "0"}</td>
                    <td className="py-2.5 pr-3 text-right">{s ? fmtNum(s.e) : "0"}</td>
                    <td className="py-2.5 pr-3">
                      <CopyButton text={l.taggedUrl} />
                    </td>
                    <td className="py-2.5 pr-3">
                      {post ? (
                        <div className="flex items-center gap-2">
                          <Badge tone="good">Attached</Badge>
                          <span title={post.caption}>{short(post.caption, 50)}</span>
                        </div>
                      ) : l.postUrl ? (
                        <div className="space-y-1">
                          <Badge tone="warn">Not in the data yet</Badge>
                          <p className="max-w-64 text-xs text-muted">
                            {l.platform === "LinkedIn"
                              ? "LinkedIn posts appear after the next LinkedIn export is loaded. It attaches by itself then."
                              : "It attaches by itself once the next sync picks the post up."}
                          </p>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {cands.length > 0 && (
                            <Select
                              aria-label="Pick the published post"
                              value=""
                              disabled={busy}
                              onChange={(e) => e.target.value && void run(() => api("PATCH", { id: l.id, postId: e.target.value }))}
                              className="w-72"
                            >
                              <option value="">Pick the published post…</option>
                              {cands.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {fmtDate(p.publishedAt, { year: undefined })} · {short(p.caption, 45)}
                                </option>
                              ))}
                            </Select>
                          )}
                          <div className="flex gap-1.5">
                            <input
                              value={urlDraft[l.id] ?? ""}
                              onChange={(e) => setUrlDraft((x) => ({ ...x, [l.id]: e.target.value }))}
                              placeholder="or paste the post's own link"
                              aria-label="Published post link"
                              className="h-8 w-56 rounded-lg border border-line bg-surface px-2 text-xs"
                            />
                            <Button
                              size="sm"
                              disabled={busy || !(urlDraft[l.id] ?? "").trim()}
                              onClick={() => void run(() => api("PATCH", { id: l.id, postUrl: urlDraft[l.id] }))}
                            >
                              Attach
                            </Button>
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      {post || l.postUrl ? (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => api("PATCH", { id: l.id, postId: null, postUrl: null }))}>
                          Detach
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Delete link ${l.label}`}
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm(`Delete the link for "${l.label}"? Visits already recorded stay in Google Analytics.`)) void run(() => api("DELETE", undefined, `?id=${l.id}`));
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty>No links yet. Create the first one above.</Empty>
        )}
        <p className="mt-2 text-xs text-muted">
          Visits ({fmtNum(sum(links, (l) => sessions.get(l.id)?.s ?? 0))} in total) come from Google Analytics and appear a few hours after people click. They show against a post once it is attached.
        </p>
      </Card>

      <Card className="mt-4">
        <CardHeader title="How the team uses this" />
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Before posting: create the link here, copy it, paste it in the post (caption or comment).</li>
          <li>Post it as usual.</li>
          <li>Once the post is live, come back and attach it (pick it from the list or paste its link).</li>
        </ol>
        <p className="mt-3 text-xs text-muted">
          Instagram captions can&apos;t hold clickable links: put the tagged link in the bio, a link-in-bio page or a story link instead. A link used on a different platform than the one chosen here will be counted under the wrong source.
        </p>
      </Card>
    </>
  );
}
