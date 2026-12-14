"use client";

import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { addDays, autoGran, bucketsBy, fmtCompact, fmtDate, fmtNum, fmtPct, runningBuckets, ymd, type Bucket, type Gran } from "@/lib/metrics";
import { Empty, Segmented } from "@/components/ui";

export interface Series {
  key: string;
  label: string;
  color: string;
}

const axisProps = {
  tickLine: false,
  axisLine: false,
  tick: { fontSize: 11 },
} as const;

function TooltipBox({
  active,
  payload,
  label,
  format,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number | null; color?: string }[];
  label?: string;
  format: (n: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-48 rounded-2xl border border-line bg-surface px-4 py-3 text-[13px] shadow-[0_12px_32px_rgba(16,24,40,0.18)]">
      <div className="mb-2 border-b border-line pb-2 text-sm font-bold">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center justify-between gap-6 py-0.5">
          <span className="inline-flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="tabular text-sm font-bold">{p.value == null ? "N/A" : format(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

export function TrendChart({
  data,
  series,
  format = fmtCompact,
  height = 240,
  area,
  hideLegend,
}: {
  data: Record<string, string | number | null>[];
  series: Series[];
  format?: (n: number) => string;
  height?: number;
  area?: boolean;
  hideLegend?: boolean;
}) {
  if (!data.length) return <Empty>No data for this selection</Empty>;
  const common = (
    <>
      <CartesianGrid vertical={false} stroke="var(--line)" />
      <XAxis dataKey="label" {...axisProps} minTickGap={24} />
      <YAxis {...axisProps} width={44} tickFormatter={(v) => format(v)} />
      <Tooltip content={<TooltipBox format={format} />} cursor={{ stroke: "var(--brand)", strokeDasharray: "3 3" }} />
      {!hideLegend && series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
    </>
  );
  return (
    <div style={{ height }} role="img" aria-label={`Trend chart: ${series.map((s) => s.label).join(", ")}`}>
      <ResponsiveContainer width="100%" height="100%">
        {area ? (
          <AreaChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
            {common}
            {series.map((s) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={s.color}
                fill={s.color}
                fillOpacity={0.12}
                strokeWidth={2}
                connectNulls
              />
            ))}
          </AreaChart>
        ) : (
          <LineChart data={data} margin={{ left: 0, right: 8, top: 8 }}>
            {common}
            {series.map((s) => (
              <Line
                key={s.key}
                type="linear"
                dataKey={s.key}
                name={s.label}
                stroke={s.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls
              />
            ))}
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

export function Sparkline({
  values,
  color = "var(--brand)",
  className,
}: {
  values: (number | null)[];
  color?: string;
  className?: string;
}) {
  const data = values.map((v, i) => ({ i, v }));
  if (data.filter((d) => d.v != null).length < 2) return <div className={cn("h-9", className)} />;
  return (
    <div className={cn("h-9", className)} aria-hidden>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Area type="monotone" dataKey="v" stroke={color} fill={color} fillOpacity={0.14} strokeWidth={1.75} connectNulls isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Donut({
  data,
  format = fmtCompact,
}: {
  data: { name: string; value: number; color: string }[];
  format?: (n: number) => string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return <Empty>No data for this selection</Empty>;
  return (
    <div className="flex items-center gap-5">
      <div className="size-36 shrink-0" role="img" aria-label="Share by platform">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={2} stroke="none">
              {data.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
            <Tooltip content={<TooltipBox format={format} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="min-w-0 flex-1 space-y-2.5 text-sm">
        {data.map((d) => (
          <li key={d.name}>
            <span className="inline-flex items-center gap-2 font-medium">
              <span className="size-2.5 rounded-full" style={{ background: d.color }} />
              {d.name}
            </span>
            <div className="tabular pl-[18px] text-xs text-muted">
              {format(d.value)} · {Math.round((d.value / total) * 100)}%
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PostsVsRateChart({
  data,
  height = 240,
}: {
  data: { label: string; posts: number; rate: number | null }[];
  height?: number;
}) {
  if (!data.length) return <Empty>No data for this selection</Empty>;
  return (
    <div style={{ height }} role="img" aria-label="Posts published versus engagement rate">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ left: 0, right: 0, top: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="label" {...axisProps} minTickGap={24} />
          <YAxis yAxisId="l" {...axisProps} width={32} />
          <YAxis yAxisId="r" orientation="right" {...axisProps} width={40} tickFormatter={(v) => `${v}%`} />
          <Tooltip
            cursor={{ stroke: "var(--brand)", strokeDasharray: "3 3" }}
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div className="min-w-48 rounded-2xl border border-line bg-surface px-4 py-3 text-[13px] shadow-[0_12px_32px_rgba(16,24,40,0.18)]">
                  <div className="mb-2 border-b border-line pb-2 text-sm font-bold">{label}</div>
                  <div className="flex items-center justify-between gap-6 py-0.5">
                    <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: "#93c5fd" }} />Posts</span>
                    <span className="tabular text-sm font-bold">{payload[0]?.payload.posts}</span>
                  </div>
                  <div className="flex items-center justify-between gap-6 py-0.5">
                    <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: "#7653ed" }} />Avg engagement rate</span>
                    <span className="tabular text-sm font-bold">{payload[0]?.payload.rate == null ? "N/A" : `${payload[0].payload.rate.toFixed(2)}%`}</span>
                  </div>
                </div>
              ) : null
            }
          />
          <Bar yAxisId="l" dataKey="posts" name="Posts" fill="#bfdbfe" radius={[6, 6, 0, 0]} />
          <Line yAxisId="r" type="linear" dataKey="rate" name="Engagement rate" stroke="#7653ed" strokeWidth={2} dot={false} activeDot={{ r: 4 }} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Day-of-week × hour grid coloured by a value (e.g. average engagement rate). */
export function Heatmap({
  cells,
  format,
}: {
  cells: { day: number; hour: number; value: number | null; n: number }[];
  format: (n: number) => string;
}) {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const hours = Array.from({ length: 11 }, (_, i) => 8 + i);
  const vals = cells.filter((c) => c.value != null).map((c) => c.value as number);
  if (!vals.length) return <Empty>No data for this selection</Empty>;
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  const get = (day: number, hour: number) => cells.find((c) => c.day === day && c.hour === hour);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[480px] border-separate border-spacing-1 text-xs" aria-label="Best day and hour to post">
        <thead>
          <tr>
            <th />
            {hours.map((h) => (
              <th key={h} className="font-normal text-muted">
                {h}:00
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d, di) => (
            <tr key={d}>
              <th className="pr-1 text-left font-normal text-muted">{d}</th>
              {hours.map((h) => {
                const c = get(di, h);
                const t = c?.value == null ? 0 : max === min ? 0.6 : (c.value - min) / (max - min);
                return (
                  <td
                    key={h}
                    title={c?.value == null ? "No posts" : `${d} ${h}:00 — ${format(c.value)} (${c.n} posts)`}
                    className="h-7 rounded text-center tabular"
                    style={{
                      background: c?.value == null ? "var(--surface-2)" : `color-mix(in srgb, var(--brand) ${Math.round(15 + t * 75)}%, var(--surface))`,
                      color: t > 0.6 ? "#fff" : "var(--text)",
                    }}
                  >
                    {c?.value == null ? "" : format(c.value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">Darker = higher. Based on posts in the selected period; hover for the post count.</p>
    </div>
  );
}

const PRESETS: { id: string; label: string; days: number }[] = [
  { id: "7D", label: "7D", days: 7 },
  { id: "30D", label: "30D", days: 30 },
  { id: "90D", label: "90D", days: 90 },
  { id: "6M", label: "6M", days: 182 },
  { id: "1Y", label: "1Y", days: 365 },
  { id: "All", label: "All", days: 0 },
];
const GRANS: { value: Gran; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "Year" },
];
const dateInput =
  "h-9 rounded-full border border-line bg-surface px-3 text-[13px] font-medium outline-none hover:border-brand focus-visible:border-brand";

export interface RangeProps {
  initialFrom: Date;
  initialTo: Date;
  min: Date;
  max: Date;
  height?: number;
}

/**
 * State shared by the range controls: preset, From / To and bucket size. A running chart has no bucket size: its points
 * each span from the first day of the range (see runningBuckets).
 */
function useRange({ initialFrom, initialTo, min, max }: RangeProps, running = false) {
  const [from, setFrom] = useState(ymd(initialFrom));
  const [to, setTo] = useState(ymd(initialTo));
  const [gran, setGran] = useState<Gran>(autoGran(initialFrom, initialTo));
  const maxS = ymd(max);
  const presetFrom = (days: number) => ymd(days ? addDays(max, -(days - 1)) : min);
  const active = PRESETS.find((p) => to === maxS && from === presetFrom(p.days))?.id ?? "";
  const pick = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    const fr = presetFrom(p.days);
    setFrom(fr);
    setTo(maxS);
    setGran(autoGran(new Date(fr + "T00:00:00Z"), max));
  };
  const f = new Date(from + "T00:00:00Z");
  const t = new Date(to + "T00:00:00Z");
  const valid = !Number.isNaN(f.getTime()) && !Number.isNaN(t.getTime()) && f <= t;
  const buckets = valid ? (running ? runningBuckets(f, t) : bucketsBy(f, t, gran)) : [];
  return { from, to, gran, setFrom, setTo, setGran, active, pick, maxS, minS: ymd(min), buckets, running, range: { from: f, to: t } };
}

function RangeToolbar({ r }: { r: ReturnType<typeof useRange> }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <Segmented label="Range" value={r.active} onChange={r.pick} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} />
      <label className="inline-flex items-center gap-1.5 text-xs text-muted">
        From
        <input type="date" className={dateInput} value={r.from} min={r.minS} max={r.to} onChange={(e) => e.target.value && r.setFrom(e.target.value)} />
      </label>
      <label className="inline-flex items-center gap-1.5 text-xs text-muted">
        To
        <input type="date" className={dateInput} value={r.to} min={r.from} max={r.maxS} onChange={(e) => e.target.value && r.setTo(e.target.value)} />
      </label>
      {!r.running && <Segmented label="Group by" value={r.gran} onChange={(v) => r.setGran(v as Gran)} options={GRANS} />}
    </div>
  );
}

/** Series names under a chart; a running chart also gives each one's total at the end of the range. */
function LegendRow({ items }: { items: { label: string; color: string; shape?: "dot" | "bar" | "line"; value?: string }[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((s) => (
        <span key={s.label} className="inline-flex items-center gap-1.5">
          <span
            className={s.shape === "bar" ? "h-2 w-3 rounded-sm" : s.shape === "line" ? "h-0.5 w-3 rounded-full" : "size-2 rounded-full"}
            style={{ background: s.color }}
          />
          {s.label}
          {s.value != null && <span className="tabular font-semibold text-ink">{s.value}</span>}
        </span>
      ))}
    </div>
  );
}

/** The last number a series has in the rows, or null when it has none. */
function lastValue(rows: Record<string, string | number | null>[], key: string): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i][key];
    if (typeof v === "number") return v;
  }
  return null;
}

/**
 * Time-series chart with its own range presets, From / To dates and Day…Year buckets (same controls as the SEO dashboard).
 * `build` turns the chosen buckets into rows (one key per series); the label of each row is set here.
 * `running` plots a total so far instead: every bucket `build` gets starts on the first day of the range and ends at its
 * point, the Day…Year control goes, and the legend gives each series' figure at the end of the range.
 */
export function RangeTrendChart({
  build,
  series,
  format = fmtCompact,
  height = 300,
  running = false,
  ...range
}: RangeProps & {
  build: (buckets: Bucket[], range: { from: Date; to: Date }) => Record<string, string | number | null>[];
  series: Series[];
  format?: (n: number) => string;
  running?: boolean;
}) {
  const r = useRange(range as RangeProps, running);
  const rows = r.buckets.length ? build(r.buckets, r.range).map((row, i) => ({ ...row, label: r.buckets[i].label })) : [];
  return (
    <div>
      <RangeToolbar r={r} />
      <TrendChart data={rows} series={series} format={format} height={height} hideLegend />
      {series.length > 0 && (
        <LegendRow
          items={series.map((s) => {
            const end = running ? lastValue(rows, s.key) : null;
            return { label: s.label, color: s.color, shape: "line" as const, value: end == null ? undefined : format(end) };
          })}
        />
      )}
    </div>
  );
}

export interface FollowerPanel {
  key: string;
  label: string;
  /** smaller text beside the label, e.g. the platform of an account */
  sub?: string;
  color: string;
  /** first and last day the group has follower counts for, or null when it has none */
  span: { first: string; last: string } | null;
  /** how to fill the days after the data stops (LinkedIn: import a newer export) */
  fill?: string;
}

const shortDay = (d: string) => fmtDate(`${d}T00:00:00Z`);

/**
 * Followers over time as small multiples: one panel per platform or account, each on its own scale, so a big LinkedIn
 * page doesn't flatten the smaller accounts. `valueOn` gives a group's total on a day, or null where it has no count;
 * the change is measured from the day before the range (as the Net new figures are) when that day has a count.
 */
export function RangeFollowerPanels({
  panels,
  valueOn,
  height = 150,
  className = "sm:grid-cols-2",
  ...range
}: RangeProps & {
  panels: FollowerPanel[];
  valueOn: (key: string, date: Date) => number | null;
  /** grid columns for the panels */
  className?: string;
}) {
  const r = useRange(range as RangeProps, true);
  if (!panels.length) return <Empty>No accounts match these filters.</Empty>;
  return (
    <div>
      <RangeToolbar r={r} />
      <div className={cn("grid grid-cols-1 gap-3", className)}>
        {panels.map((p) => {
          const lastDay = p.span?.last;
          const rows = r.buckets.map((b) => {
            let value = valueOn(p.key, b.end);
            let day = ymd(b.end);
            // a long range plots one point per month or year: the newest bucket can end after the data does, so it takes the
            // last day that has a count instead of showing nothing (and wrongly saying the data stops at the bucket before)
            if (value == null && lastDay && lastDay >= ymd(b.start) && lastDay < day) {
              value = valueOn(p.key, new Date(`${lastDay}T00:00:00Z`));
              day = lastDay;
            }
            return { label: b.label, day, value };
          });
          const known = rows.filter((x) => x.value != null);
          const first = known[0];
          const last = known[known.length - 1];
          const before = valueOn(p.key, addDays(r.range.from, -1));
          const startsLate = !!first && before == null;
          const base = before ?? first?.value ?? null;
          const change = last?.value != null && base != null ? last.value - base : null;
          // live accounts are saved once a day, so a count a day or two old is not a gap
          const endsEarly = !!last && last.day < ymd(addDays(r.range.to, -2));
          return (
            <div key={p.key} className="rounded-xl border border-line p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                  <span className="truncate">{p.label}</span>
                </span>
                {p.sub && <span className="shrink-0 text-xs text-muted">{p.sub}</span>}
              </div>
              {last?.value != null ? (
                <>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                    <span className="text-xl font-semibold">{fmtNum(last.value)}</span>
                    {change != null && (
                      <span className="tabular text-xs text-muted">
                        <span className="font-semibold text-ink">
                          {change >= 0 ? "+" : ""}
                          {fmtNum(change)}
                        </span>
                        {base ? ` (${base >= 30 ? fmtPct((change / base) * 100, 1) : "n/m"})` : ""}
                        {startsLate ? ` since ${shortDay(first.day)}` : ""}
                        {endsEarly ? ` to ${shortDay(last.day)}` : ""}
                        {!startsLate && !endsEarly ? " in this range" : ""}
                      </span>
                    )}
                  </div>
                  <div style={{ height }} className="mt-2" role="img" aria-label={`${p.label} followers over time`}>
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={rows} margin={{ left: 0, right: 8, top: 6, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke="var(--line)" />
                        <XAxis dataKey="label" {...axisProps} minTickGap={28} />
                        <YAxis {...axisProps} width={52} domain={["auto", "auto"]} allowDecimals={false} tickFormatter={(v) => fmtNum(v)} />
                        <Tooltip content={<TooltipBox format={fmtNum} />} cursor={{ stroke: "var(--brand)", strokeDasharray: "3 3" }} />
                        <Line type="linear" dataKey="value" name={p.label} stroke={p.color} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  {endsEarly && (
                    <p className="mt-1 text-[11px] text-muted">
                      No counts after {shortDay(last.day)}.{p.fill ? ` ${p.fill}` : ""}
                    </p>
                  )}
                </>
              ) : (
                <div className="mt-2 flex items-center justify-center rounded-lg bg-surface-2 px-3 text-center text-xs text-muted" style={{ height: height + 28 }}>
                  {!p.span
                    ? "No follower history yet."
                    : p.span.last < r.from
                      ? `No counts for these dates: the data stops on ${shortDay(p.span.last)}.${p.fill ? ` ${p.fill}` : ""}`
                      : `No counts for these dates: the history starts on ${shortDay(p.span.first)}.`}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Posts per period (bars) against average engagement rate (line), with the same range controls. */
export function RangePostsVsRateChart({
  build,
  height = 300,
  ...range
}: RangeProps & { build: (buckets: Bucket[]) => { posts: number; rate: number | null }[] }) {
  const r = useRange(range as RangeProps);
  const rows = r.buckets.length ? build(r.buckets).map((row, i) => ({ ...row, label: r.buckets[i].label })) : [];
  return (
    <div>
      <RangeToolbar r={r} />
      <PostsVsRateChart data={rows} height={height} />
      <LegendRow items={[{ label: "Posts", color: "#bfdbfe", shape: "bar" }, { label: "Avg engagement rate", color: "#7653ed" }]} />
    </div>
  );
}
