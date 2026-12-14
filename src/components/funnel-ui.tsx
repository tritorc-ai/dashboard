import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface FunnelStep {
  label: string;
  /** Drives the width in "data" scale and the conversion figures */
  value: number;
  /** What is printed on the shape (defaults to the value) */
  text?: string;
  /** Fill colour (any CSS colour). White text is drawn on it, so keep it dark enough */
  color: string;
  /** Right-hand column; when absent a conversion summary is shown */
  aside?: ReactNode;
}

// literal class names so Tailwind generates them
const MIN_H: Record<string, string> = { "h-28": "min-h-28", "h-24": "min-h-24", "h-[4.5rem]": "min-h-[4.5rem]" };

const pct = (n: number) => `${n >= 10 ? n.toFixed(0) : n.toFixed(1)}%`;

/**
 * Stacked funnel: one trapezoid per step, each narrowing into the next.
 * scale "data": widths follow the values (so the drop-off is visible); "log": widths follow the logarithm of the values
 * (for steps that differ by orders of magnitude, like reach versus leads); "even": a fixed, even taper (for stages
 * whose numbers are not comparable, like content stages).
 */
export function FunnelChart({
  steps,
  scale = "data",
  rowHeight = "h-[4.5rem]",
  showConversion = true,
}: {
  steps: FunnelStep[];
  scale?: "data" | "log" | "even";
  rowHeight?: string;
  showConversion?: boolean;
}) {
  const max = Math.max(...steps.map((s) => s.value), 1);
  const MIN = 22; // % of full width, so the last step is still readable
  const widthOf = (i: number) => {
    if (scale === "even") return 100 - (i * (100 - MIN - 14)) / Math.max(steps.length - 1, 1);
    if (scale === "log") return MIN + ((100 - MIN) * Math.log10(steps[i].value + 1)) / Math.log10(max + 1);
    return Math.max(MIN, (steps[i].value / max) * 100);
  };

  return (
    <ol className="space-y-0.5" aria-label="Funnel">
      {steps.map((s, i) => {
        const top = widthOf(i);
        const bottom = i < steps.length - 1 ? widthOf(i + 1) : top * 0.82;
        const prev = i > 0 ? steps[i - 1].value : null;
        const conv = prev ? (s.value / prev) * 100 : null;
        return (
          <li key={s.label} className="grid items-stretch gap-x-5 gap-y-1 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <div className={cn("relative self-stretch", MIN_H[rowHeight] ?? "min-h-[4.5rem]")}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
                <polygon
                  points={`${50 - top / 2},0 ${50 + top / 2},0 ${50 + bottom / 2},100 ${50 - bottom / 2},100`}
                  fill={s.color}
                />
              </svg>
              <div className="absolute inset-0 grid place-content-center text-center text-white">
                <div className="text-[11px] font-semibold uppercase tracking-wide opacity-90">{s.label}</div>
                <div className="tabular whitespace-pre-line text-lg font-bold leading-tight">{s.text ?? Math.round(s.value).toLocaleString("en-IN")}</div>
              </div>
            </div>
            <div className="flex min-w-0 items-center py-1 text-sm"><div className="min-w-0 flex-1">
              {s.aside ??
                (showConversion && (
                  <span className="text-muted">
                    {conv != null && conv > 100 ? (
                      <>
                        <b className="tabular text-ink">{pct(conv)}</b> of the step above (more than it, so this step is not a drop-off)
                      </>
                    ) : conv != null ? (
                      <>
                        <b className="tabular text-ink">{pct(conv)}</b> of the step above · {pct(100 - conv)} drop off
                      </>
                    ) : (
                      "Top of the funnel"
                    )}
                  </span>
                ))}
            </div></div>
          </li>
        );
      })}
    </ol>
  );
}

/** Small labelled number used in the stage detail rows. */
export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-2 px-2.5 py-1.5">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="tabular text-sm font-semibold">{value}</div>
    </div>
  );
}
