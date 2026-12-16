"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardHeader, Empty } from "@/components/ui";
import { FunnelChart, Stat, type FunnelStep } from "@/components/funnel-ui";
import { useCal, useMe } from "@/components/cal-ui";
import { EMAIL_STAGES, EMAIL_STAGE_INFO, emailStats, guessStage, type EmailStage, type EmailStats } from "@/lib/email-funnel";
import { fmtNum } from "@/lib/metrics";
import type { BrevoCampaign, BrevoResult } from "@/lib/server/brevo-api";
import { fetchBrevo, STALE_RETRY_MS } from "@/lib/brevo-client";

const COLOR: Record<EmailStage, string> = { TOFU: "#1e2a3d", MOFU: "#3a4a63", BOFU: "#5b6b82" };
const JOURNEY = ["#1e2a3d", "#2f3e55", "#3f5069", "#5b6b82"];
const pc = (n: number | null, d = 1) => (n == null ? "N/A" : `${(n * 100).toFixed(d)}%`);
/** click-to-open above 100% means link scanners or blocked images, so it is shown as such rather than as a rate */
const ctor = (n: number | null) => (n != null && n > 1 ? ">100%" : pc(n));
const fmtDate = (d: string) => (d ? d.slice(0, 10).split("-").reverse().join("-") : "");

function StageAside({ stage, s }: { stage: EmailStage; s: EmailStats }) {
  const info = EMAIL_STAGE_INFO[stage];
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold">{info.name}</p>
      <p className="text-xs text-muted">{info.goal}</p>
      {s.campaigns ? (
        <div className="grid grid-cols-3 gap-1.5">
          <Stat label="Campaigns" value={fmtNum(s.campaigns)} />
          <Stat label="Sent" value={fmtNum(s.sent)} />
          <Stat label="Open rate" value={pc(s.openRate)} />
          <Stat label="Click rate" value={pc(s.clickRate)} />
          <Stat label="Click-to-open" value={ctor(s.clickToOpen)} />
          <Stat label="Unsub." value={pc(s.unsubRate, 2)} />
        </div>
      ) : (
        <p className="text-sm text-muted">No campaigns at this stage in the selected period.</p>
      )}
      <p className="text-[11px] leading-snug text-muted">
        <span className="font-semibold">Typically:</span> {info.examples}
      </p>
    </div>
  );
}

/** Email funnel from Brevo: campaigns sorted into TOFU, MOFU and BOFU with the usual email metrics. */
export function EmailFunnel({ from, to }: { from: string; to: string }) {
  const [res, setRes] = useState<BrevoResult | null>(null);
  const stages = useCal("emailstage");
  const { canEdit } = useMe();

  // an old copy is shown at once while the server fetches a fresh one, which is picked up a few seconds later
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout> | undefined;
    fetchBrevo()
      .then((j) => {
        if (!alive) return;
        setRes(j);
        if (j.stale && attempt < 3) t = setTimeout(() => setAttempt((a) => a + 1), STALE_RETRY_MS);
      })
      .catch(() => alive && !res && setRes({ configured: true, error: "Could not reach the dashboard server." }));
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const overrides = useMemo(() => new Map((stages.rows ?? []).map((r) => [r.id, String(r.stage) as EmailStage])), [stages.rows]);
  const stageOf = (c: BrevoCampaign): EmailStage => overrides.get(String(c.id)) ?? guessStage(c);

  const view = useMemo(() => {
    const all = (res?.data?.campaigns ?? []).filter((c) => c.status === "sent" && c.date && c.date.slice(0, 10) >= from && c.date.slice(0, 10) <= to);
    const by = (st: EmailStage) => all.filter((c) => stageOf(c) === st);
    return { all, total: emailStats(all), byStage: EMAIL_STAGES.map((st) => ({ stage: st, list: by(st), stats: emailStats(by(st)) })) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res, from, to, overrides]);

  const setStage = async (c: BrevoCampaign, st: EmailStage) => {
    try {
      if (st === guessStage(c)) {
        if (overrides.has(String(c.id))) await stages.remove(String(c.id));
      } else await stages.add({ id: String(c.id), stage: st });
    } catch {
      /* the message is shown below */
    }
  };

  if (!res) return <Empty>Loading Brevo…</Empty>;
  if (!res.configured) return <Empty>Brevo is not connected. Add BREVO_API_KEY to .env.local.</Empty>;
  if (!res.data) return <Empty>{res.error ?? "Could not load Brevo."}</Empty>;

  const t = view.total;
  const stageSteps: FunnelStep[] = view.byStage.map((s) => ({
    label: s.stage,
    value: s.stats.campaigns,
    text: `${fmtNum(s.stats.campaigns)} campaigns\n${fmtNum(s.stats.sent)} emails`,
    color: COLOR[s.stage],
    aside: <StageAside stage={s.stage} s={s.stats} />,
  }));
  const journey: FunnelStep[] = [
    { label: "Emails sent", value: t.sent },
    { label: "Delivered", value: t.delivered },
    { label: "Opened (unique)", value: t.opened },
    { label: "Clicked (unique)", value: t.clicked },
  ].map((j, i) => ({ ...j, color: JOURNEY[i] }));

  return (
    <div className="space-y-4">
      {(stages.err || res.data.warnings.length > 0) && (
        <p role="alert" className="text-sm text-bad">
          {stages.err || res.data.warnings[0]}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Campaigns sent", value: fmtNum(t.campaigns), sub: `${fmtNum(t.sent)} emails` },
          { label: "Delivery rate", value: pc(t.deliveryRate), sub: `${pc(t.bounceRate)} bounced` },
          { label: "Open rate", value: pc(t.openRate), sub: `${fmtNum(t.opened)} unique opens` },
          { label: "Click rate", value: pc(t.clickRate), sub: `${fmtNum(t.clicked)} unique clicks` },
          { label: "Click-to-open", value: ctor(t.clickToOpen), sub: "clickers ÷ openers" },
          { label: "Unsubscribed", value: pc(t.unsubRate, 2), sub: `${fmtNum(t.unsubscribed)} people` },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-line bg-surface p-3 shadow-[var(--shadow)]">
            <div className="text-xs text-muted">{k.label}</div>
            <div className="tabular mt-1 text-xl font-semibold">{k.value}</div>
            <div className="tabular text-xs text-muted">{k.sub}</div>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader
          title="Email funnel by stage"
          hint="Every campaign Brevo sent in the selected period, sorted into awareness (TOFU), consideration (MOFU) or decision (BOFU) from its name, subject and tag. Change a campaign's stage in the table below."
        />
        {view.all.length ? <FunnelChart steps={stageSteps} scale="even" rowHeight="h-28" showConversion={false} /> : <Empty>No campaigns were sent in this period</Empty>}
      </Card>

      <Card>
        <CardHeader title="What happened to the emails" hint="From sending to a click, for every campaign in the period. Opens and clicks are unique people." />
        {t.sent > 0 ? <FunnelChart steps={journey} scale="data" /> : <Empty>No emails sent in this period</Empty>}
        <p className="mt-3 text-xs text-muted">
          Read click numbers with care: many company mail systems scan every link in an email, which Brevo counts as a click, and people who block images are never counted as opens. That is why clicks can be higher than opens. Opens are also lifted a little by Apple Mail pre-loading mail.
        </p>
      </Card>

      <Card className="overflow-x-auto">
        <CardHeader title="Stages compared" />
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-2 pr-3 font-medium">Stage</th>
              {["Campaigns", "Sent", "Delivery", "Open rate", "Click rate", "Click-to-open", "Bounce", "Unsub."].map((h) => (
                <th key={h} className="py-2 pr-3 text-right font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular">
            {view.byStage.map((s) => (
              <tr key={s.stage} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className="py-2 pr-3 font-medium">{s.stage}</td>
                <td className="py-2 pr-3 text-right">{fmtNum(s.stats.campaigns)}</td>
                <td className="py-2 pr-3 text-right">{fmtNum(s.stats.sent)}</td>
                <td className="py-2 pr-3 text-right">{pc(s.stats.deliveryRate)}</td>
                <td className="py-2 pr-3 text-right">{pc(s.stats.openRate)}</td>
                <td className="py-2 pr-3 text-right">{pc(s.stats.clickRate)}</td>
                <td className="py-2 pr-3 text-right">{ctor(s.stats.clickToOpen)}</td>
                <td className="py-2 pr-3 text-right">{pc(s.stats.bounceRate)}</td>
                <td className="py-2 text-right">{pc(s.stats.unsubRate, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="overflow-x-auto">
        <CardHeader title="Campaigns" hint={canEdit ? "The stage is a guess from the wording. Pick another stage to correct it; the change is saved for the whole team." : "The stage is a guess from the wording."} />
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-2 pr-3 font-medium">Sent</th>
              <th className="py-2 pr-3 font-medium">Campaign</th>
              <th className="py-2 pr-3 font-medium">Stage</th>
              <th className="py-2 pr-3 text-right font-medium">Emails</th>
              <th className="py-2 pr-3 text-right font-medium">Open rate</th>
              <th className="py-2 pr-3 text-right font-medium">Click rate</th>
              <th className="py-2 text-right font-medium">Unsub.</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {[...view.all]
              .sort((a, b) => b.date.localeCompare(a.date))
              .slice(0, 150)
              .map((c) => {
                const s = emailStats([c]);
                return (
                  <tr key={c.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                    <td className="whitespace-nowrap py-2 pr-3">{fmtDate(c.date)}</td>
                    <td className="max-w-[22rem] truncate py-2 pr-3" title={c.subject || c.name}>
                      {c.name}
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        aria-label={`Stage of ${c.name}`}
                        value={stageOf(c)}
                        disabled={!canEdit}
                        onChange={(e) => void setStage(c, e.target.value as EmailStage)}
                        className="h-7 rounded border border-line bg-surface px-1.5 text-[12.5px] font-semibold"
                      >
                        {EMAIL_STAGES.map((st) => (
                          <option key={st}>{st}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-3 text-right">{fmtNum(c.sent)}</td>
                    <td className="py-2 pr-3 text-right">{pc(s.openRate)}</td>
                    <td className="py-2 pr-3 text-right">{pc(s.clickRate)}</td>
                    <td className="py-2 text-right">{pc(s.unsubRate, 2)}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
        {!view.all.length && <Empty>No campaigns in this period</Empty>}
      </Card>
    </div>
  );
}
