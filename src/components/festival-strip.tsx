"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PartyPopper } from "lucide-react";
import { COUNTRIES, DEFAULT_COUNTRIES } from "@/lib/cal";

export const FEST_KEY = "tritorc_festival_countries";
export interface Fest {
  id: string;
  date: string;
  name: string;
  country: string;
  kind: "p" | "o" | "r";
  tentative: boolean;
}

export function savedCountries(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(FEST_KEY) ?? "null");
    if (Array.isArray(v)) return v.filter((c) => c in COUNTRIES); // an empty list is a choice too
  } catch {
    /* default */
  }
  return DEFAULT_COUNTRIES;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Reminder: festivals and holidays in the next three weeks, for the countries chosen on the Festival calendar. */
export function FestivalStrip() {
  const [list, setList] = useState<Fest[]>([]);
  useEffect(() => {
    const from = new Date();
    const to = new Date(Date.now() + 21 * 86400000);
    Promise.all([
      fetch(`/api/festivals?countries=${savedCountries().join(",")}&from=${iso(from)}&to=${iso(to)}`).then((r) => (r.ok ? r.json() : [])),
      fetch("/api/cal/hidden").then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([f, h]: [Fest[], { id: string }[]]) => {
        const gone = new Set(h.map((x) => x.id));
        setList(f.filter((x) => !gone.has(`fest:${x.id}`) && x.kind !== "o").slice(0, 12));
      })
      .catch(() => {});
  }, []);
  if (!list.length) return null;
  const days = (d: string) => Math.round((Date.parse(d) - Date.parse(iso(new Date()))) / 86400000);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-ink bg-brand-soft/50 px-3 py-2 text-[13px]">
      <span className="flex items-center gap-1.5 font-bold">
        <PartyPopper className="size-4 text-brand" /> Coming up
      </span>
      {list.map((f) => (
        <span key={f.id} className="rounded-full bg-surface px-2.5 py-0.5 font-semibold shadow-sm">
          {f.name} <span className="text-muted">· {COUNTRIES[f.country] ?? f.country} · {days(f.date) <= 0 ? "today" : days(f.date) === 1 ? "tomorrow" : `in ${days(f.date)} days`}</span>
        </span>
      ))}
      <Link href="/festivals" className="ml-auto font-bold text-brand hover:underline">
        Festival calendar →
      </Link>
    </div>
  );
}
