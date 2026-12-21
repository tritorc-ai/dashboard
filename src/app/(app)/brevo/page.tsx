"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { cn } from "@/lib/cn";
import { downloadCsv, toCsv } from "@/lib/csv";
import type { BrevoCampaign, BrevoCampaignDetail, BrevoLive, BrevoResult } from "@/lib/server/brevo-api";
import { fetchBrevo, STALE_RETRY_MS } from "@/lib/brevo-client";
import { BrevoPlanSheet } from "./plan-sheet";
import { AuthTab, ReadinessStatusLine, ReadinessTab, useReadiness } from "./readiness-ui";
import { GateTab, SetupTab, WarmupTab } from "./readiness-more";
import { CohortsTab, ContactsTab, type ContactsFocus } from "./contacts-ui";

type View = "data" | "plan" | "ready" | "auth" | "warm" | "cohorts" | "contacts" | "gate" | "setup";
/** the views that are about readiness, not about Brevo's own numbers */
const VIEWS: readonly (readonly [View, string])[] = [
  ["data", "Live Brevo data"],
  ["plan", "Planning calendar"],
  ["ready", "Readiness"],
  ["auth", "Authentication"],
  ["warm", "Warm-up"],
  ["cohorts", "Cohorts"],
  ["contacts", "Contacts"],
  ["gate", "Launch gate"],
  ["setup", "Thresholds & setup"],
];
const OVERVIEW =
  "Brevo reports what was sent and what happened to it. This section adds what Brevo cannot say on its own: whether the domain passes independent SPF, DKIM and DMARC checks, whether the sender, the contact data and the warm-up volume are ready, and whether a campaign may go out. Each check shows Pass, Warning, Fail or Unknown with its evidence, source, owner and fix; Unknown counts as not passed, and \"delivered\" means a server accepted the mail, not that it reached the inbox.";

type Cell = string | number;
interface Col {
  label: string;
  width: string;
  num?: boolean;
  date?: boolean;
}
interface Sheet {
  name: string;
  cols: Col[];
  rows: Cell[][];
  /** campaign id per row: clicking the row opens its detail panel */
  ids?: number[];
  note?: string;
}

const letter = (i: number) => String.fromCharCode(65 + i);
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "-");
const fmtDate = (d: string) => (d ? d.slice(0, 10).split("-").reverse().join("-") : "");
const n = (v: number) => v.toLocaleString("en-IN");

const PERIODS = [
  { id: "all", label: "All time", days: 0 },
  { id: "30", label: "Last 30 days", days: 30 },
  { id: "90", label: "Last 90 days", days: 90 },
  { id: "365", label: "Last 12 months", days: 365 },
];

const CAMPAIGN_COLS: Col[] = [
  { label: "Date", width: "w-28", date: true },
  { label: "Campaign", width: "w-72" },
  { label: "Subject", width: "w-80" },
  { label: "Sender", width: "w-36" },
  { label: "Tag", width: "w-28" },
  { label: "Sent", width: "w-20", num: true },
  { label: "Delivered", width: "w-24", num: true },
  { label: "Delivery rate", width: "w-28", num: true },
  { label: "Opens", width: "w-20", num: true },
  { label: "Open rate", width: "w-24", num: true },
  { label: "Total opens", width: "w-24", num: true },
  { label: "Apple MPP opens", width: "w-32", num: true },
  { label: "Clicks", width: "w-20", num: true },
  { label: "Click rate", width: "w-24", num: true },
  { label: "Clickers", width: "w-20", num: true },
  { label: "Soft bounces", width: "w-28", num: true },
  { label: "Hard bounces", width: "w-28", num: true },
  { label: "Unsubscribed", width: "w-28", num: true },
  { label: "Complaints", width: "w-24", num: true },
];
const campaignRow = (c: BrevoCampaign): Cell[] => [
  c.date, c.name, c.subject, c.sender, c.tag, c.sent, c.delivered, pct(c.delivered, c.sent), c.opens, pct(c.opens, c.delivered), c.totalOpens, c.appleMpp,
  c.clicks, pct(c.clicks, c.delivered), c.clickers, c.softBounces, c.hardBounces, c.unsubscribes, c.complaints,
];
const SUMMARY_LABELS: Record<string, string> = {
  requests: "Emails requested",
  delivered: "Delivered",
  hardBounces: "Hard bounces",
  softBounces: "Soft bounces",
  blocked: "Blocked",
  invalid: "Invalid",
  deferred: "Deferred",
  opens: "Opens (all)",
  uniqueOpens: "Opens (unique)",
  clicks: "Clicks (all)",
  uniqueClicks: "Clicks (unique)",
  spamReports: "Spam reports",
  unsubscribed: "Unsubscribed",
  loadedByProxy: "Opened by a mail privacy proxy",
  error: "Errors",
};

function sheetsOf(d: BrevoLive, days: number): Sheet[] {
  const since = days ? new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) : "";
  const inPeriod = (c: BrevoCampaign) => !since || c.date >= since;
  const sent = d.campaigns.filter((c) => c.status === "sent" && inPeriod(c));
  const upcoming = d.campaigns.filter((c) => c.status === "queued" || c.status === "in_process" || c.status === "scheduled").sort((a, b) => a.date.localeCompare(b.date));
  const drafts = d.campaigns.filter((c) => c.status === "draft");
  const other = d.campaigns.filter((c) => !["sent", "queued", "in_process", "scheduled", "draft"].includes(c.status));
  const t = d.transactional;
  return [
    { name: "Sent campaigns", cols: CAMPAIGN_COLS, rows: sent.map(campaignRow), ids: sent.map((c) => c.id), note: "Click a row for its links, devices and per-list numbers." },
    { name: "Scheduled", cols: [{ label: "Planned for", width: "w-28", date: true }, ...CAMPAIGN_COLS.slice(1, 5), { label: "Status", width: "w-28" }], rows: upcoming.map((c) => [c.date, c.name, c.subject, c.sender, c.tag, c.status]), ids: upcoming.map((c) => c.id) },
    { name: "Drafts", cols: [...CAMPAIGN_COLS.slice(1, 5), { label: "Type", width: "w-28" }], rows: drafts.map((c) => [c.name, c.subject, c.sender, c.tag, c.type]), ids: drafts.map((c) => c.id) },
    { name: "Cancelled & other", cols: [{ label: "Date", width: "w-28", date: true }, ...CAMPAIGN_COLS.slice(1, 4), { label: "Status", width: "w-28" }], rows: other.map((c) => [c.date, c.name, c.subject, c.sender, c.status]), ids: other.map((c) => c.id) },
    {
      name: "Contacts (latest 1000)",
      cols: [
        { label: "Email", width: "w-64" },
        { label: "Name", width: "w-44" },
        { label: "Company", width: "w-48" },
        { label: "Country", width: "w-32" },
        { label: "Industry", width: "w-40" },
        { label: "Lists", width: "w-64" },
        { label: "Email blocked", width: "w-28" },
        { label: "Added", width: "w-28", date: true },
        { label: "Modified", width: "w-28", date: true },
      ],
      rows: d.contacts.recent.map((c) => [c.email, c.name, c.company, c.country, c.industry, c.lists, c.blocked ? "Yes" : "No", c.createdAt, c.modifiedAt]),
      note: `Brevo has ${n(d.contacts.total)} contacts. The newest 1,000 are listed here; use Brevo's own Contacts page to filter all of them.`,
    },
    {
      name: "Lists",
      cols: [
        { label: "List", width: "w-80" },
        { label: "Folder", width: "w-52" },
        { label: "Contacts", width: "w-28", num: true },
        { label: "Unsubscribed", width: "w-32", num: true },
      ],
      rows: d.lists.map((l) => [l.name, l.folder, l.contacts, l.unsubscribed]),
      note: "A contact can be on several lists, so list sizes add up to more than the number of contacts.",
    },
    { name: "Folders", cols: [{ label: "Folder", width: "w-80" }, { label: "Contacts", width: "w-28", num: true }], rows: d.folders.map((f) => [f.name, f.contacts]) },
    { name: "Segments", cols: [{ label: "Segment", width: "w-64" }, { label: "Group", width: "w-52" }, { label: "Updated", width: "w-28", date: true }], rows: d.segments.map((s) => [s.name, s.category, s.updatedAt]) },
    {
      name: "Blocked contacts",
      cols: [{ label: "Email", width: "w-72" }, { label: "Reason", width: "w-96" }, { label: "Blocked on", width: "w-28", date: true }, { label: "Sender", width: "w-56" }],
      rows: d.blocked.map((b) => [b.email, b.reason, b.blockedAt, b.sender]),
      note: "Contacts Brevo will no longer email: bounced, unsubscribed or reported as spam.",
    },
    {
      name: "Companies",
      cols: [{ label: "Company", width: "w-64" }, { label: "Domain", width: "w-56" }, { label: "Contacts", width: "w-24", num: true }, { label: "Added", width: "w-28", date: true }],
      rows: d.companies.map((c) => [c.name, c.domain, c.contacts, c.createdAt]),
      note: d.companies.length >= 5000 ? "Shows the first 5,000 companies; Brevo has more. Use Brevo's own Companies page for the rest." : undefined,
    },
    {
      name: "Templates",
      cols: [{ label: "Template", width: "w-72" }, { label: "Subject", width: "w-96" }, { label: "Sender", width: "w-40" }, { label: "Tag", width: "w-28" }, { label: "Active", width: "w-20" }, { label: "Modified", width: "w-28", date: true }],
      rows: d.templates.map((x) => [x.name, x.subject, x.sender, x.tag, x.active ? "Yes" : "No", x.modifiedAt]),
    },
    {
      name: "Senders & domains",
      cols: [{ label: "Type", width: "w-24" }, { label: "Name / domain", width: "w-64" }, { label: "Email / provider", width: "w-64" }, { label: "Status", width: "w-44" }],
      rows: [
        ...d.domains.map((x): Cell[] => ["Domain", x.domain, x.provider, x.authenticated && x.verified ? "Authenticated" : x.verified ? "Verified, not authenticated" : "Not verified"]),
        ...d.senders.map((x): Cell[] => ["Sender", x.name, x.email, x.active ? "Active" : "Inactive"]),
      ],
    },
    {
      name: "Transactional summary",
      cols: [{ label: "Measure (last 90 days)", width: "w-72" }, { label: "Count", width: "w-28", num: true }],
      rows: Object.entries(t.summary).map(([k, v]) => [SUMMARY_LABELS[k] ?? k, v]),
    },
    {
      name: "Transactional daily",
      cols: [
        { label: "Date", width: "w-28", date: true },
        { label: "Requests", width: "w-24", num: true },
        { label: "Delivered", width: "w-24", num: true },
        { label: "Opens", width: "w-24", num: true },
        { label: "Clicks", width: "w-24", num: true },
        { label: "Bounces", width: "w-24", num: true },
        { label: "Blocked", width: "w-24", num: true },
        { label: "Spam reports", width: "w-28", num: true },
      ],
      rows: t.daily.map((x) => [x.date, x.requests, x.delivered, x.opens, x.clicks, x.bounces, x.blocked, x.spam]),
      note: "Brevo returns at most 30 days of daily numbers.",
    },
    {
      name: "Email events",
      cols: [{ label: "Time", width: "w-44" }, { label: "Event", width: "w-28" }, { label: "Recipient", width: "w-64" }, { label: "Subject", width: "w-96" }, { label: "From", width: "w-56" }, { label: "Template", width: "w-24", num: true }],
      rows: t.events.map((e) => [e.date.replace("T", " ").slice(0, 16), e.event, e.email, e.subject, e.from, e.templateId]),
      note: "The latest 500 transactional email events of the last 30 days: delivered, opened, clicked, bounced.",
    },
    {
      name: "Automations",
      cols: [{ label: "Note", width: "w-[48rem]" }],
      rows: [["Brevo does not share automations (workflows) through its API, so they cannot be shown here. Open Automations in Brevo to see them."]],
    },
  ];
}

export default function BrevoPage() {
  const [res, setRes] = useState<BrevoResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetName, setSheetName] = useState("Sent campaigns");
  const [period, setPeriod] = useState("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [view, setView] = useState<View>("data");
  const readiness = useReadiness();
  // opening the Contacts tab from a cohort: which list or folder to start on (the key restarts the explorer)
  const [focus, setFocus] = useState<{ f: ContactsFocus | null; n: number }>({ f: null, n: 0 });

  const load = useCallback(async (refresh = false, quiet = false) => {
    if (!quiet) setBusy(true);
    try {
      setRes(await fetchBrevo(refresh));
    } catch {
      if (!quiet) setRes({ configured: true, error: "Could not reach the dashboard server." });
    } finally {
      if (!quiet) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // an old copy is shown at once while the server fetches a fresh one; pick that up quietly
  useEffect(() => {
    if (!res?.stale) return;
    const t = setTimeout(() => void load(false, true), STALE_RETRY_MS);
    return () => clearTimeout(t);
  }, [res, load]);

  const data = res?.data;
  const days = PERIODS.find((p) => p.id === period)?.days ?? 0;
  const sheets = useMemo(() => (data ? sheetsOf(data, days) : []), [data, days]);
  const sheet = sheets.find((s) => s.name === sheetName) ?? sheets[0];

  const shown = useMemo(() => {
    if (!sheet) return [];
    const needle = q.trim().toLowerCase();
    let idx = sheet.rows.map((_, i) => i);
    if (needle) idx = idx.filter((i) => sheet.rows[i].join(" ").toLowerCase().includes(needle));
    if (sort) {
      const { col, dir } = sort;
      const num = sheet.cols[col].num;
      idx.sort((a, b) => {
        const x = sheet.rows[a][col];
        const y = sheet.rows[b][col];
        return (num ? (parseFloat(String(x)) || 0) - (parseFloat(String(y)) || 0) : String(x).localeCompare(String(y))) * dir;
      });
    }
    return idx;
  }, [sheet, q, sort]);

  const totals = useMemo(() => {
    if (!data) return null;
    const since = days ? new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) : "";
    const c = data.campaigns.filter((x) => x.status === "sent" && (!since || x.date >= since));
    const sum = (f: (x: BrevoCampaign) => number) => c.reduce((t, x) => t + f(x), 0);
    const sent = sum((x) => x.sent);
    const delivered = sum((x) => x.delivered);
    return [
      ["Campaigns sent", n(c.length)],
      ["Emails sent", n(sent)],
      ["Delivery rate", pct(delivered, sent)],
      ["Open rate", pct(sum((x) => x.opens), delivered)],
      ["Click rate", pct(sum((x) => x.clicks), delivered)],
      ["Bounce rate", pct(sum((x) => x.softBounces + x.hardBounces), sent)],
      ["Unsubscribed", n(sum((x) => x.unsubscribes))],
      ["Contacts", n(data.contacts.total)],
      ["Blocked contacts", n(data.blockedTotal)],
      [`Sends left (to ${fmtDate(data.account.planEnds)})`, n(data.account.planCredits)],
    ];
  }, [data, days]);

  const exportCsv = () =>
    sheet &&
    downloadCsv(`tritorc-brevo-${sheet.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.csv`, toCsv(sheet.cols.map((c) => c.label), shown.map((i) => sheet.rows[i])));

  const sortBy = (col: number) => setSort((s) => (s?.col === col ? (s.dir === 1 ? { col, dir: -1 } : null) : { col, dir: 1 }));

  return (
    <>
      <PageHeader
        title="Brevo"
        description={OVERVIEW}
        actions={
          view !== "data" ? undefined : (
          <>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search"
              aria-label="Search Brevo data"
              className="h-8 w-40 rounded-[4px] border-2 border-ink bg-surface px-2.5 text-[13px] font-semibold outline-none focus:border-brand"
            />
            <select
              aria-label="Campaign period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="h-8 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold"
            >
              {PERIODS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <Button size="sm" onClick={() => void load(true)} disabled={busy}>
              <RefreshCw className={cn("size-4", busy && "animate-spin")} /> Sync now
            </Button>
            <Button size="sm" onClick={exportCsv} disabled={!sheet || !shown.length}>
              <Download className="size-4" /> CSV
            </Button>
          </>
          )
        }
      />

      <ReadinessStatusLine api={readiness} onOpen={() => setView("ready")} />

      <div role="tablist" aria-label="Brevo views" className="mb-4 inline-flex max-w-full overflow-x-auto rounded-[4px] border-2 border-ink">
        {VIEWS.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={view === id}
            onClick={() => setView(id)}
            className={cn("shrink-0 px-4 py-1.5 text-[13px] font-bold", view === id ? "bg-brand text-white" : "bg-surface hover:bg-surface-2")}
          >
            {label}
          </button>
        ))}
      </div>
      {(view === "data" || view === "plan" || view === "cohorts" || view === "contacts") && (
        <p className="-mt-2 mb-3 max-w-3xl text-[13px] text-muted">
          {view === "plan"
            ? "Plan the team's email sends in a sheet: date, campaign, subject, audience, owner and status. Link a row to its Brevo campaign number to see how it did."
            : view === "cohorts"
              ? "Brevo's folders and lists as cohorts: size, blocked share, bounces and unsubscribes of the mail each one got, and a verdict on whether to clean it before sending."
              : view === "contacts"
                ? "Browse the contact base a page at a time: filter by list, folder, blocked status, missing fields and date. Email addresses are masked unless you are an administrator or editor and choose to show them."
                : "Everything Brevo shares with the dashboard, read live and shown as sheets: campaigns, contacts, lists, segments, templates, senders, transactional email and more. Click a heading to sort."}
        </p>
      )}

      {view === "ready" ? (
        <ReadinessTab api={readiness} />
      ) : view === "auth" ? (
        <AuthTab api={readiness} />
      ) : view === "warm" ? (
        <WarmupTab api={readiness} />
      ) : view === "cohorts" ? (
        <CohortsTab
          onOpen={(f) => {
            setFocus((p) => ({ f, n: p.n + 1 }));
            setView("contacts");
          }}
        />
      ) : view === "contacts" ? (
        <ContactsTab key={focus.n} focus={focus.f} />
      ) : view === "gate" ? (
        <GateTab api={readiness} />
      ) : view === "setup" ? (
        <SetupTab api={readiness} />
      ) : view === "plan" ? (
        <BrevoPlanSheet listNames={data?.lists.map((l) => l.name) ?? []} campaigns={data?.campaigns ?? []} />
      ) : (
      <>
      {res && !res.configured && (
        <div className="mb-3 rounded-[4px] border-2 border-ink bg-[#ffe9a8] px-4 py-3 text-[13px] text-[#111]">
          <p className="font-bold">Brevo is not connected yet.</p>
          <ol className="mt-1 list-decimal pl-5">
            <li>In Brevo, open the menu at the top right, then SMTP &amp; API, then the API keys tab, and generate a new key.</li>
            <li>
              Add it to the dashboard&apos;s <code>.env.local</code> as <code>BREVO_API_KEY=your-key</code> and restart the dashboard.
            </li>
          </ol>
        </div>
      )}
      {res?.error && (
        <p role="alert" className="mb-3 rounded-[4px] border-2 border-ink bg-[#ffb4ab] px-3 py-2 text-[13px] text-[#111]">
          {res.error}
        </p>
      )}
      {!!data?.warnings.length && (
        <div role="alert" className="mb-3 rounded-[4px] border-2 border-ink bg-[#ffe9a8] px-3 py-2 text-[13px] text-[#111]">
          Some parts could not be loaded from Brevo:
          {data.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}

      {totals && (
        <div className="kpis mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {totals.map(([label, value]) => (
            <section key={label} className="p-3">
              <p className="text-[11px] font-bold uppercase tracking-wide">{label}</p>
              <p className="mt-1 text-[22px] font-extrabold leading-none">{value}</p>
            </section>
          ))}
        </div>
      )}

      <div className="overflow-hidden rounded-[4px] border-2 border-ink bg-surface shadow-[var(--shadow)]">
        <div className="max-h-[68vh] overflow-auto">
          <table className="w-max min-w-full border-collapse text-left">
            <thead className="sticky top-0 z-10">
              <tr className="bg-surface-2 text-center text-[11px] font-semibold text-muted">
                <th className="sticky left-0 z-20 w-12 border border-line bg-surface-2" />
                {(sheet?.cols ?? []).map((c, i) => (
                  <th key={c.label} className="border border-line px-2 py-0.5">
                    {letter(i)}
                  </th>
                ))}
              </tr>
              <tr className="bg-surface-2 text-[12px] font-bold">
                <th className="sticky left-0 z-20 border border-line bg-surface-2" />
                {(sheet?.cols ?? []).map((c, i) => (
                  <th key={c.label} className={cn("border border-line p-0", c.width)}>
                    <button type="button" onClick={() => sortBy(i)} className={cn("w-full px-2 py-1.5 hover:bg-brand-soft/60", c.num ? "text-right" : "text-left")}>
                      {c.label}
                      {sort?.col === i && <span className="ml-1 text-brand">{sort.dir === 1 ? "▲" : "▼"}</span>}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!res && (
                <tr>
                  <td colSpan={20} className="p-6 text-center text-sm text-muted">
                    Loading…
                  </td>
                </tr>
              )}
              {sheet &&
                shown.map((ri, idx) => {
                  const r = sheet.rows[ri];
                  const id = sheet.ids?.[ri];
                  return (
                    <tr
                      key={ri}
                      onClick={id ? () => setOpen(id) : undefined}
                      className={cn("odd:bg-surface even:bg-surface-2/30 hover:bg-brand-soft/50", id && "cursor-pointer")}
                    >
                      <td className="sticky left-0 z-[1] border border-line bg-surface-2 px-2 text-center text-[11px] font-semibold text-muted">{idx + 1}</td>
                      {r.map((v, i) => (
                        <td key={i} className="border border-line p-0">
                          <span className={cn("block truncate px-2 py-1.5 text-[13px]", sheet.cols[i].num && "text-right tabular-nums")} title={String(v)}>
                            {sheet.cols[i].num && typeof v === "number" ? n(v) : sheet.cols[i].date ? fmtDate(String(v)) : v}
                          </span>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              {res?.configured && data && sheet && !shown.length && (
                <tr>
                  <td colSpan={20} className="p-8 text-center text-sm text-muted">
                    No rows{q ? " match" : " yet"}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div role="tablist" aria-label="Sheets" className="flex overflow-x-auto border-t-2 border-ink bg-surface-2">
          {sheets.map((s) => {
            const on = s.name === sheet?.name;
            return (
              <button
                key={s.name}
                role="tab"
                aria-selected={on}
                onClick={() => {
                  setSheetName(s.name);
                  setSort(null);
                }}
                className={cn(
                  "shrink-0 border-r border-line px-4 py-2 text-[13px]",
                  on ? "bg-surface font-bold text-brand shadow-[inset_0_-3px_0_var(--brand)]" : "text-muted hover:bg-surface hover:text-ink",
                )}
              >
                {s.name}
                <span className="ml-1.5 text-[11px] text-muted">{s.name === "Automations" ? "" : s.rows.length}</span>
              </button>
            );
          })}
        </div>
      </div>
      {sheet?.note && <p className="mt-3 text-xs text-muted">{sheet.note}</p>}
      {data && (
        <p className="mt-2 text-xs text-muted">
          {data.account.name} · synced {new Date(data.syncedAt).toLocaleString()}. Open and click rates are unique opens and clicks divided by delivered emails, as in Brevo. Security scanners and Apple Mail privacy inflate both, so treat them as upper limits.
        </p>
      )}

      {open && data && <CampaignPanel id={open} data={data} onClose={() => setOpen(null)} />}
      </>
      )}
    </>
  );
}

function CampaignPanel({ id, data, onClose }: { id: number; data: BrevoLive; onClose: () => void }) {
  const [d, setD] = useState<BrevoCampaignDetail | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/brevo/campaign?id=${id}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? "Failed");
        if (live) setD(j as BrevoCampaignDetail);
      })
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [id]);
  const listName = (lid: number) => data.lists.find((l) => l.id === lid)?.name ?? `List ${lid}`;
  const mini = "mt-4 text-[11px] font-bold uppercase tracking-wide text-muted";
  const row = "flex justify-between gap-3 border-b border-line py-1 text-[13px]";
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={onClose}>
      <aside onClick={(e) => e.stopPropagation()} className="h-full w-full max-w-md overflow-y-auto border-l-2 border-ink bg-surface p-5 shadow-[var(--shadow)]">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-serif text-lg font-bold">{d?.name ?? "Campaign"}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="p-1 hover:text-brand">
            <X className="size-5" />
          </button>
        </div>
        {err && <p className="mt-3 text-sm text-bad">{err}</p>}
        {!d && !err && <p className="mt-3 text-sm text-muted">Loading…</p>}
        {d && (
          <>
            <p className="mt-1 text-sm">{d.subject}</p>
            {d.previewText && <p className="text-xs text-muted">{d.previewText}</p>}
            <div className="mt-3">
              {[
                ["Status", d.status],
                ["Sent", fmtDate(d.sentDate) || (d.scheduledAt ? `Planned ${fmtDate(d.scheduledAt)}` : "-")],
                ["Created", fmtDate(d.createdAt)],
                ["Sender", d.sender],
                ["Reply to", d.replyTo],
                ["Tag", d.tag || "-"],
                ["Lists", d.listIds.map(listName).join(", ") || "-"],
              ].map(([k, v]) => (
                <div key={k} className={row}>
                  <span className="text-muted">{k}</span>
                  <span className="text-right font-semibold">{v}</span>
                </div>
              ))}
            </div>
            {d.shareLink && (
              <a href={d.shareLink} target="_blank" rel="noreferrer" className="mt-2 inline-block text-[13px] font-bold text-brand underline">
                View the email as sent
              </a>
            )}

            <p className={mini}>Per list</p>
            {d.byList.length ? (
              d.byList.map((l) => (
                <div key={l.listId} className={row}>
                  <span>{listName(l.listId)}</span>
                  <span className="text-right tabular-nums">
                    {n(l.sent)} sent · {pct(l.opens, l.delivered)} opened · {pct(l.clicks, l.delivered)} clicked
                  </span>
                </div>
              ))
            ) : (
              <p className="text-[13px] text-muted">No per-list numbers.</p>
            )}

            <p className={mini}>Links clicked</p>
            {d.links.some((x) => x.clicks) ? (
              d.links.filter((x) => x.clicks).map((l) => (
                <div key={l.url} className={row}>
                  <a href={l.url} target="_blank" rel="noreferrer" className="min-w-0 truncate hover:text-brand hover:underline" title={l.url}>
                    {l.url}
                  </a>
                  <span className="tabular-nums">{n(l.clicks)}</span>
                </div>
              ))
            ) : (
              <p className="text-[13px] text-muted">Brevo has no per-link clicks for this campaign. It links to {d.links.length} address{d.links.length === 1 ? "" : "es"}.</p>
            )}

            {[
              ["Devices", d.devices],
              ["Browsers", d.browsers],
            ].map(([title, items]) => (
              <div key={title as string}>
                <p className={mini}>{title as string}</p>
                {(items as BrevoCampaignDetail["devices"]).length ? (
                  (items as BrevoCampaignDetail["devices"]).map((x) => (
                    <div key={x.name} className={row}>
                      <span>{x.name}</span>
                      <span className="tabular-nums">{n(x.opens)} opens · {n(x.clicks)} clicks</span>
                    </div>
                  ))
                ) : (
                  <p className="text-[13px] text-muted">Brevo has no breakdown for this campaign.</p>
                )}
              </div>
            ))}
          </>
        )}
      </aside>
    </div>
  );
}
