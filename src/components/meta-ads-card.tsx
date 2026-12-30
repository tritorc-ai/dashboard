"use client";

import { useEffect, useState } from "react";
import { Megaphone } from "lucide-react";
import { Button, Card, CardHeader } from "@/components/ui";

interface State {
  configured: boolean;
  source: "environment" | "saved" | "";
  hint: string;
  account: string;
  accountName?: string;
  currency?: string;
}

const field = "h-9 rounded-lg border border-line bg-surface px-2.5 text-sm outline-none focus:border-brand";

/** Settings > Meta Ads (administrators only): paste the System User token; the server checks it with Meta before saving. */
export function MetaAdsCard() {
  const [s, setS] = useState<State | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/meta-ads/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => live && setS(j))
      .catch(() => live && setMsg({ ok: false, text: "Could not load the Meta Ads settings." }));
    return () => {
      live = false;
    };
  }, []);

  const send = async (method: "PUT" | "DELETE") => {
    setBusy(true);
    setMsg(method === "PUT" ? { ok: true, text: "Checking the token with Meta…" } : null);
    try {
      const r = await fetch("/api/meta-ads/settings", { method, headers: { "Content-Type": "application/json" }, body: method === "PUT" ? JSON.stringify({ token }) : undefined });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setS(j);
      setToken("");
      setMsg({ ok: true, text: method === "PUT" ? `Works: connected to the ad account “${j.accountName}”${j.currency ? ` (${j.currency})` : ""}. The ads appear on the dashboard within a minute.` : "Token removed." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Meta Ads" hint="Brings Facebook and Instagram ad spend, reach, clicks and leads into the dashboard. Paste the System User token (ads_read) from Meta Business Settings. Administrators only." />
      {!s ? (
        <p className="text-sm text-muted">{msg?.text ?? "Loading…"}</p>
      ) : (
        <div className="space-y-3 text-sm">
          <p className={s.configured ? "font-semibold text-good" : "text-muted"}>
            <Megaphone className="mr-1 inline size-4 text-brand" />
            {s.configured ? `Connected: token ${s.hint}${s.source === "environment" ? " (from the server settings)" : " (saved here)"}` : "Not connected yet: paste the token below."}
            {s.account ? <span className="ml-1 font-normal text-muted">Ad account {s.account.replace(/^act_/, "")}.</span> : <span className="ml-1 font-normal text-bad">The ad account ID is not set on the server.</span>}
          </p>
          {s.source !== "environment" && (
            <div className="flex flex-wrap gap-2">
              <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste the token here (starts with EAA)" autoComplete="off" aria-label="Meta Ads token" className={`${field} w-96 max-w-full`} />
              <Button variant="primary" size="sm" disabled={busy || !token.trim()} onClick={() => void send("PUT")}>
                Check and save
              </Button>
              {s.source === "saved" && (
                <Button size="sm" disabled={busy} onClick={() => confirm("Remove the saved Meta Ads token? Ad numbers stop updating until a token is added again.") && void send("DELETE")}>
                  Remove
                </Button>
              )}
            </div>
          )}
          {msg && <p className={msg.ok ? "text-good" : "text-bad"}>{msg.text}</p>}
          <p className="text-xs text-muted">Where to get it: Meta Business Settings → System users → Tritorc → Generate token → app WA_Auto, expiry Never, permission ads_read → Copy. If you paste extra text by mistake, the dashboard finds the token in it. The token is never shown again here.</p>
        </div>
      )}
    </Card>
  );
}
