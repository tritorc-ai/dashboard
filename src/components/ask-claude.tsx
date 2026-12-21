"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui";
import { useMe } from "@/components/cal-ui";
import { cn } from "@/lib/cn";

interface Status {
  configured: boolean;
  enabled: boolean;
  model: string;
  dailyLimit: number;
  usedToday: number;
}
type Msg = { role: "user" | "assistant" | "error"; text: string; tools?: string[] };

const TOOL_NAMES: Record<string, string> = {
  data_status: "data freshness",
  overview: "overview numbers",
  top_posts: "post rankings",
  breakdown: "post breakdown",
  followers: "followers",
  website_traffic: "website traffic",
  ads: "Meta ads",
  leads: "Lead Desk",
  planning_calendar: "calendars",
};

const PROMPTS = [
  "How did we do in the last 30 days?",
  "Which posts performed best this month?",
  "Which post format gets the most engagement?",
  "How many website visits came from social media this month?",
  "What did we spend on Meta ads this month and what did we get?",
  "What is planned on the calendar for the next two weeks?",
];

interface Ctx {
  open: boolean;
  toggle: (v?: boolean) => void;
  status: Status | null;
}
const AskCtx = createContext<Ctx | null>(null);

/** Keeps the chat alive while someone moves between pages. */
export function AskProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    fetch("/api/ask", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setStatus(j))
      .catch(() => {});
  }, []);
  const toggle = useCallback((v?: boolean) => setOpen((o) => (v === undefined ? !o : v)), []);
  return (
    <AskCtx.Provider value={{ open, toggle, status }}>
      {children}
      <AskPanel setStatus={setStatus} />
    </AskCtx.Provider>
  );
}

export function AskButton() {
  const ctx = useContext(AskCtx);
  if (!ctx || (ctx.status && !ctx.status.enabled && ctx.status.configured)) return null;
  return (
    <Button variant="outline" size="sm" onClick={() => ctx.toggle()} aria-label="Ask Claude" aria-expanded={ctx.open} title="Ask Claude about the numbers">
      <Sparkles className="size-4 text-brand" />
      <span className="hidden sm:inline">Ask Claude</span>
    </Button>
  );
}

/** **bold**, bullet and numbered lists, paragraphs. Everything is plain React text, never raw HTML. */
function Md({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <b key={i}>{part.slice(2, -2)}</b> : <span key={i}>{part}</span>));
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    out.push(
      <Tag key={out.length} className={cn("my-1.5 space-y-0.5 pl-5", list.ordered ? "list-decimal" : "list-disc")}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  let table: string[][] | null = null;
  const flushTable = () => {
    if (!table) return;
    const [head, ...body] = table;
    out.push(
      <div key={out.length} className="my-2 overflow-x-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <thead>
            <tr>
              {head.map((c, i) => (
                <th key={i} className="border-b border-line px-2 py-1 text-left font-bold">
                  {inline(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, i) => (
                  <td key={i} className="border-b border-line/60 px-2 py-1">
                    {inline(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    table = null;
  };
  for (const line of text.split("\n")) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      if (/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && /-/.test(line)) continue; // the |---|---| row
      (table ??= []).push(line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      continue;
    }
    flushTable();
    const li = /^\s*(?:([-*•])|(\d+[.)]))\s+(.*)$/.exec(line);
    if (li) {
      const ordered = !li[1];
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push(li[3]);
    } else if (!line.trim()) flush();
    else {
      flush();
      out.push(
        <p key={out.length} className="my-1.5">
          {inline(line)}
        </p>,
      );
    }
  }
  flush();
  flushTable();
  return <>{out}</>;
}

function AskPanel({ setStatus }: { setStatus: (s: Status) => void }) {
  const ctx = useContext(AskCtx)!;
  const { isAdmin } = useMe();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [secs, setSecs] = useState(0);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const st = ctx.status;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy]);
  useEffect(() => {
    if (!busy) return;
    const t0 = Date.now();
    setSecs(0);
    const id = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, [busy]);
  useEffect(() => {
    if (ctx.open) input.current?.focus();
  }, [ctx.open]);
  useEffect(() => {
    if (!ctx.open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && ctx.toggle(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [ctx]);

  const send = async (q: string) => {
    q = q.trim();
    if (!q || busy) return;
    const next: Msg[] = [...msgs.filter((m) => m.role !== "error"), { role: "user", text: q }];
    setMsgs(next);
    setText("");
    setBusy(true);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map((m) => ({ role: m.role, content: m.text })) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not get an answer.");
      setMsgs([...next, { role: "assistant", text: j.answer, tools: j.tools }]);
      if (st) setStatus({ ...st, usedToday: j.used ?? st.usedToday });
    } catch (e) {
      setMsgs([...next, { role: "error", text: e instanceof Error ? e.message : "Could not get an answer." }]);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  if (!ctx.open) return null;
  return (
    <aside role="dialog" aria-label="Ask Claude" className="no-print fixed bottom-0 right-0 top-0 z-40 flex w-full max-w-[26rem] flex-col border-l border-line bg-surface shadow-[-8px_0_30px_rgba(16,24,40,0.15)]">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkles className="size-4 text-brand" />
        <b className="text-[15px]">Ask Claude</b>
        <span className="flex-1" />
        {msgs.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setMsgs([])}>
            New chat
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => ctx.toggle(false)} aria-label="Close">
          <X className="size-4" />
        </Button>
      </div>

      <div className="border-b border-line bg-brand-soft/50 px-4 py-2.5 text-[12.5px] leading-snug text-muted">
        <b className="text-ink">What this does:</b> an assistant for this dashboard. Ask in plain English and Claude looks up the dashboard&apos;s own numbers (posts, followers, website visits, Meta ads, Lead Desk, calendars) and answers from them. It only reads: it cannot change, send or delete anything.
      </div>

      {st && !st.configured ? (
        <div className="m-4 rounded-xl border border-line bg-surface-2 p-3 text-sm">
          Ask Claude is not set up yet. {isAdmin ? <>Add the API key under <a href="/settings" className="font-semibold text-brand underline">Settings, Ask Claude</a>. It takes two minutes.</> : "Ask an administrator to add the API key in Settings."}
        </div>
      ) : st && !st.enabled ? (
        <div className="m-4 rounded-xl border border-line bg-surface-2 p-3 text-sm">Ask Claude is switched off. An administrator can switch it on in Settings.</div>
      ) : (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-[13.5px] leading-relaxed">
            {msgs.length === 0 && (
              <div>
                <p className="text-muted">Try one of these, or type your own question:</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {PROMPTS.map((p) => (
                    <button key={p} type="button" onClick={() => void send(p)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-[12.5px] font-semibold hover:border-brand hover:text-brand">
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="ml-8 rounded-2xl rounded-br-sm bg-brand px-3 py-2 text-white">
                  {m.text}
                </div>
              ) : m.role === "error" ? (
                <div key={i} role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-bad">
                  {m.text}
                </div>
              ) : (
                <div key={i} className="mr-4 rounded-2xl rounded-bl-sm border border-line bg-surface-2 px-3 py-2">
                  <Md text={m.text} />
                  <div className="mt-1 flex items-center gap-3 text-[11.5px] text-muted">
                    {m.tools && m.tools.length > 0 && <span>Looked at: {[...new Set(m.tools.map((t) => TOOL_NAMES[t] ?? t))].join(", ")}</span>}
                    <button type="button" className="font-semibold hover:text-brand" onClick={() => void navigator.clipboard?.writeText(m.text)}>
                      Copy
                    </button>
                  </div>
                </div>
              ),
            )}
            {busy && <div className="text-[12.5px] text-muted">Claude is working… {secs} s</div>}
            <div ref={end} />
          </div>
          <div className="border-t border-line p-3">
            <div className="flex items-end gap-2">
              <textarea
                ref={input}
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(text);
                  }
                }}
                placeholder="Ask about the dashboard…"
                aria-label="Your question"
                className="min-h-[3.2rem] flex-1 resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-brand"
              />
              <Button variant="primary" onClick={() => void send(text)} disabled={busy || !text.trim()}>
                Ask
              </Button>
            </div>
            <p className="mt-2 text-[11.5px] text-muted">
              Answers come from the dashboard data; check important numbers. Email addresses and phone numbers are not sent to Claude.
              {st?.dailyLimit ? ` ${st.usedToday} of ${st.dailyLimit} team questions used today.` : ""}
            </p>
          </div>
        </>
      )}
    </aside>
  );
}
