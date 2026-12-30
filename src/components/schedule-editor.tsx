"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui";

/**
 * Settings > Automations > Schedule: when each email goes out (India time) and how often.
 *  - Monthly report: on/off, day of the month, time
 *  - Planning calendar email: off / daily / weekly / monthly, the day, time and how many days ahead
 *  - Posting reminders: on/off, the time and which days before the post
 */
export type Frequency = "off" | "daily" | "weekly" | "monthly";
export interface Schedule {
  frequency: Frequency;
  weekday: number;
  day: number;
  hour: number;
  minute: number;
  since?: string;
}
export interface CalendarSchedule extends Schedule {
  days: number;
}
export interface ReminderCfg {
  enabled: boolean;
  recipients: { id: string; email: string }[];
  daysBefore: number[];
  hour: number;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS = Array.from({ length: 28 }, (_, i) => i + 1);
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 15, 30, 45];
const AHEAD = [7, 14, 30, 60];
const LEADS = [
  { d: 2, label: "2 days before" },
  { d: 1, label: "The day before" },
  { d: 0, label: "On the day" },
];
const hourText = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "am" : "pm"}`;
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const sel = "h-8 rounded-lg border border-line bg-surface px-2 text-[13px]";
const row = "grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-[180px_1fr]";

function Time({ s, set, label }: { s: { hour: number; minute: number }; set: (h: number, m: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <select aria-label={`${label}: hour`} value={s.hour} onChange={(e) => set(Number(e.target.value), s.minute)} className={sel}>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {hourText(h).replace(" ", `:${String(s.minute).padStart(2, "0")} `)}
          </option>
        ))}
      </select>
      <select aria-label={`${label}: minutes`} value={s.minute} onChange={(e) => set(s.hour, Number(e.target.value))} className={sel}>
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            :{String(m).padStart(2, "0")}
          </option>
        ))}
      </select>
    </span>
  );
}

function When({ s, set, label, allow }: { s: Schedule; set: (p: Partial<Schedule>) => void; label: string; allow: Frequency[] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={`${label}: how often`} value={s.frequency} onChange={(e) => set({ frequency: e.target.value as Frequency })} className={sel}>
        {allow.map((f) => (
          <option key={f} value={f}>
            {f === "off" ? "Off" : f === "daily" ? "Every day" : f === "weekly" ? "Every week" : "Every month"}
          </option>
        ))}
      </select>
      {s.frequency === "weekly" && (
        <>
          <span className="text-muted">on</span>
          <select aria-label={`${label}: weekday`} value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} className={sel}>
            {WEEKDAYS.map((w, i) => (
              <option key={w} value={i}>
                {w}
              </option>
            ))}
          </select>
        </>
      )}
      {s.frequency === "monthly" && (
        <>
          <span className="text-muted">on the</span>
          <select aria-label={`${label}: day of the month`} value={s.day} onChange={(e) => set({ day: Number(e.target.value) })} className={sel}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {ord(d)}
              </option>
            ))}
          </select>
        </>
      )}
      {s.frequency !== "off" && (
        <>
          <span className="text-muted">at</span>
          <Time s={s} set={(hour, minute) => set({ hour, minute })} label={label} />
        </>
      )}
    </div>
  );
}

export function ScheduleEditor({
  report,
  calendar,
  rem,
  next,
  disabled,
  onSave,
}: {
  report: Schedule;
  calendar: CalendarSchedule;
  rem: ReminderCfg | null;
  next: { monthly?: string; calendar?: string };
  disabled?: boolean;
  onSave: (v: { report: Schedule; calendar: CalendarSchedule; rem: ReminderCfg | null }) => Promise<boolean>;
}) {
  const [r, setR] = useState(report);
  const [c, setC] = useState(calendar);
  const [m, setM] = useState(rem);
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify([r, c, m]) !== JSON.stringify([report, calendar, rem]);

  return (
    <div>
      <p className="mb-1 flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-muted">
        <CalendarClock className="size-3.5" /> Schedule (India time)
      </p>
      <div className="space-y-2 text-[13px]">
        <div className={row}>
          <div>
            <b>Monthly report</b>
            <p className="text-xs text-muted">Last month&apos;s report</p>
          </div>
          <div>
            <When s={r} set={(p) => setR({ ...r, ...p })} label="Monthly report" allow={["monthly", "off"]} />
            <p className="mt-1 text-xs text-muted">{r.frequency === "off" ? "Not sent automatically." : next.monthly && !changed ? `Next: ${next.monthly}` : "Save to see the next date."}</p>
          </div>
        </div>

        <div className={row}>
          <div>
            <b>Planning calendar</b>
            <p className="text-xs text-muted">What is planned, to everyone on the list</p>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <When s={c} set={(p) => setC({ ...c, ...p })} label="Planning calendar" allow={["off", "daily", "weekly", "monthly"]} />
              {c.frequency !== "off" && (
                <>
                  <span className="text-muted">covering the next</span>
                  <select aria-label="Planning calendar: days ahead" value={c.days} onChange={(e) => setC({ ...c, days: Number(e.target.value) })} className={sel}>
                    {AHEAD.map((d) => (
                      <option key={d} value={d}>
                        {d} days
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            <p className="mt-1 text-xs text-muted">{c.frequency === "off" ? "Only sent when you click “Email it now” below." : next.calendar && !changed ? `Next: ${next.calendar}` : "Save to see the next date."}</p>
          </div>
        </div>

        {m && (
          <div className={row}>
            <div>
              <b>Posting reminders</b>
              <p className="text-xs text-muted">Which posts are due, to the posting reminder list</p>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Posting reminders: on or off" value={m.enabled ? "on" : "off"} onChange={(e) => setM({ ...m, enabled: e.target.value === "on" })} className={sel}>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
                {m.enabled && (
                  <>
                    {LEADS.map((l) => (
                      <label key={l.d} className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={m.daysBefore.includes(l.d)}
                          onChange={(e) => setM({ ...m, daysBefore: e.target.checked ? [...m.daysBefore, l.d].sort((a, b) => b - a) : m.daysBefore.filter((x) => x !== l.d) })}
                        />
                        {l.label}
                      </label>
                    ))}
                    <span className="text-muted">at</span>
                    <select aria-label="Posting reminders: hour" value={m.hour} onChange={(e) => setM({ ...m, hour: Number(e.target.value) })} className={sel}>
                      {HOURS.map((h) => (
                        <option key={h} value={h}>
                          {hourText(h)}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-muted">{!m.enabled ? "No posting reminders are sent." : m.daysBefore.length ? "Only on days that have a post planned." : "Tick at least one day."}</p>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={disabled || busy || !changed || (m?.enabled === true && !m.daysBefore.length)}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave({ report: r, calendar: c, rem: m });
              } finally {
                setBusy(false);
              }
            }}
          >
            Save schedule
          </Button>
          {changed && <span className="text-xs text-muted">Unsaved changes</span>}
          <span className="text-xs text-muted">Emails go out within 10 minutes of the time set.</span>
        </div>
      </div>
    </div>
  );
}
