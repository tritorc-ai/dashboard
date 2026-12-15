"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Send, X } from "lucide-react";
import { Button, Card, CardHeader } from "@/components/ui";
import { cn } from "@/lib/cn";

interface Config {
  enabled: boolean;
  recipients: { id: string; email: string }[];
  daysBefore: number[];
  hour: number;
}
interface State {
  config: Config;
  recent: { key: string; sentAt: string; to: number; posts: number }[];
  next: { day: string; daysBefore: number; posts: { topic: string; platforms: string[] }[]; sent: boolean }[];
  mailReady: boolean;
}

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
const LEADS: { n: number; label: string }[] = [
  { n: 0, label: "On the day" },
  { n: 1, label: "1 day before" },
  { n: 2, label: "2 days before" },
  { n: 3, label: "3 days before" },
];
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "am" : "pm"}`;
const dayText = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Email reminders for the planning calendar. Shown to administrators and editors only (the page decides; the API refuses viewers too). */
export function RemindersCard() {
  const [st, setSt] = useState<State | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/reminders", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not load");
      setSt(j);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not load the reminders" });
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function save(next: Config) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/reminders", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not save");
      setSt(j);
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addEmails() {
    if (!st) return;
    const parts = draft.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return;
    const bad = parts.find((p) => !EMAIL.test(p));
    if (bad) return setMsg({ ok: false, text: `“${bad}” is not a valid email address` });
    const have = new Set(st.config.recipients.map((r) => r.email));
    const add = [...new Set(parts)].filter((p) => !have.has(p)).map((email) => ({ id: "r" + Math.random().toString(36).slice(2, 8), email }));
    if (await save({ ...st.config, recipients: [...st.config.recipients, ...add] })) {
      setDraft("");
      setMsg({ ok: true, text: add.length ? `Added ${add.length} address${add.length === 1 ? "" : "es"}` : "Already on the list" });
    }
  }

  async function test() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/reminders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not send the test email");
      setSt(j);
      setMsg({ ok: true, text: `Test email sent to ${j.to} address${j.to === 1 ? "" : "es"}${j.day ? ` (it lists ${j.posts} post${j.posts === 1 ? "" : "s"} planned for ${dayText(j.day)})` : " (nothing is planned in the next 7 days, so it has no posts)"}` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not send the test email" });
    } finally {
      setBusy(false);
    }
  }

  const c = st?.config;
  return (
    <Card className="mt-5">
      <CardHeader
        title="Email reminders for posting dates"
        hint="Visible to administrators and editors only. Every morning the dashboard emails these addresses the posts the planning calendar has for that day (rows marked Published are left out)."
        action={<BellRing className="size-4 text-muted" aria-hidden />}
      />
      {!st || !c ? (
        <p className="text-sm text-muted">{msg ? "" : "Loading…"}</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-[13px] font-semibold">
              <input type="checkbox" checked={c.enabled} disabled={busy} onChange={(e) => void save({ ...c, enabled: e.target.checked })} /> Send reminders
            </label>
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">Who gets the email</p>
              {c.recipients.length === 0 ? (
                <p className="text-sm text-muted">No addresses yet. Add one below.</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {c.recipients.map((r) => (
                    <li key={r.id} className="flex items-center gap-1 rounded-full border border-line bg-surface-2 py-0.5 pl-3 pr-1 text-[13px]">
                      {r.email}
                      <button
                        type="button"
                        aria-label={`Remove ${r.email}`}
                        disabled={busy}
                        onClick={() => void save({ ...c, recipients: c.recipients.filter((x) => x.id !== r.id) })}
                        className="grid size-5 place-items-center rounded-full text-muted hover:bg-surface hover:text-bad"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void addEmails();
                }}
              >
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  type="text"
                  inputMode="email"
                  placeholder="name@tritorc.com (several can be separated by commas)"
                  aria-label="Email address to add"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-[13px] outline-none focus:border-brand"
                />
                <Button type="submit" size="sm" variant="primary" disabled={busy || !draft.trim()}>
                  Add
                </Button>
              </form>
            </div>
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">When</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {LEADS.map((l) => (
                  <label key={l.n} className="flex items-center gap-1.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={c.daysBefore.includes(l.n)}
                      disabled={busy}
                      onChange={(e) => void save({ ...c, daysBefore: e.target.checked ? [...c.daysBefore, l.n] : c.daysBefore.filter((x) => x !== l.n) })}
                    />
                    {l.label}
                  </label>
                ))}
              </div>
              <label className="mt-2 flex items-center gap-2 text-[13px]">
                Send at
                <select
                  value={c.hour}
                  disabled={busy}
                  onChange={(e) => void save({ ...c, hour: Number(e.target.value) })}
                  className="h-8 rounded-lg border border-line bg-surface px-2 text-[13px]"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {hourLabel(h)}
                    </option>
                  ))}
                </select>
                India time
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void test()} disabled={busy || !c.recipients.length || !st.mailReady}>
                <Send className="size-4" /> Send a test email
              </Button>
              {!st.mailReady && <span className="text-xs text-bad">Brevo is not connected on this server (BREVO_API_KEY), so nothing can be sent.</span>}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">Next reminders</p>
              {c.daysBefore.length === 0 ? (
                <p className="text-sm text-muted">Tick at least one day above to receive reminders.</p>
              ) : (
                <ul className="space-y-1.5 text-[13px]">
                  {st.next.map((n) => (
                    <li key={n.day + n.daysBefore} className="rounded-lg bg-surface-2 px-3 py-2">
                      <span className="font-semibold">{LEADS.find((l) => l.n === n.daysBefore)?.label}</span> · posts for {dayText(n.day)}:{" "}
                      {n.posts.length ? (
                        <>
                          {n.posts.length} planned{n.sent ? " · already sent" : ""}
                          <span className="block text-muted">{n.posts.slice(0, 3).map((p) => p.topic).join(" · ")}{n.posts.length > 3 ? ` · +${n.posts.length - 3} more` : ""}</span>
                        </>
                      ) : (
                        <span className="text-muted">nothing planned, so no email</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-muted">Recently sent</p>
              {st.recent.length === 0 ? (
                <p className="text-sm text-muted">Nothing sent yet.</p>
              ) : (
                <ul className="space-y-1 text-[13px] text-muted">
                  {st.recent.map((l) => (
                    <li key={l.key}>
                      {new Date(l.sentAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} · {l.posts} post{l.posts === 1 ? "" : "s"} to {l.to} address{l.to === 1 ? "" : "es"}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
      {msg && (
        <p role="status" className={cn("mt-3 flex items-center gap-1.5 text-[13px] font-semibold", msg.ok ? "text-good" : "text-bad")}>
          {msg.text}
        </p>
      )}
    </Card>
  );
}
