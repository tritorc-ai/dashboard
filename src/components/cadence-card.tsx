"use client";

import { useEffect, useMemo, useState } from "react";
import { Card, CardHeader } from "@/components/ui";
import { cadenceStatus, type CadenceState, type HubItem } from "@/lib/cadence";
import { cn } from "@/lib/cn";

interface Row {
  id: string;
  [field: string]: string | string[];
}

const NOTE: Record<CadenceState, string> = { done: "On target", ok: "On track", behind: "Behind", late: "Running out of time" };
const TONE: Record<CadenceState, string> = { done: "text-good", ok: "text-muted", behind: "text-warn", late: "text-bad" };
const BAR: Record<CadenceState, string> = { done: "bg-good", ok: "bg-brand", behind: "bg-warn", late: "bg-bad" };

/** Blogs, newsletters, webinars and white papers against how often each should go out. Counts the Content calendar plus what the website's Knowledge Hub shows. */
export function CadenceCard({ rows }: { rows: Row[] | null }) {
  const [hub, setHub] = useState<{ items: HubItem[]; ok: boolean } | null>(null);
  const [today] = useState(() => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10));

  useEffect(() => {
    let live = true;
    fetch("/api/content-hub")
      .then((r) => r.json())
      .then((j) => live && setHub(j))
      .catch(() => live && setHub({ items: [], ok: false }));
    return () => {
      live = false;
    };
  }, []);

  const status = useMemo(() => cadenceStatus(rows ?? [], hub?.items ?? [], today), [rows, hub, today]);
  if (!rows) return null;

  return (
    <Card className="mb-4">
      <CardHeader
        title="Content targets"
        hint="Published so far this month (white papers: this quarter). Blogs on tritorc.com's Knowledge Hub are counted automatically; add newsletters, webinars and white papers below with status Published."
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {status.map((c) => (
          <div key={c.rule.type} className="rounded-xl border border-line p-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold">{c.rule.label}</span>
              <span className="text-sm tabular-nums">
                <b>{c.published}</b> <span className="text-muted">/ {c.rule.target}</span>
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={c.rule.target} aria-valuenow={Math.min(c.published, c.rule.target)} aria-label={`${c.rule.label} published`}>
              <div className={cn("h-full rounded-full", BAR[c.state])} style={{ width: `${Math.min(100, (c.published / c.rule.target) * 100)}%` }} />
            </div>
            <div className="mt-2 text-xs">
              <span className={cn("font-semibold", TONE[c.state])}>{NOTE[c.state]}</span>
              <span className="text-muted">
                {" · "}
                {c.periodLabel}
                {c.state !== "done" && c.planned > 0 ? ` · ${c.planned} planned` : ""}
                {c.state !== "done" ? ` · ${c.daysLeft}d left` : ""}
              </span>
            </div>
          </div>
        ))}
      </div>
      {hub && !hub.ok && <p className="mt-3 text-xs text-muted">The website&apos;s Knowledge Hub could not be read just now, so only the calendar is counted.</p>}
    </Card>
  );
}
