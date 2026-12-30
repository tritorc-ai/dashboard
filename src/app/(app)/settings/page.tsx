"use client";

import { useCal, useMe } from "@/components/cal-ui";
import { AutomationsCard } from "@/components/automations-card";
import { AskClaudeCard } from "@/components/ask-claude-card";
import { MetaAdsCard } from "@/components/meta-ads-card";
import { TagRulesCard } from "@/components/tag-rules-card";
import { useEffect, useState } from "react";
import { CircleDot, FileUp, RefreshCw, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, Empty, PageHeader, PlatformTag } from "@/components/ui";
import { PageLoading } from "@/components/loading";
import { useData } from "@/components/data-provider";
import { fmtDate, fmtNum } from "@/lib/metrics";

const LI_PAGES: [string, string][] = [
  ["tritorc-main", "Tritorc (Main)"],
  ["peru", "Tritorc Perú"],
  ["africa", "Tritorc Africa Pipeline Solutions"],
  ["in-action", "Tritorc in Action"],
  ["inc", "Tritorc INC"],
  ["precomtec", "Precomtec"],
  ["ozat", "Ozat 2000 UG"],
];

const CONNECTIONS = [
  { name: "LinkedIn Pages", detail: "Community Management API (requires LinkedIn approval). Until then, upload the Page analytics Excel export in Import LinkedIn export." },
  { name: "YouTube private analytics", detail: "Watch time, impressions and click-through rate live: YouTube Analytics API with OAuth (the channel owner or a manager approves once). Until then they come from the Studio export." },
];

export default function SettingsPage() {
  const { ds, setTarget, hasLocalChanges, resetLocalChanges, reload, syncing, hiddenPosts, restorePost } = useData();
  const hiddenOther = useCal("hidden");
  const { canEdit, isAdmin } = useMe();
  const [account, setAccount] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    saved: { name: string; kind: string; account: string; to?: string | null }[];
    skipped: { name: string; reason: string }[];
    followers?: { account: string; followers: number; asOf: string; estimated: boolean }[];
  } | null>(null);
  const [totals, setTotals] = useState<Record<string, { followers: number; asOf: string } | null>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});

  // the follower totals each LinkedIn page's history is anchored on
  useEffect(() => {
    let live = true;
    fetch("/api/import/linkedin")
      .then((r) => r.json())
      .then((j) => live && setTotals(j.totals ?? {}))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [result]);

  // YouTube Studio and Meta export files (the project's data folder is not on the live server, so they are uploaded here)
  const [xBusy, setXBusy] = useState(false);
  const [xError, setXError] = useState("");
  const [xResult, setXResult] = useState<{ saved: { name: string; as: string }[]; skipped: { name: string; reason: string }[] } | null>(null);

  if (!ds) return <PageLoading />;

  const uploadExports = async (files: FileList | null) => {
    if (!files?.length) return;
    setXError("");
    setXResult(null);
    setXBusy(true);
    try {
      const body = new FormData();
      Array.from(files).forEach((f) => body.append("files", f));
      const res = await fetch("/api/import/exports", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) return setXError(json.error ?? "Upload failed");
      setXResult(json);
      if (json.saved.length) await reload(true);
    } catch {
      setXError("Upload failed. Is the dashboard running?");
    } finally {
      setXBusy(false);
    }
  };

  const pageName = (slug: string) => LI_PAGES.find(([v]) => v === slug)?.[1] ?? slug;
  // pages that should have data but don't (Perú, Precomtec and Ozat aren't run from the connected LinkedIn account, so they are not listed)
  const waiting = ["Tritorc Africa Pipeline Solutions", "Tritorc in Action", "Tritorc INC"].filter((n) => !ds.accounts.some((a) => a.name === n));

  const send = async (body: FormData) => {
    setError("");
    setResult(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/linkedin", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) return setError(json.error ?? "Upload failed");
      setResult(json);
      if (json.saved.length || json.followers?.length) await reload(true);
    } catch {
      setError("Upload failed. Is the dashboard running?");
    } finally {
      setBusy(false);
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const body = new FormData();
    body.set("account", account);
    Array.from(files).forEach((f) => body.append("files", f));
    await send(body);
  };

  const saveTotals = async () => {
    const exact: Record<string, number> = {};
    for (const [slug, v] of Object.entries(draft)) {
      const n = Number(v.replace(/[,\s]/g, ""));
      if (v.trim() && Number.isFinite(n) && n >= 0) exact[slug] = n;
    }
    if (!Object.keys(exact).length) return;
    const body = new FormData();
    body.set("totals", JSON.stringify(exact));
    await send(body);
    setDraft({});
  };

  return (
    <>
      <PageHeader title="Settings & imports" description="Data sources, targets and imports. Real platform data is connected here once access is provided." />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Data source" />
          <div className="flex items-center gap-2 text-sm">
            <Badge tone={ds.source === "sample" ? "warn" : "good"}>{ds.source === "sample" ? "Sample data" : ds.source === "exports" ? "Platform exports" : ds.source === "live" ? "Live APIs" : "Live database"}</Badge>
            <span className="text-muted">Updated {fmtDate(ds.updatedAt)}</span>
          </div>
          <p className="mt-2 text-sm text-muted">
            {ds.source === "sample"
              ? `${ds.posts.length.toLocaleString("en-IN")} generated posts. None of these numbers are Tritorc’s real results.`
              : `${ds.posts.length.toLocaleString("en-IN")} posts and videos from ${ds.accounts.length} accounts, read from the export files in the project’s data folder. Replace or add files there and refresh to update.`}
          </p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {ds.accounts.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2">
                {a.url ? (
                  <a href={a.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:text-brand hover:underline">
                    {a.name}
                  </a>
                ) : (
                  <span className="truncate">{a.name}</span>
                )}
                <PlatformTag platform={a.platform} />
              </li>
            ))}
          </ul>
        </Card>

        {ds.source === "exports" && (
          <Card>
            <CardHeader title={waiting.length ? "Waiting for access" : "Not tracked"} hint={waiting.length ? "Add their export files to the data folder when available" : undefined} />
            {waiting.length > 0 && (
              <ul className="space-y-1.5 text-sm">
                {waiting.map((n) => (
                  <li key={n} className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2">
                    <span>{n}</span>
                    <Badge>LinkedIn · no data yet</Badge>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-muted">Facebook is limited to one page (Tritorc Group); Tritorc Equipments Pvt Ltd is not tracked.</p>
          </Card>
        )}

        <Card>
          <CardHeader
            title="Live connections"
            hint="Refreshed automatically every 10 minutes while this page is open"
            action={
              <Button size="sm" onClick={() => void reload(true)} disabled={syncing} aria-label="Sync live data now">
                <RefreshCw className={syncing ? "size-3.5 animate-spin" : "size-3.5"} /> {syncing ? "Syncing…" : "Sync now"}
              </Button>
            }
          />
          <div className="space-y-4">
            {(
              [
                { key: "youtube", name: "YouTube", unit: "videos", detail: "Views, likes, comments and subscribers are live (subscribers are rounded by YouTube)." },
                { key: "facebook", name: "Facebook", unit: "posts", detail: "Reactions, comments, shares, views, viewers, clicks and followers are live. Metrics Meta refuses show as N/A." },
                { key: "instagram", name: "Instagram", unit: "posts", detail: "Likes, comments, shares, saves, views, reach, followers and audience demographics are live. Metrics Meta refuses show as N/A." },
                { key: "metaAds", name: "Meta Ads", unit: "daily campaign rows", detail: "Spend, impressions, clicks and leads per campaign for the last 90 days." },
                { key: "ga4", name: "Google Analytics (GA4)", unit: "traffic rows", detail: "Social traffic from the last 90 days, with enquiries counted from thank-you pages." },
              ] as const
            ).map(({ key, name, unit, detail }) => {
              const l = ds.live?.[key];
              return (
                <div key={key} className="flex gap-3 text-sm">
                  <CircleDot className={l?.syncedAt && !l.error ? "mt-0.5 size-4 shrink-0 text-good" : "mt-0.5 size-4 shrink-0 text-muted"} />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {name}
                      <Badge tone={l?.error ? "bad" : l?.syncedAt ? "good" : "neutral"}>{l?.error ? "Error" : l?.syncedAt ? "Connected" : "Not connected"}</Badge>
                    </div>
                    {l?.syncedAt && (
                      <p className="text-muted">
                        {fmtNum(l.items ?? 0)} {unit} · last synced {new Date(l.syncedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}. {detail}
                      </p>
                    )}
                    {l?.error && <p role="alert" className="text-bad">{l.error}</p>}
                    {l?.warnings?.length ? (
                      <details className="text-muted">
                        <summary className="cursor-pointer">{l.warnings.length} metric{l.warnings.length > 1 ? "s" : ""} unavailable</summary>
                        <ul className="mt-1 list-disc pl-5">
                          {l.warnings.map((w) => (
                            <li key={w}>{w}</li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {l?.note && <p className="text-muted">{l.note}</p>}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardHeader title="Connections" hint="Not connected yet" />
          <ul className="space-y-3">
            {CONNECTIONS.map((c) => (
              <li key={c.name} className="flex gap-3 text-sm">
                <CircleDot className="mt-0.5 size-4 shrink-0 text-muted" />
                <div className="flex-1">
                  <div className="flex items-center gap-2 font-medium">
                    {c.name} <Badge>Not connected</Badge>
                  </div>
                  <p className="text-muted">{c.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Import YouTube and Meta exports" hint="CSV files from YouTube Studio and Facebook / Instagram" />
          <div className="space-y-3 text-sm">
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-line px-4 py-6 text-center hover:bg-surface-2">
              <FileUp className="size-5 text-muted" />
              <span className="font-medium">{xBusy ? "Uploading…" : "Choose the .csv files"}</span>
              <span className="text-xs text-muted">
                YouTube Studio: Table data.csv (needed) with Chart data.csv and Totals.csv from the same Content export. Meta: the Instagram and Facebook posts and audience-demographics files. Earlier files of the same kind go to an archive folder.
              </span>
              <input type="file" multiple accept=".csv" disabled={xBusy} className="sr-only" onChange={(e) => { void uploadExports(e.target.files); e.target.value = ""; }} />
            </label>
            {xError && <p role="alert" className="text-bad">{xError}</p>}
            {xResult && (
              <ul className="space-y-1">
                {xResult.saved.map((x) => (
                  <li key={x.name} className="text-good">Imported {x.name} · {x.as}</li>
                ))}
                {xResult.skipped.map((x) => (
                  <li key={x.name} className="text-bad">Skipped {x.name}: {x.reason}</li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Import LinkedIn export" hint="Excel files straight from LinkedIn, no converting" />
          <div className="space-y-3 text-sm">
            <select value={account} onChange={(e) => setAccount(e.target.value)} className="h-9 w-full rounded-lg border border-line bg-surface px-2.5" aria-label="LinkedIn page">
              <option value="auto">Detect the page from each file name (recommended)</option>
              {LI_PAGES.map(([v, n]) => (
                <option key={v} value={v}>All files are for {n}</option>
              ))}
            </select>
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-line px-4 py-6 text-center hover:bg-surface-2">
              <FileUp className="size-5 text-muted" />
              <span className="font-medium">{busy ? "Uploading…" : "Choose the .xls files (content, followers, visitors)"}</span>
              <span className="text-xs text-muted">Pick every page’s files at once, in one go. Each replaces that page’s earlier file of the same kind (the old one is kept in an archive folder).</span>
              <input type="file" multiple accept=".xls,.xlsx" disabled={busy} className="sr-only" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
            </label>
            {error && <p role="alert" className="text-bad">{error}</p>}
            {result && (
              <ul className="space-y-1">
                {result.saved.map((x) => (
                  <li key={x.name} className="text-good">Imported {x.name} as {pageName(x.account)} · {x.kind}{x.to ? `, to ${x.to}` : ""}</li>
                ))}
                {result.followers?.map((x) => (
                  <li key={`f-${x.account}`} className="text-muted">
                    {pageName(x.account)}: {fmtNum(x.followers)} followers as of {x.asOf}
                    {x.estimated ? ". Estimated from the new daily gains, because unfollows are not in the export. Type the exact count below." : "."}
                  </li>
                ))}
                {result.skipped.map((x) => (
                  <li key={x.name} className="text-bad">Skipped {x.name}: {x.reason}</li>
                ))}
              </ul>
            )}
            {Object.values(totals).some(Boolean) && (
              <details className="rounded-lg border border-line px-3 py-2">
                <summary className="cursor-pointer font-medium">Follower totals</summary>
                <p className="mt-2 text-xs text-muted">
                  The exports hold daily gains but not the page’s total, so each page’s history is counted back from the total set here. Copy the “Total followers” from the page’s LinkedIn analytics.
                </p>
                <ul className="mt-2 space-y-2">
                  {LI_PAGES.filter(([v]) => totals[v]).map(([v, n]) => (
                    <li key={v} className="flex items-center justify-between gap-3">
                      <label htmlFor={`tot-${v}`} className="min-w-0 truncate">
                        {n} <span className="text-xs text-muted">as of {totals[v]?.asOf}</span>
                      </label>
                      <input
                        id={`tot-${v}`}
                        inputMode="numeric"
                        value={draft[v] ?? ""}
                        placeholder={fmtNum(totals[v]?.followers ?? 0)}
                        onChange={(e) => setDraft((x) => ({ ...x, [v]: e.target.value }))}
                        className="h-9 w-28 shrink-0 rounded-lg border border-line bg-surface px-2.5 text-right tabular"
                      />
                    </li>
                  ))}
                </ul>
                <Button size="sm" className="mt-3" disabled={busy || !Object.values(draft).some((x) => x.trim())} onClick={() => void saveTotals()}>
                  Save totals
                </Button>
              </details>
            )}
            <p className="text-xs text-muted">Facebook, Instagram, YouTube and Google Analytics already sync by themselves.</p>
          </div>
        </Card>

        <Card>
          <CardHeader title="Monthly targets" hint="Shown as progress on the Overview" />
          <ul className="space-y-2.5">
            {ds.targets.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor={t.id}>{t.label}</label>
                <input
                  id={t.id}
                  type="number"
                  min={0}
                  value={t.monthly}
                  onChange={(e) => setTarget(t.id, Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 w-28 rounded-lg border border-line bg-surface px-2.5 text-right tabular"
                />
              </li>
            ))}
          </ul>
        </Card>

        <TagRulesCard />

        {canEdit && <AutomationsCard />}

        {isAdmin && <AskClaudeCard />}

        {isAdmin && <MetaAdsCard />}

        <Card className="lg:col-span-2">
          <CardHeader title="Removed items" />
          <p className="text-sm text-muted">Posts and festivals removed with the bin icon. They stay out of every chart and calendar until you restore them here.</p>
          <ul className="mt-3 space-y-1.5">
            {hiddenPosts.map((h) => (
              <li key={`p-${h.id}`} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate">Post: {h.label || h.id}</span>
                <Button size="sm" onClick={() => void restorePost(h.id)}>Restore</Button>
              </li>
            ))}
            {(hiddenOther.rows ?? []).filter((r) => r.id.startsWith("fest:")).map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate">Festival: {String(r.label)}</span>
                <Button size="sm" onClick={() => void hiddenOther.remove(r.id)}>Restore</Button>
              </li>
            ))}
            {!hiddenPosts.length && !(hiddenOther.rows ?? []).some((r) => r.id.startsWith("fest:")) && <Empty>Nothing removed.</Empty>}
          </ul>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Team access & saved changes" />
          <p className="text-sm text-muted">
            Tags, enquiries, notes, campaigns, targets and planned posts you enter are stored in this browser for now. After the shared database and team login are set up (admins edit and import, viewers read), they will be shared with everyone.
          </p>
          <div className="mt-3">
            {hasLocalChanges ? (
              <Button
                onClick={() => {
                  if (confirm("Remove all tags, notes, campaigns, targets and planned posts saved in this browser?")) resetLocalChanges();
                }}
              >
                <Trash2 className="size-4" /> Clear changes saved in this browser
              </Button>
            ) : (
              <Empty>No local changes saved.</Empty>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
