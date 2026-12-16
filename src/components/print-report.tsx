import type { Highlight, Kpi } from "@/lib/analytics";
import { fmtKpi } from "@/lib/analytics";
import {
  engagementRate,
  engagements,
  fmtDate,
  fmtNum,
  fmtPct,
} from "@/lib/metrics";
import { PLATFORM_COLOR } from "@/lib/filters";
import type { Platform, Post } from "@/lib/types";

export interface PlatformRow {
  p: Platform;
  posts: number;
  impressions: number | null;
  eng: number;
  er: number | null;
  clicks: number | null;
  leads: number | null;
}

/** Hashtags and links make a caption hard to read on paper; the post itself is one click away on screen. */
const cleanCaption = (s: string) => {
  const t = s
    .replace(/https?:\/\/\S+/g, "")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > 190 ? `${t.slice(0, 187).replace(/\s+\S*$/, "")}…` : t;
};

const change = (k: Kpi) =>
  k.prev && k.value != null
    ? ((k.value - k.prev) / Math.abs(k.prev)) * 100
    : null;

/**
 * The monthly report as it comes out of the printer (or "Save as PDF"): an A4 document with its own fixed light colours,
 * so it looks the same whichever theme the screen uses. Shown only when printing.
 */
export function PrintReport({
  label,
  period,
  prevLabel,
  scope,
  generated,
  kpis,
  platforms,
  top,
  notes,
}: {
  label: string;
  period: string;
  prevLabel: string;
  scope: string;
  generated: string;
  kpis: Kpi[];
  platforms: PlatformRow[];
  top: Post[];
  notes: Highlight[];
}) {
  const totalEng = platforms.reduce((a, r) => a + r.eng, 0);
  const nullable = (f: (r: PlatformRow) => number | null) =>
    platforms.some((r) => f(r) != null)
      ? platforms.reduce((a, r) => a + (f(r) ?? 0), 0)
      : null;
  const total = {
    posts: platforms.reduce((a, r) => a + r.posts, 0),
    impressions: nullable((r) => r.impressions),
    clicks: nullable((r) => r.clicks),
    leads: nullable((r) => r.leads),
  };
  const er = kpis.find((k) => k.id === "er")?.value ?? null;
  const showLeads = total.leads != null;
  const footer = `TRITORC  ·  Social media report  ·  ${label}`.replace(
    /["\\]/g,
    "",
  );

  return (
    <article className="rpt" aria-label={`Social media report, ${label}`}>
      {/* page footer on every sheet: report name on the left, page number on the right */}
      <style>{`@media print{@page{@bottom-left{content:"${footer}"}@bottom-right{content:"Page " counter(page) " of " counter(pages)}}}`}</style>

      <header className="rpt-head">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/tritorc-logo.png"
            alt="TRITORC"
            className="rpt-logo"
          />
          <div className="rpt-kicker">Monthly performance summary</div>
        </div>
        <div className="rpt-title">
          <div className="rpt-kicker">Social media report</div>
          <h1>{label}</h1>
        </div>
      </header>

      <dl className="rpt-meta">
        <div>
          <dt>Reporting period</dt>
          <dd>{period}</dd>
        </div>
        <div>
          <dt>Compared with</dt>
          <dd>{prevLabel}</dd>
        </div>
        <div>
          <dt>Scope</dt>
          <dd>{scope}</dd>
        </div>
        <div>
          <dt>Prepared</dt>
          <dd>{generated}</dd>
        </div>
      </dl>

      <section className="rpt-sec rpt-keep">
        <h2 className="rpt-h">
          <span>01</span>At a glance
        </h2>
        <div className="rpt-kpis">
          {kpis.map((k) => {
            const c = change(k);
            return (
              <div key={k.id} className="rpt-kpi">
                <div className="rpt-kpi-label">{k.label}</div>
                <div className="rpt-kpi-value">
                  {k.value == null ? (
                    <span className="rpt-na">Not tracked</span>
                  ) : (
                    fmtKpi(k, k.value)
                  )}
                </div>
                <div className="rpt-kpi-foot">
                  {c == null ? (
                    <span className="rpt-dim">No comparison</span>
                  ) : (
                    <>
                      <span
                        className={
                          c >= 0 ? "rpt-chip rpt-up" : "rpt-chip rpt-down"
                        }
                      >
                        {c >= 0 ? "▲" : "▼"}{" "}
                        {Math.abs(c) >= 100
                          ? Math.round(Math.abs(c))
                          : Math.abs(c).toFixed(1)}
                        %
                      </span>
                      <span className="rpt-dim">vs {fmtKpi(k, k.prev)}</span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rpt-sec rpt-keep">
        <h2 className="rpt-h">
          <span>02</span>Results by platform
        </h2>
        <table className="rpt-table">
          <thead>
            <tr>
              <th>Platform</th>
              <th className="num">Posts</th>
              <th className="num">Impressions</th>
              <th className="num">Engagements</th>
              <th className="num">Eng. rate</th>
              <th className="num">Clicks</th>
              {showLeads && <th className="num">Leads</th>}
              <th className="share">Share of engagement</th>
            </tr>
          </thead>
          <tbody>
            {platforms.map((r) => {
              const share = totalEng ? (r.eng / totalEng) * 100 : 0;
              return (
                <tr key={r.p}>
                  <td>
                    <span
                      className="rpt-dot"
                      style={{ background: PLATFORM_COLOR[r.p] }}
                    />
                    {r.p}
                  </td>
                  <td className="num">{r.posts}</td>
                  <td className="num">{fmtNum(r.impressions)}</td>
                  <td className="num">{fmtNum(r.eng)}</td>
                  <td className="num strong">{fmtPct(r.er)}</td>
                  <td className="num">{fmtNum(r.clicks)}</td>
                  {showLeads && <td className="num">{fmtNum(r.leads)}</td>}
                  <td className="share">
                    <span className="rpt-bar">
                      <span
                        style={{
                          width: `${share}%`,
                          background: PLATFORM_COLOR[r.p],
                        }}
                      />
                    </span>
                    <span className="rpt-bar-num">{Math.round(share)}%</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {platforms.length > 1 && (
            <tfoot>
              <tr>
                <td>All platforms</td>
                <td className="num">{total.posts}</td>
                <td className="num">{fmtNum(total.impressions)}</td>
                <td className="num">{fmtNum(totalEng)}</td>
                <td className="num">{fmtPct(er)}</td>
                <td className="num">{fmtNum(total.clicks)}</td>
                {showLeads && <td className="num">{fmtNum(total.leads)}</td>}
                <td className="share" />
              </tr>
            </tfoot>
          )}
        </table>
      </section>

      {top.length > 0 && (
        <section className="rpt-sec">
          <h2 className="rpt-h">
            <span>03</span>Top posts of the month
            <small>ranked by engagement rate</small>
          </h2>
          <ol className="rpt-top">
            {top.map((p, i) => (
              <li key={p.id}>
                <span className="rpt-rank">{i + 1}</span>
                <div className="rpt-top-body">
                  <p>{cleanCaption(p.caption) || "(no caption)"}</p>
                  <div className="rpt-dim">
                    <span
                      className="rpt-dot"
                      style={{ background: PLATFORM_COLOR[p.platform] }}
                    />
                    {p.platform} · {fmtDate(p.publishedAt)} ·{" "}
                    {fmtNum(engagements(p))} engagements
                    {(p.impressions ?? p.reach) != null && (
                      <>
                        {" "}
                        · {fmtNum(p.impressions ?? p.reach)}{" "}
                        {p.impressions != null ? "impressions" : "reach"}
                      </>
                    )}
                  </div>
                </div>
                <div className="rpt-top-rate">
                  {fmtPct(engagementRate(p))}
                  <small>eng. rate</small>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="rpt-sec">
        <h2 className="rpt-h">
          <span>{top.length > 0 ? "04" : "03"}</span>Notes for the meeting
        </h2>
        {notes.length ? (
          <ul className="rpt-notes">
            {notes.map((h, i) => (
              <li key={i} className={`rpt-note-${h.tone}`}>
                <strong>{h.title}.</strong> <span>{h.detail}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rpt-dim">
            Not enough data this month to highlight anything.
          </p>
        )}
      </section>

      <footer className="rpt-defs">
        <strong>How to read this report.</strong> Engagements are likes,
        comments, shares and saves. Engagement rate is engagements divided by
        reach (impressions on LinkedIn). Impressions and clicks are counted
        differently by each platform. &ldquo;N/A&rdquo; or &ldquo;Not
        tracked&rdquo; means the platform does not report that figure. Notes are
        generated from simple rules on the data, not by AI.
      </footer>
    </article>
  );
}
