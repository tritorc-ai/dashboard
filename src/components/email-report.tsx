"use client";

import { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui";

const KEY = "tritorc-report-recipients";

/** "Email" button for the monthly report: asks who to send it to (remembered in this browser) and sends it through Brevo. */
export function EmailReport({ subject, html }: { subject: string; html: () => string }) {
  const [open, setOpen] = useState(false);
  // only mounted after a click, so reading the browser's storage here is safe
  const [to, setTo] = useState(() => (typeof window === "undefined" ? "" : window.localStorage.getItem(KEY) ?? ""));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async () => {
    const list = to.split(/[\s,;]+/).filter(Boolean);
    if (!list.length) return setMsg({ ok: false, text: "Add at least one email address." });
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/reports/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to: list, subject, html: html() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ ok: false, text: json.error ?? "Could not send the report." });
      window.localStorage.setItem(KEY, list.join(", "));
      setMsg({ ok: true, text: `Sent to ${json.sent} ${json.sent === 1 ? "address" : "addresses"}.` });
    } catch {
      setMsg({ ok: false, text: "Could not send the report. Is the dashboard running?" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <Button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Mail className="size-4" /> Email
      </Button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-2 w-80 max-w-[90vw] rounded-xl border border-line bg-surface p-3 text-sm shadow-lg print:hidden">
          <label htmlFor="report-to" className="text-xs text-muted">
            Send this report to (separate addresses with commas)
          </label>
          <textarea
            id="report-to"
            rows={2}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="name@tritorc.com, other@tritorc.com"
            className="mt-1 w-full rounded-lg border border-line bg-surface p-2"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <Button size="sm" variant="primary" disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : "Send report"}
            </Button>
            <button type="button" className="text-xs text-muted hover:text-ink" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "mt-2 text-good" : "mt-2 text-bad"}>
              {msg.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
