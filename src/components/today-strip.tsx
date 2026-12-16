"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarCheck, Check } from "lucide-react";
import { Card } from "@/components/ui";
import { useCal } from "@/components/cal-ui";
import { savedCountries, type Fest } from "@/components/festival-strip";
import { useDashboard } from "@/lib/use-dashboard";
import { dataThrough, matchPlans, postDay } from "@/lib/plan-match";
import { engagements, fmtNum, followersOn, sum, ymd } from "@/lib/metrics";
import { COUNTRIES } from "@/lib/cal";
import { cn } from "@/lib/cn";

const VISIT_KEY = "tritorc_last_visit";
interface Visit {
  at: number;
  latest: string;
  followers: number;
  eng: number;
}
function readVisit(): Visit | null {
  try {
    const v = JSON.parse(localStorage.getItem(VISIT_KEY) ?? "null");
    return v && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plural = (n: number, w: string) => `${fmtNum(n)} ${w}${n === 1 ? "" : "s"}`;

/** Top of the Overview: what is planned and what went out today, the next festival, and what changed since the last visit. */
export function TodayStrip() {
  const { ds, d } = useDashboard();
  const plan = useCal("plan");
  const [fest, setFest] = useState<Fest | null>(null);
  // the visit before this one (read once, before this visit is saved)
  const [prev] = useState<Visit | null>(() => (typeof window === "undefined" ? null : readVisit()));

  useEffect(() => {
    let live = true;
    const from = new Date();
    Promise.all([
      fetch(`/api/festivals?countries=${savedCountries().join(",")}&from=${iso(from)}&to=${iso(new Date(Date.now() + 45 * 86400000))}`).then((r) => (r.ok ? r.json() : [])),
      fetch("/api/cal/hidden").then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([f, h]: [Fest[], { id: string }[]]) => {
        const gone = new Set(h.map((x) => x.id));
        if (live) setFest(f.find((x) => !gone.has(`fest:${x.id}`) && x.kind !== "o") ?? null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const view = useMemo(() => {
    if (!ds || !d) return null;
    const today = ymd(d.today);
    const matches = plan.rows ? matchPlans(plan.rows, ds.posts, dataThrough(ds, today), today) : new Map();
    const planned = (plan.rows ?? [])
      .filter((r) => String(r.date) === today && String(r.topic ?? "").trim())
      .map((r) => ({ id: r.id, topic: String(r.topic).trim(), done: String(r.status) === "Published" || (matches.get(r.id)?.posts.length ?? 0) > 0 }));
    const out = ds.posts.filter((p) => !p.paid && postDay(p) === today);
    const now = {
      latest: ds.posts.reduce((a, p) => (p.publishedAt > a ? p.publishedAt : a), ""),
      followers: followersOn(d.followerIndex, ds.accounts.map((a) => a.id), d.today),
      eng: sum(ds.posts, engagements),
    };
    let since: { when: string; posts: number; followers: number; eng: number } | null = null;
    if (prev && Date.parse(ds.updatedAt) - prev.at > 3600_000) {
      const s = { posts: ds.posts.filter((p) => p.publishedAt > prev.latest).length, followers: now.followers - prev.followers, eng: Math.max(0, now.eng - prev.eng) };
      if (s.posts || s.followers || s.eng)
        since = { ...s, when: new Date(prev.at).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) };
    }
    return { today, planned, out, now, since };
  }, [ds, d, plan.rows, prev]);

  // remember this visit for the next one
  useEffect(() => {
    if (!view) return;
    try {
      localStorage.setItem(VISIT_KEY, JSON.stringify({ at: Date.now(), ...view.now }));
    } catch {
      /* storage unavailable */
    }
  }, [view]);

  if (!view || !d) return null;
  const days = fest ? Math.round((Date.parse(fest.date) - Date.parse(view.today)) / 86400000) : 0;
  const platforms = [...new Set(view.out.map((p) => p.platform))];

  return (
    <Card className="mb-4 sm:py-3.5">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
        <span className="flex items-center gap-1.5 font-bold">
          <CalendarCheck className="size-4 text-brand" aria-hidden />
          Today · {d.today.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-muted">Planned:</span>
          {plan.rows === null ? (
            <span className="text-muted">…</span>
          ) : view.planned.length ? (
            <>
              {view.planned.slice(0, 3).map((p) => (
                <span key={p.id} className="inline-flex max-w-[16rem] items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 font-semibold" title={p.topic}>
                  {p.done && <Check className="size-3.5 shrink-0 text-good" aria-label="Posted" />}
                  <span className="truncate">{p.topic}</span>
                  {!p.done && <span className="shrink-0 font-normal text-muted">· not yet</span>}
                </span>
              ))}
              {view.planned.length > 3 && <span className="text-muted">+{view.planned.length - 3} more</span>}
            </>
          ) : (
            <span className="font-semibold">nothing</span>
          )}
        </span>
        <span>
          <span className="text-muted">Went out: </span>
          <span className="font-semibold">{view.out.length ? `${plural(view.out.length, "post")} (${platforms.join(", ")})` : "no post yet"}</span>
        </span>
        {fest && (
          <Link href="/festivals" className="hover:underline">
            <span className="text-muted">Next festival: </span>
            <span className="font-semibold">
              {fest.name} ({COUNTRIES[fest.country] ?? fest.country}) {days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}
            </span>
          </Link>
        )}
        <Link href="/calendar" className="ml-auto font-semibold text-brand hover:underline">
          Planning calendar →
        </Link>
      </div>
      {view.since && (
        <p className="mt-2.5 border-t border-line pt-2.5 text-xs text-muted">
          Since your last visit ({view.since.when}):{" "}
          {[
            view.since.posts ? plural(view.since.posts, "new post") : "",
            view.since.followers ? `${view.since.followers > 0 ? "+" : "−"}${fmtNum(Math.abs(view.since.followers))} followers` : "",
            view.since.eng ? `+${fmtNum(view.since.eng)} engagements` : "",
          ]
            .filter(Boolean)
            .map((t, i) => (
              <span key={t} className={cn(i > 0 && "before:mx-1.5 before:content-['·']", "font-semibold text-ink")}>
                {t}
              </span>
            ))}
        </p>
      )}
    </Card>
  );
}
