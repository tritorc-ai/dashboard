"use client";

import { useEffect, useState } from "react";
import { Eye, Send, Workflow, X } from "lucide-react";
import { Button, Card, CardHeader } from "@/components/ui";
import { COUNTRIES, DEFAULT_COUNTRIES } from "@/lib/cal";
import { cn } from "@/lib/cn";
import { extractEmails } from "@/lib/emails";
import { ScheduleEditor, type CalendarSchedule, type ReminderCfg, type Schedule } from "@/components/schedule-editor";

type Kind = "monthly";
interface Recipient {
  id: string;
  email: string;
  monthly: boolean;
  weekly: boolean;
  alerts: boolean;
}
interface Config {
  recipients: Recipient[];
  autoPublish: boolean;
  festivalIdeas: boolean;
  festivalCountries: string[];
  reportSchedule: Schedule;
  calendarSchedule: CalendarSchedule;
}
interface State {
  config: Config;
  recent: { key: string; at: string; what: string; to: number; test?: boolean; skipped?: string }[];
  next: { monthly: string; weekly: string; calendar: string };
  mailReady: boolean;
}

const KINDS: { k: Kind; label: string }[] = [
  { k: "monthly", label: "Monthly report" },
];
const head = "mb-1 text-xs font-bold uppercase tracking-wide text-muted";

/** Settings > Automations: who gets which email, and the two things the dashboard changes by itself. Administrators and editors only. */
export function AutomationsCard() {
  const [st, setSt] = useState<State | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [testKind, setTestKind] = useState<Kind | "calendar">("monthly");
  const [calDays, setCalDays] = useState(30);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // the addresses of the posting reminders (Planning calendar), which can be copied or moved into this list
  const [rem, setRem] = useState<ReminderCfg | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/automations", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not load");
        if (live) setSt(j);
      })
      .catch((e) => live && setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not load the automations" }));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/reminders", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && j?.config && setRem(j.config))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function save(next: Config) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/automations", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next) });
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
    if (!draft.trim()) return;
    const parts = extractEmails(draft);
    if (!parts.length) return setMsg({ ok: false, text: "No email address found in what you typed" });
    const have = new Set(st.config.recipients.map((r) => r.email.toLowerCase()));
    const add = parts.filter((p) => !have.has(p)).map((email) => ({ id: "r" + Math.random().toString(36).slice(2, 8), email, monthly: true, weekly: false, alerts: false }));
    if (await save({ ...st.config, recipients: [...st.config.recipients, ...add] })) {
      setDraft("");
      setMsg({ ok: true, text: add.length ? `Added ${add.length} address${add.length === 1 ? "" : "es"}` : "Already on the list" });
    }
  }

  /** Bring the posting-reminder addresses into this list; "move" also takes them off the reminder list. */
  async function bring(mode: "copy" | "move") {
    if (!st || !rem) return;
    const have = new Set(st.config.recipients.map((r) => r.email.toLowerCase()));
    const add = rem.recipients.filter((r) => !have.has(r.email.toLowerCase())).map((r) => ({ id: "r" + Math.random().toString(36).slice(2, 8), email: r.email.toLowerCase(), monthly: true, weekly: false, alerts: false }));
    if (mode === "move" && !confirm(`Move ${rem.recipients.length} address${rem.recipients.length === 1 ? "" : "es"} from the posting reminders to this list? They will stop getting posting reminders.`)) return;
    if (add.length && !(await save({ ...st.config, recipients: [...st.config.recipients, ...add] }))) return;
    if (mode === "move") {
      setBusy(true);
      try {
        const r = await fetch("/api/reminders", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...rem, recipients: [] }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not update the posting reminders");
        setRem(j.config);
      } catch (e) {
        setMsg({ ok: false, text: `Added here, but the reminder list was not changed: ${e instanceof Error ? e.message : "error"}` });
        return;
      } finally {
        setBusy(false);
      }
    }
    setMsg({ ok: true, text: mode === "move" ? `Moved ${rem.recipients.length} address${rem.recipients.length === 1 ? "" : "es"} (${add.length} new here)` : `Copied: ${add.length} new address${add.length === 1 ? "" : "es"} added` });
  }

  /** Put everyone on this list onto the daily posting reminders too (the planning calendar keeps its own list). */
  async function toReminders() {
    if (!st || !rem) return;
    const have = new Set(rem.recipients.map((r) => r.email.toLowerCase()));
    const add = st.config.recipients.filter((r) => !have.has(r.email.toLowerCase())).map((r) => ({ id: "r" + Math.random().toString(36).slice(2, 8), email: r.email.toLowerCase() }));
    if (!add.length) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/reminders", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...rem, recipients: [...rem.recipients, ...add] }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not update the posting reminders");
      setRem(j.config);
      setMsg({ ok: true, text: `${add.length} address${add.length === 1 ? "" : "es"} will now also get the daily posting reminders` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not update the posting reminders" });
    } finally {
      setBusy(false);
    }
  }

  /** Saves the Schedule section: the two automation schedules, and the posting-reminder timing when it changed. */
  async function saveSchedule(v: { report: Schedule; calendar: CalendarSchedule; rem: ReminderCfg | null }) {
    if (!st) return false;
    if (!(await save({ ...st.config, reportSchedule: v.report, calendarSchedule: v.calendar }))) return false;
    if (v.rem && rem && JSON.stringify([v.rem.enabled, v.rem.hour, v.rem.daysBefore]) !== JSON.stringify([rem.enabled, rem.hour, rem.daysBefore])) {
      try {
        const r = await fetch("/api/reminders", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...rem, enabled: v.rem.enabled, hour: v.rem.hour, daysBefore: v.rem.daysBefore }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Could not save the posting reminder timing");
        setRem(j.config);
      } catch (e) {
        setMsg({ ok: false, text: `Schedule saved, but not the posting reminder timing: ${e instanceof Error ? e.message : "error"}` });
        return false;
      }
    }
    setMsg({ ok: true, text: "Schedule saved" });
    return true;
  }

  async function sendCalendar() {
    const n = st?.config.recipients.length ?? 0;
    if (!confirm(`Email what the planning calendar has planned for the next ${calDays} days to all ${n} address${n === 1 ? "" : "es"} on this list now?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/automations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "calendar", days: calDays }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Could not send the email");
      setMsg({ ok: true, text: `Planning calendar emailed to ${j.to} address${j.to === 1 ? "" : "es"} (${j.posts} planned post${j.posts === 1 ? "" : "s"})` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not send the email" });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/automations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "test", kind: testKind }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Could not send the test email");
      setSt(j);
      setMsg({ ok: true, text: `Test email sent to ${j.to} address${j.to === 1 ? "" : "es"}` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not send the test email" });
    } finally {
      setBusy(false);
    }
  }

  const c = st?.config;
  const countries = c ? [...new Set([...DEFAULT_COUNTRIES, ...c.festivalCountries])] : [];
  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title="Automations"
        hint="Visible to administrators and editors only. Emails go only to the addresses below, each person choosing which ones; nothing is sent while the list is empty."
        action={<Workflow className="size-4 text-muted" aria-hidden />}
      />
      {!st || !c ? (
        <p className="text-sm text-muted">{msg ? "" : "Loading…"}</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <p className={head}>Who gets which email</p>
              {c.recipients.length === 0 ? (
                <p className="text-sm text-muted">No addresses yet. Add one below.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-muted">
                        <th className="py-1.5 font-semibold">Email</th>
                        {KINDS.map((k) => (
                          <th key={k.k} className="px-2 py-1.5 text-center font-semibold">
                            {k.label}
                          </th>
                        ))}
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {c.recipients.map((r) => (
                        <tr key={r.id} className="border-b border-line last:border-0">
                          <td className="max-w-[14rem] truncate py-1.5 pr-2" title={r.email}>
                            {r.email}
                          </td>
                          {KINDS.map((k) => (
                            <td key={k.k} className="px-2 text-center">
                              <input
                                type="checkbox"
                                aria-label={`${k.label} for ${r.email}`}
                                checked={r[k.k]}
                                disabled={busy}
                                onChange={(e) => void save({ ...c, recipients: c.recipients.map((x) => (x.id === r.id ? { ...x, [k.k]: e.target.checked } : x)) })}
                              />
                            </td>
                          ))}
                          <td className="text-right">
                            <button
                              type="button"
                              aria-label={`Remove ${r.email}`}
                              disabled={busy}
                              onClick={() => void save({ ...c, recipients: c.recipients.filter((x) => x.id !== r.id) })}
                              className="grid size-6 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-bad"
                            >
                              <X className="size-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                  placeholder="name@tritorc.com (paste several at once, even straight from Outlook)"
                  aria-label="Email address to add"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-[13px] outline-none focus:border-brand"
                />
                <Button type="submit" size="sm" variant="primary" disabled={busy || !draft.trim()}>
                  Add
                </Button>
              </form>
            </div>
            {rem &&
              (() => {
                const have = new Set(rem.recipients.map((r) => r.email.toLowerCase()));
                const missing = c.recipients.filter((r) => !have.has(r.email.toLowerCase()));
                return missing.length ? (
                  <div className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-[13px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                    <p className="font-semibold">
                      {missing.length} address{missing.length === 1 ? " on this list does" : "es on this list do"} not get the daily posting reminders
                    </p>
                    <p className="mt-1">
                      The posting reminders (what goes out today and tomorrow) have their own list on the planning calendar page. Not on it: {missing.map((r) => r.email).join(", ")}.
                    </p>
                    <Button size="sm" className="mt-2" disabled={busy} onClick={() => void toReminders()}>
                      Send them the posting reminders too
                    </Button>
                  </div>
                ) : null;
              })()}
            {rem && rem.recipients.length > 0 && (
              <div className="rounded-lg border border-line bg-surface-2 p-3 text-[13px]">
                <p className={head}>Posting reminder addresses</p>
                <p className="text-muted">
                  {rem.recipients.length} address{rem.recipients.length === 1 ? "" : "es"} get the Planning calendar posting reminders: {rem.recipients.map((r) => r.email).join(", ")}.
                  {(() => {
                    const have = new Set(c.recipients.map((r) => r.email.toLowerCase()));
                    const n = rem.recipients.filter((r) => !have.has(r.email.toLowerCase())).length;
                    return n ? ` ${n} not on this list yet.` : " All are already on this list.";
                  })()}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void bring("copy")}>
                    Copy to this list
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void bring("move")}>
                    Move to this list
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted">Copy keeps them on both lists. Move also takes them off the posting reminders. They get the monthly report; untick it for anyone who should not.</p>
              </div>
            )}
            <div>
              <ScheduleEditor
                key={JSON.stringify([c.reportSchedule, c.calendarSchedule, rem?.enabled, rem?.hour, rem?.daysBefore])}
                report={c.reportSchedule}
                calendar={c.calendarSchedule}
                rem={rem}
                next={st.next}
                disabled={busy}
                onSave={saveSchedule}
              />
              <p className={`${head} mt-4`}>Preview and send now</p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <span className="text-muted">Preview:</span>
                {KINDS.map((k) => (
                  <a key={k.k} href={`/api/automations/preview?kind=${k.k}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">
                    <Eye className="size-3.5" /> {k.label}
                  </a>
                ))}
                <a href={`/api/automations/preview?kind=calendar&days=${calDays}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand hover:underline">
                  <Eye className="size-3.5" /> Planning calendar
                </a>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select aria-label="Email to send" value={testKind} onChange={(e) => setTestKind(e.target.value as Kind | "calendar")} className="h-8 rounded-lg border border-line bg-surface px-2 text-[13px]">
                  {KINDS.map((k) => (
                    <option key={k.k} value={k.k}>
                      {k.label}
                    </option>
                  ))}
                  <option value="calendar">Planning calendar (what is planned)</option>
                </select>
                {testKind === "calendar" ? (
                  <>
                    <select aria-label="How far ahead" value={calDays} onChange={(e) => setCalDays(Number(e.target.value))} className="h-8 rounded-lg border border-line bg-surface px-2 text-[13px]">
                      {[7, 14, 30, 60].map((d) => (
                        <option key={d} value={d}>
                          Next {d} days
                        </option>
                      ))}
                    </select>
                    <Button size="sm" onClick={() => void sendCalendar()} disabled={busy || !c.recipients.length || !st.mailReady}>
                      <Send className="size-4" /> Email it now
                    </Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => void test()} disabled={busy || !c.recipients.some((r) => r[testKind]) || !st.mailReady}>
                    <Send className="size-4" /> Send a test now
                  </Button>
                )}
                {!st.mailReady && <span className="text-xs text-bad">Brevo is not connected on this server (BREVO_API_KEY), so nothing can be sent.</span>}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <p className={head}>Planning calendar</p>
              <label className="flex items-start gap-2 text-[13px]">
                <input type="checkbox" className="mt-0.5" checked={c.autoPublish} disabled={busy} onChange={(e) => void save({ ...c, autoPublish: e.target.checked })} />
                <span>
                  <b>Mark planned posts Published</b> when the post shows up in the live data (same platform, within a day of the planned date). Rows with nothing posted are marked red, “No post found”.
                </span>
              </label>
              <label className="mt-2 flex items-start gap-2 text-[13px]">
                <input type="checkbox" className="mt-0.5" checked={c.festivalIdeas} disabled={busy} onChange={(e) => void save({ ...c, festivalIdeas: e.target.checked })} />
                <span>
                  <b>Add festival ideas</b> two weeks ahead: an “Idea” row on the posting date of each public holiday and of the team&apos;s own dates. A row you delete is not added again.
                </span>
              </label>
              <div className={cn("mt-2 flex flex-wrap gap-1.5 pl-6", !c.festivalIdeas && "opacity-50")}>
                {countries.map((code) => {
                  const on = c.festivalCountries.includes(code);
                  return (
                    <label key={code} className={cn("flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12.5px]", on ? "border-brand bg-brand-soft font-semibold text-brand" : "border-line text-muted")}>
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={on}
                        disabled={busy || !c.festivalIdeas}
                        onChange={(e) => void save({ ...c, festivalCountries: e.target.checked ? [...c.festivalCountries, code] : c.festivalCountries.filter((x) => x !== code) })}
                      />
                      {COUNTRIES[code] ?? code}
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <p className={head}>Recently sent</p>
              {st.recent.length === 0 ? (
                <p className="text-sm text-muted">Nothing sent yet.</p>
              ) : (
                <ul className="space-y-1 text-[13px] text-muted">
                  {st.recent.map((l) => (
                    <li key={l.key + l.at}>
                      {new Date(l.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} · {l.what}
                      {l.skipped ? ` · not sent: ${l.skipped}` : ` · to ${l.to} address${l.to === 1 ? "" : "es"}`}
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
