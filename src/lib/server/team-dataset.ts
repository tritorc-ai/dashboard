import type { Dataset, WebRow } from "../types";
import { applyOverlay, EMPTY_OVERLAY, type Overlay } from "../overlay";
import { getDataset } from "./dataset-cache";
import { mongoConfigured, readState } from "./mongo";
import { readCal } from "./cal-store";

/**
 * The dataset as the team sees it in the browser: the live data plus the tags, leads and tag rules they entered, without
 * the posts they removed. The emails the server sends use it, so their numbers match the screens.
 */
export async function teamDataset(): Promise<Dataset | null> {
  const { ds } = await getDataset(false);
  if (!ds) return null;
  let overlay: Overlay = EMPTY_OVERLAY;
  let web: WebRow[] | null = null;
  if (mongoConfigured()) {
    try {
      const [o, w] = await Promise.all([readState<Overlay>("overlay"), readState<WebRow[]>("web")]);
      if (o && typeof o === "object") overlay = { ...EMPTY_OVERLAY, ...o };
      if (Array.isArray(w)) web = w;
    } catch {
      /* the base numbers are still right */
    }
  }
  const hidden = new Set((await readCal("hidden")).filter((r) => r.id.startsWith("post:")).map((r) => r.id.slice(5)));
  return applyOverlay(ds, { overlay, hidden, web });
}
