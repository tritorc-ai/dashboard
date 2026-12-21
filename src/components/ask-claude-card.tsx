"use client";

import { useCallback, useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button, Card, CardHeader } from "@/components/ui";

interface LogRow {
  at: string;
  q?: string;
  tools?: string[];
  in?: number;
  out?: number;
  ok: boolean;
  error?: string;
}
interface State {
  configured: boolean;
  source: "environment" | "saved" | "";
  keyHint: string;
  enabled: boolean;
  model: string;
  models: string[];
  dailyLimit: number;
  usedToday: number;
  log: LogRow[];
}

const head = "mb-1 text-xs font-bold uppercase tracking-wide text-muted";
const field = "h-9 rounded-lg border border-line bg-surface px-2.5 text-sm outline-none focus:border-brand";

/** Settings > Ask Claude (administrators only): the API key, model, daily limit and what was asked. */
export function AskClaudeCard() {
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState("100");
  const [on, setOn] = useState(true);

  const apply = (j: State) => {
    setS(j);
    setModel(j.model);
    setLimit(String(j.dailyLimit));
    setOn(j.enabled);
  };
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/ask/settings", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      apply(j);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : "Could not load the settings.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const put = async (body: Record<string, unknown>, done: string) => {
    setMsg(null);
    try {
      const r = await fetch("/api/ask/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      apply(j);
      setKey("");
      setMsg({ ok: true, text: done });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
    }
  };
  const test = async () => {
    setMsg({ ok: true, text: "Asking Claude to say OK…" });
    try {
      const r = await fetch("/api/ask/test", { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setMsg({ ok: true, text: `Works: ${j.model} answered "${j.reply}" in ${(j.ms / 1000).toFixed(1)} s.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The test failed." });
    }
  };

  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Ask Claude" hint="Lets the team ask questions about the dashboard's numbers in plain English. Claude only reads; it never changes anything. Administrators only." />
      {err && !s ? (
        <p className="text-sm text-bad">{err}</p>
      ) : !s ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : (
        <div className="space-y-4 text-sm">
          <p className={s.configured ? "font-semibold text-good" : "text-muted"}>
            <Sparkles className="mr-1 inline size-4 text-brand" />
            {s.configured ? `Set up: key ${s.keyHint}${s.source === "environment" ? " (from the server settings)" : " (saved here)"}` : "Not set up yet: add an API key below."}
          </p>

          {s.source !== "environment" && (
            <div>
              <div className={head}>API key</div>
              <div className="flex flex-wrap gap-2">
                <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" aria-label="Anthropic API key" className={`${field} w-80 max-w-full`} />
                <Button variant="primary" size="sm" disabled={!key.trim()} onClick={() => void put({ key }, "Key saved.")}>
                  Save key
                </Button>
                {s.configured && (
                  <Button size="sm" onClick={() => confirm("Remove the saved API key? Ask Claude stops working until a key is added again.") && void put({ clearKey: true }, "Key removed.")}>
                    Remove the saved key
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-4">
            <label>
              <div className={head}>Model</div>
              <input list="ask-models" value={model} onChange={(e) => setModel(e.target.value)} className={`${field} w-56`} />
              <datalist id="ask-models">
                {s.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>
            <label>
              <div className={head}>Questions per day (whole team)</div>
              <input type="number" min={0} max={5000} value={limit} onChange={(e) => setLimit(e.target.value)} className={`${field} w-28`} />
            </label>
            <label className="flex h-9 items-center gap-2 font-semibold">
              <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Switched on
            </label>
            <Button size="sm" variant="primary" onClick={() => void put({ model, dailyLimit: Number(limit), enabled: on }, "Settings saved.")}>
              Save these settings
            </Button>
            <Button size="sm" disabled={!s.configured} onClick={() => void test()}>
              Test the connection
            </Button>
          </div>
          {msg && (
            <p role="status" className={msg.ok ? "font-semibold text-good" : "font-semibold text-bad"}>
              {msg.text}
            </p>
          )}

          <details className="rounded-xl border border-line bg-surface-2 p-3">
            <summary className="cursor-pointer font-semibold">How to get the API key (about two minutes)</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted">
              <li>Open console.anthropic.com and sign in. The Console is separate from the Claude chat subscription.</li>
              <li>Under Plans and billing, add some credit. The API is paid by use.</li>
              <li>Under API keys, create a key, copy it, paste it above and press Save key, then Test the connection.</li>
            </ol>
            <p className="mt-2 text-xs text-muted">
              What is sent to Anthropic: the question and the dashboard figures Claude asks for (post captions and numbers, follower counts, website traffic, ad results, lead totals, calendar rows). Email addresses and phone numbers are removed first. The key stays on the server and is never shown in the browser. Check Anthropic&apos;s current terms for how API data is handled.
            </p>
          </details>

          <div>
            <div className={head}>
              Recent questions · {s.usedToday} of {s.dailyLimit || "unlimited"} used today
            </div>
            {s.log.length === 0 ? (
              <p className="text-muted">Nothing asked yet.</p>
            ) : (
              <ul className="max-h-60 space-y-1 overflow-y-auto">
                {s.log.map((r, i) => (
                  <li key={i} className="flex flex-wrap gap-x-3 border-b border-line py-1 text-[12.5px]">
                    <span className="text-muted">{new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="min-w-0 flex-1">{r.q}</span>
                    <span className={r.ok ? "text-good" : "text-bad"}>{r.ok ? `${(r.in ?? 0) + (r.out ?? 0)} tokens` : r.error || "failed"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
