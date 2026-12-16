import type { BrevoResult } from "@/lib/server/brevo-api";

/** how long a download is reused when moving between pages that show Brevo data (Brevo, Funnels) */
const REUSE_MS = 2 * 60 * 1000;
/** when the server answered with an old copy, it is fetching a fresh one: ask again after this */
export const STALE_RETRY_MS = 12 * 1000;

let last: { at: number; p: Promise<BrevoResult> } | null = null;

/** Brevo data for the browser. `refresh` makes the server fetch fresh data from Brevo and wait for it. */
export function fetchBrevo(refresh = false): Promise<BrevoResult> {
  if (!refresh && last && Date.now() - last.at < REUSE_MS) return last.p;
  const p = fetch(`/api/brevo${refresh ? "?refresh=1" : ""}`, { cache: "no-store" }).then((r) => r.json() as Promise<BrevoResult>);
  const entry = { at: Date.now(), p };
  last = entry;
  // an old copy, an error or a failed download is not worth reusing
  const drop = () => {
    if (last === entry) last = null;
  };
  p.then((j) => (j.stale || j.error || !j.configured) && drop(), drop);
  return p;
}
