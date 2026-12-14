"use client";

import { Segmented } from "@/components/ui";
import { RANGE_OPTIONS } from "@/lib/filters";
import { ymd } from "@/lib/metrics";
import { useDashboard } from "@/lib/use-dashboard";

const box = "h-9 rounded-lg border border-line bg-surface px-2.5 text-sm tabular";

/**
 * The period for a page: a quick pick (7D … All) or any two dates. It shows the range in effect and writes it to the
 * URL (days=… or from=…&to=…), so a copied link keeps the same period. Put it under the page heading on every page
 * whose numbers depend on a period.
 */
export function DateRangePicker() {
  const { filters, setFilters, d } = useDashboard();
  if (!d) return null;

  const today = ymd(d.today);
  const from = ymd(d.range.from);
  const to = ymd(d.range.to);
  const custom = !!filters.from;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Date range">
      <Segmented
        label="Quick period"
        value={custom ? "" : String(filters.days)}
        onChange={(v) => setFilters({ days: Number(v), from: "", to: "" })}
        options={RANGE_OPTIONS.map((r) => ({ value: String(r.value), label: r.label }))}
      />
      <div className="flex items-center gap-2">
        <input
          type="date"
          aria-label="From date"
          value={from}
          max={today}
          onChange={(e) => e.target.value && setFilters({ from: e.target.value, to: to < e.target.value ? e.target.value : to })}
          className={box}
        />
        <span className="text-sm text-muted">to</span>
        <input
          type="date"
          aria-label="To date"
          value={to}
          max={today}
          onChange={(e) => e.target.value && setFilters({ to: e.target.value, from: from > e.target.value ? e.target.value : from })}
          className={box}
        />
      </div>
      {filters.days > 0 && <span className="text-xs text-muted">{d.range.days} days{d.prevAvailable ? ", compared with the days just before" : ""}</span>}
    </div>
  );
}
