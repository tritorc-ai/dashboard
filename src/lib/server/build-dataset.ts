import type { Account, DailyPoint, Dataset, FollowerPoint, Post, Target } from "../types";
import { loadFromExports } from "./load-exports";
import { fetchGa4 } from "./ga4-api";
import { fetchMeta, fetchMetaFollowerBackfill, type MetaLive } from "./meta-api";
import { fetchMetaAds } from "./meta-ads";
import { fetchYouTube } from "./youtube-api";
import { readLinks } from "./utm-store";
import { mergeFollowerHistory } from "./follower-store";
import { mergeDaily } from "./daily-store";
import { getLeadDesk, leadDeskConfigured } from "./leaddesk";

/**
 * Dataset = platform exports (history, private analytics) + live API data (fresh numbers).
 * Live sources override the numbers they cover; everything else comes from the exports.
 */
const liveConfigured = () => Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.META_ACCESS_TOKEN?.trim() || process.env.GA4_PROPERTY_ID?.trim() || process.env.META_AD_ACCOUNT_ID?.trim());

/** Starting point when there are no export files: nothing, the live APIs fill it in. */
function emptyLiveBase(): Dataset {
  const targets: Target[] = [
    { id: "t-posts", label: "Posts published", metric: "posts", monthly: 20 },
    { id: "t-eng", label: "Engagements", metric: "engagements", monthly: 1500 },
    { id: "t-fol", label: "Net new followers", metric: "newFollowers", monthly: 250 },
    { id: "t-leads", label: "Qualified leads", metric: "leads", monthly: 5 },
  ];
  return { accounts: [], posts: [], followers: [], campaigns: [], targets, web: [], audience: [], coverage: {}, updatedAt: new Date().toISOString(), source: "live" };
}

export async function buildDataset(opts: { force?: boolean } = {}): Promise<Dataset | null> {
  const fromExports = loadFromExports();
  // no exports and no live source configured: nothing to show (the page falls back to its sample data)
  if (!fromExports && !liveConfigured()) return null;
  const base = fromExports ?? emptyLiveBase();

  const live: NonNullable<Dataset["live"]> = {};
  const [yt, ga, meta, ads] = await Promise.all([fetchYouTube(opts.force), fetchGa4(opts.force), fetchMeta(opts.force), fetchMetaAds(opts.force)]);

  // GA4 live traffic replaces the CSV rows for the dates it covers; older CSV rows stay
  if (!ga.configured) {
    live.ga4 = { note: "Not connected — using the CSV files in data/ga4-exports. Add GA4_PROPERTY_ID and a service-account key to .env.local" };
  } else {
    live.ga4 = { syncedAt: ga.data?.syncedAt, error: ga.error, items: ga.data?.rows.length };
    if (ga.data?.rows.length) {
      const { from, to, rows } = ga.data;
      base.web = base.web.filter((r) => r.date < from || r.date > to).concat(rows);
    }
  }

  if (!ads.configured) {
    live.metaAds = { note: "Not connected — add META_AD_ACCOUNT_ID and a token with the ads_read permission to .env.local" };
  } else {
    live.metaAds = { syncedAt: ads.data?.syncedAt, error: ads.error, items: ads.data?.rows.length };
    if (ads.data) {
      base.ads = ads.data.rows;
      base.adsCurrency = ads.data.currency;
    }
  }

  if (!yt.configured) {
    live.youtube = { note: "Not connected — add YOUTUBE_API_KEY to .env.local" };
  } else {
    live.youtube = { syncedAt: yt.data?.syncedAt, error: yt.error, items: yt.data?.videos.length };
    if (yt.data) mergeYouTube(base, yt.data.videos, yt.data.subscribers, yt.data.syncedAt);
  }

  if (!meta.configured) {
    const note = "Not connected — add META_ACCESS_TOKEN and META_PAGE_ID / META_IG_USER_ID to .env.local";
    live.facebook = { note };
    live.instagram = { note };
  } else {
    const d = meta.data;
    const errs = meta.error?.split(" · ") ?? [];
    const general = d ? undefined : meta.error;
    live.facebook = process.env.META_PAGE_ID?.trim()
      ? { syncedAt: d?.facebook ? d.syncedAt : undefined, items: d?.facebook?.posts.length, error: errs.find((e) => e.startsWith("Facebook")) ?? general, warnings: d?.warnings.filter((w) => w.startsWith("Facebook ")) }
      : { note: "Not connected — add META_PAGE_ID to .env.local" };
    live.instagram = process.env.META_IG_USER_ID?.trim()
      ? { syncedAt: d?.instagram ? d.syncedAt : undefined, items: d?.instagram?.posts.length, error: errs.find((e) => e.startsWith("Instagram")) ?? general, warnings: d?.warnings.filter((w) => w.startsWith("Instagram ")) }
      : { note: "Not connected — add META_IG_USER_ID to .env.local" };
    if (d) mergeMeta(base, d);
  }

  // The APIs only give today's follower count: keep one point per account per day so growth can be drawn over time.
  const today = (iso?: string) => iso?.slice(0, 10);
  const livePoints = base.followers.filter(
    (f) =>
      (f.accountId === "yt-main" && yt.data != null && f.date === today(yt.data.syncedAt)) ||
      (f.accountId === "fb-group" && meta.data?.facebook?.followers != null && f.date === today(meta.data.syncedAt)) ||
      (f.accountId === "ig-group" && meta.data?.instagram?.followers != null && f.date === today(meta.data.syncedAt)),
  );
  const backfill: FollowerPoint[] = [
    ...(meta.data?.facebook?.history ?? []).map((h) => ({ accountId: "fb-group", ...h })),
    ...(meta.data?.instagram?.history ?? []).map((h) => ({ accountId: "ig-group", ...h })),
  ];
  if (livePoints.length) base.followers = await mergeFollowerHistory(base.followers, livePoints, backfill);
  // Meta keeps two years of follower insights: fetch the days older than the saved history once, so a period starts from
  // the real count on its first day. The store keeps them, so later syncs skip this.
  if (meta.data && livePoints.length) {
    const older = await fetchMetaFollowerBackfill(base.followers);
    if (older.length) base.followers = await mergeFollowerHistory(base.followers, [], older);
  }

  // Daily account-level numbers (reach, engagements, new followers) up to today; saved so the history outgrows Meta's one-month window.
  const dailyNew: DailyPoint[] = [
    ...(meta.data?.facebook?.daily ?? []).map((x) => ({ accountId: "fb-group", ...x })),
    ...(meta.data?.instagram?.daily ?? []).map((x) => ({ accountId: "ig-group", ...x })),
  ];
  const daily = await mergeDaily(dailyNew);
  if (daily.length) base.daily = daily;

  // Lead Desk (the CRM): real leads, quotations and sales for the sales funnel. A failure here never blocks the rest.
  if (!leadDeskConfigured()) {
    live.leadDesk = { note: "Not connected — add LEADDESK_API_URL and LEADDESK_API_KEY to .env.local" };
  } else {
    try {
      const ld = await getLeadDesk(opts.force);
      base.leads = ld.funnel;
      live.leadDesk = { syncedAt: ld.generatedAt, items: ld.funnel.length };
    } catch (e) {
      live.leadDesk = { error: e instanceof Error ? e.message : "Lead Desk could not be reached" };
    }
  }

  const syncTimes = [yt.data?.syncedAt, meta.data?.syncedAt].filter((x): x is string => !!x).sort();
  if (syncTimes.length) base.updatedAt = syncTimes[syncTimes.length - 1];
  base.live = live;
  base.utmLinks = await readLinks().catch(() => []);
  // live-only dataset that came back empty (keys wrong, quota, network): behave as if nothing was connected
  if (!fromExports && !base.posts.length && !base.web.length && !base.ads?.length) return null;
  return base;
}

function mergeYouTube(ds: Dataset, videos: Post[], subscribers: number | null, syncedAt: string) {
  const existing = new Map(ds.posts.filter((p) => p.platform === "YouTube").map((p) => [p.id, p]));

  for (const v of videos) {
    const old = existing.get(v.id);
    if (!old) {
      ds.posts.push(v); // a video newer than the last Studio export
      continue;
    }
    // fresh numbers + exact publish time from the API; Studio-only metrics stay from the export
    old.videoViews = v.videoViews;
    old.likes = v.likes;
    old.comments = v.comments;
    old.publishedAt = v.publishedAt;
    old.timeKnown = true;
    old.engagementKnown = true;
    old.caption = v.caption || old.caption;
    old.format = v.format;
    old.hashtags = v.hashtags.length ? v.hashtags : old.hashtags;
  }
  ds.posts.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));

  if (!ds.accounts.some((a) => a.id === "yt-main")) {
    const acc: Account = { id: "yt-main", platform: "YouTube", name: "Tritorc Equipments", url: "https://www.youtube.com/@TritorcEquipments" };
    ds.accounts.push(acc);
  }
  if (subscribers != null) {
    const today = syncedAt.slice(0, 10);
    const rest: FollowerPoint[] = ds.followers.filter((f) => f.accountId !== "yt-main");
    ds.followers = [...rest, { accountId: "yt-main", date: today, followers: subscribers }];
  }
  if (ds.coverage) {
    const last = videos.map((v) => v.publishedAt.slice(0, 10)).sort().at(-1);
    ds.coverage["yt-main"] = { from: ds.coverage["yt-main"]?.from ?? "2019-10-22", to: last ?? ds.coverage["yt-main"]?.to ?? "" };
  }
}

/** Export post IDs and live Graph IDs differ in shape (`<pageId>_<postId>` vs `<postId>`): compare the last segment, then the permalink. */
const idKey = (id: string) => id.replace(/^(fb|ig)-/, "").split("_").at(-1) ?? id;
const linkKey = (u: string) => u.split("?")[0].replace(/\/+$/, "").toLowerCase();

function mergeMetaPosts(ds: Dataset, platform: "Facebook" | "Instagram", live: Post[]) {
  const existing = ds.posts.filter((p) => p.platform === platform);
  const byId = new Map(existing.map((p) => [idKey(p.id), p]));
  const byLink = new Map(existing.filter((p) => p.url && p.url !== "#").map((p) => [linkKey(p.url), p]));

  for (const v of live) {
    const old = byId.get(idKey(v.id)) ?? byLink.get(linkKey(v.url));
    if (!old) {
      ds.posts.push(v); // newer than the last export
      continue;
    }
    // live numbers win where Meta returned them; otherwise keep what the export had
    old.likes = v.likes;
    old.comments = v.comments;
    old.shares = v.shares || old.shares;
    old.engagementKnown = true;
    old.impressions = v.impressions ?? old.impressions;
    old.reach = v.reach ?? old.reach;
    old.saves = v.saves ?? old.saves;
    old.clicks = v.clicks ?? old.clicks;
    old.videoViews = v.videoViews ?? old.videoViews;
    if (v.url !== "#") old.url = v.url;
  }
}

function mergeMeta(ds: Dataset, meta: MetaLive) {
  const parts = [
    { id: "fb-group", platform: "Facebook" as const, name: "Tritorc Group", url: "https://www.facebook.com/profile.php?id=61580668880212", data: meta.facebook },
    { id: "ig-group", platform: "Instagram" as const, name: "Tritorc Group", url: "https://www.instagram.com/tritorcgroup/", data: meta.instagram },
  ];
  for (const { id, platform, name, url, data } of parts) {
    if (!data) continue;
    // the account may exist only live (no export loaded for it)
    if (!ds.accounts.some((a) => a.id === id)) ds.accounts.push({ id, platform, name, url });
    if (ds.coverage && !ds.coverage[id]) {
      const first = data.posts.map((p) => p.publishedAt.slice(0, 10)).sort()[0];
      ds.coverage[id] = { from: first ?? "1970-01-01", to: first ?? "" };
    }
    mergeMetaPosts(ds, platform, data.posts);
    if (data.followers != null) {
      const today = meta.syncedAt.slice(0, 10);
      ds.followers = [...ds.followers.filter((f) => !(f.accountId === id && f.date === today)), { accountId: id, date: today, followers: data.followers }];
    }
    const last = data.posts.map((p) => p.publishedAt.slice(0, 10)).sort().at(-1);
    const cur = ds.coverage?.[id];
    if (cur && last && last > cur.to) cur.to = last;
  }
  ds.posts.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));

  // live follower demographics replace the exported ones, card by card: a card Meta does not answer (Facebook's age and
  // gender) stays as the export has it
  if (meta.audience.length) {
    const live = new Set(meta.audience.map((a) => `${a.accountId}|${a.dimension}`));
    ds.audience = [...ds.audience.filter((a) => !live.has(`${a.accountId}|${a.dimension}`)), ...meta.audience];
  }
}
