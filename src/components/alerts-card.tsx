"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { useData } from "@/components/data-provider";
import { buildAlerts, type Alert } from "@/lib/alerts";
import { cn } from "@/lib/cn";

/** "Needs attention" on the Overview: failing syncs, stale LinkedIn data, posting gaps, follower or engagement drops, expiring tokens and plans. Hidden when there is nothing to flag. */
export function AlertsCard() {
  const { ds } = useData();
  const [opened] = useState(() => Date.now());
  const [remote, setRemote] = useState<Alert[]>([]);

  // the checks that need the Meta and Brevo services run on the server
  useEffect(() => {
    let live = true;
    fetch("/api/alerts")
      .then((r) => r.json())
      .then((j) => {
        if (live && Array.isArray(j)) setRemote(j);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const alerts = useMemo(() => {
    if (!ds) return [];
    return [...buildAlerts(ds, opened), ...remote].sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1));
  }, [ds, opened, remote]);

  if (!alerts.length) return null;

  return (
    <Card className="mb-4">
      <CardHeader title={`Needs attention · ${alerts.length}`} hint="Worked out from the live data each time you open the dashboard" />
      <ul className="divide-y divide-line">
        {alerts.map((a) => (
          <li key={a.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
            <AlertTriangle className={cn("mt-0.5 size-4 shrink-0", a.level === "bad" ? "text-bad" : "text-warn")} aria-label={a.level === "bad" ? "Problem" : "Warning"} />
            <div className="min-w-0 flex-1 text-sm">
              <div className="font-medium">{a.title}</div>
              <div className="text-muted">{a.detail}</div>
            </div>
            {a.href && (
              <Link href={a.href} className="inline-flex shrink-0 items-center gap-1 text-sm text-brand hover:underline">
                Open <ArrowRight className="size-3.5" />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
