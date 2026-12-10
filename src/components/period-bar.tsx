"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Segmented } from "@/components/ui";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Last N days or two dates picked by hand. `range` is always a valid from/to pair; `bar` is the control to show. */
export function usePeriod(defaultDays: number, presets: number[]): { range: { from: string; to: string }; bar: ReactNode } {
  const [pick, setPick] = useState(String(defaultDays));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [now] = useState(() => Date.now());
  const today = useMemo(() => iso(new Date(now)), [now]);

  const preset = (n: number) => iso(new Date(now - (n - 1) * 864e5));
  const custom = pick === "custom";
  const range = custom && from && to && from <= to ? { from, to } : custom ? { from: preset(defaultDays), to: today } : { from: preset(Number(pick)), to: today };
  const box = "h-8 rounded-[4px] border-2 border-ink bg-surface px-2 text-[13px] font-semibold outline-none focus:border-brand";

  const bar = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Segmented
        label="Period"
        value={pick}
        onChange={(v) => {
          setPick(v);
          if (v === "custom" && !from) {
            setFrom(preset(defaultDays));
            setTo(today);
          }
        }}
        options={[...presets.map((n) => ({ value: String(n), label: `${n} days` })), { value: "custom", label: "Custom dates" }]}
      />
      {custom && (
        <>
          <input type="date" aria-label="From date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} className={box} />
          <span className="text-sm text-muted">to</span>
          <input type="date" aria-label="To date" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} className={box} />
          {from && to && from > to && (
            <span role="alert" className="text-sm text-bad">
              The start date is after the end date.
            </span>
          )}
        </>
      )}
      <span className="text-sm text-muted">
        {range.from.split("-").reverse().join("-")} to {range.to.split("-").reverse().join("-")}
      </span>
    </div>
  );
  return { range, bar };
}
