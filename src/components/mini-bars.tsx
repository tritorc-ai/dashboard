import { cn } from "@/lib/cn";

/** A plain column chart: one bar per item, the value above it, a short label under it. */
export function MiniBars({ items, color = "var(--brand)", height = "h-40", format = (n: number) => n.toLocaleString("en-IN"), label }: { items: { label: string; value: number; title?: string }[]; color?: string; height?: string; format?: (n: number) => string; label: string }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  const dense = items.length > 16;
  return (
    <div className={cn("flex items-end gap-1", height)} role="img" aria-label={label}>
      {items.map((i, k) => (
        <div key={`${i.label}-${k}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={i.title ?? `${i.label}: ${format(i.value)}`}>
          {!dense && <span className="text-[10.5px] tabular text-muted">{i.value ? format(i.value) : ""}</span>}
          <span className="w-full rounded-t" style={{ height: `${(i.value / max) * 78}%`, minHeight: i.value ? 2 : 0, background: color }} />
          <span className={cn("max-w-full truncate text-[10px] text-muted", dense && k % Math.ceil(items.length / 12) !== 0 && "invisible")}>{i.label}</span>
        </div>
      ))}
    </div>
  );
}
