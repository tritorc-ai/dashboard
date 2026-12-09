"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadDataset } from "@/lib/data";
import type { Campaign, Dataset, PlannedPost, PostEdit, WebRow } from "@/lib/types";
import { isSocial } from "@/lib/web";
import { resolveLinkPosts } from "@/lib/utm";

/**
 * Holds the dataset plus the changes marketing makes in the UI (tags, leads,
 * notes, campaigns, targets, planned posts). For now those changes are kept in
 * this browser's localStorage; once the database is connected they are written
 * to it instead, so the whole team shares them.
 */
interface Overlay {
  edits: Record<string, PostEdit>;
  planned: PlannedPost[];
  campaigns: Campaign[];
  targets: Record<string, number>;
}

const EMPTY: Overlay = { edits: {}, planned: [], campaigns: [], targets: {} };
const KEY = "tritorc_dashboard_overlay_v1";
const WEB_KEY = "tritorc_dashboard_web_v1";

interface Ctx {
  ds: Dataset | null;
  updatePost: (id: string, edit: PostEdit) => void;
  planned: PlannedPost[];
  addPlanned: (p: Omit<PlannedPost, "id">) => void;
  removePlanned: (id: string) => void;
  updatePlanned: (id: string, patch: Partial<Omit<PlannedPost, "id">>) => void;
  addCampaign: (name: string, product: string) => string;
  setTarget: (id: string, monthly: number) => void;
  resetLocalChanges: () => void;
  hasLocalChanges: boolean;
  /** Merge a GA4 CSV import: its dates replace existing rows for those dates. */
  importWeb: (rows: WebRow[], from: string, to: string) => void;
  clearWebImport: () => void;
  webImported: boolean;
  /** false when the browser refused to store the imported rows (too large) */
  webPersisted: boolean;
  /** Re-read the dataset; `force` also bypasses the server's 10-minute live-data cache. */
  reload: (force?: boolean) => Promise<void>;
  syncing: boolean;
  /** Removes a published post from every page (kept in the shared list so it can be restored in Settings). */
  hidePost: (id: string, label: string) => Promise<void>;
  restorePost: (id: string) => Promise<void>;
  hiddenPosts: { id: string; label: string }[];
}

const DataCtx = createContext<Ctx | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [base, setBase] = useState<Dataset | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(EMPTY);
  const [ready, setReady] = useState(false);
  const [webOverride, setWebOverride] = useState<WebRow[] | null>(null);
  const [webPersisted, setWebPersisted] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [hidden, setHidden] = useState<{ id: string; label: string }[]>([]);
  // true when the shared MongoDB is connected: changes are then saved there so the whole team sees them
  const shared = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const putShared = useCallback((body: Record<string, unknown>) => {
    if (!shared.current) return;
    void fetch("/api/state", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
  }, []);

  const reload = useCallback(async (force = false) => {
    setSyncing(true);
    try {
      setBase(await loadDataset({ refresh: force }));
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const sharedState = fetch("/api/state", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { configured: false }))
      .catch(() => ({ configured: false }));
    Promise.all([loadDataset(), sharedState]).then(([d, st]) => {
      if (!alive) return;
      let saved: Overlay = EMPTY;
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) saved = { ...EMPTY, ...JSON.parse(raw) };
      } catch {
        /* storage unavailable — run without persistence */
      }
      try {
        const rawWeb = localStorage.getItem(WEB_KEY);
        if (rawWeb) setWebOverride(JSON.parse(rawWeb));
      } catch {
        /* ignore */
      }
      if (st && st.configured) {
        shared.current = true;
        // the shared copy wins; if it is still empty, this browser's saved changes become the shared copy
        if (st.overlay) saved = { ...EMPTY, ...st.overlay };
        if (Array.isArray(st.web)) setWebOverride(st.web);
      }
      setOverlay(saved);
      setBase(d);
      setReady(true);
      // an old copy was shown at once while the server refreshes: pick up the fresh numbers shortly
      if (d.stale) setTimeout(() => { if (alive) void reload(false); }, 25000);
    });
    return () => {
      alive = false;
    };
  }, [reload]);

  useEffect(() => {
    fetch("/api/cal/hidden", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then((l: { id: string; label?: string }[]) => setHidden(l.filter((x) => x.id.startsWith("post:")).map((x) => ({ id: x.id.slice(5), label: String(x.label ?? "") }))))
      .catch(() => {});
  }, []);

  const hidePost = useCallback(async (id: string, label: string) => {
    const res = await fetch("/api/cal/hidden", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: `post:${id}`, label: label.slice(0, 160), kind: "post" }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not remove it");
    setHidden((h) => [...h.filter((x) => x.id !== id), { id, label }]);
  }, []);

  const restorePost = useCallback(async (id: string) => {
    const res = await fetch(`/api/cal/hidden?id=${encodeURIComponent(`post:${id}`)}`, { method: "DELETE" });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Could not restore it");
    setHidden((h) => h.filter((x) => x.id !== id));
  }, []);

  // keep the page fresh while it is open (the server caches live data for 10 minutes)
  useEffect(() => {
    if (!ready) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void reload(false);
    }, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [ready, reload]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(overlay));
    } catch {
      /* ignore */
    }
    if (shared.current) {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => putShared({ overlay }), 600);
    }
  }, [overlay, ready, putShared]);

  const ds = useMemo<Dataset | null>(() => {
    if (!base) return null;
    const web = webOverride ?? base.web;
    // sessions per post come from GA4: social rows whose utm_content is the post ID
    // utm_content is either a post ID (old links) or a tagged link's id that has been attached to a post
    const linkPost = resolveLinkPosts(base.utmLinks, base.posts);
    const sessionsByPost = new Map<string, number>();
    for (const r of web) {
      if (!r.content || !isSocial(r)) continue;
      const pid = linkPost.get(r.content) ?? r.content;
      sessionsByPost.set(pid, (sessionsByPost.get(pid) ?? 0) + r.sessions);
    }
    const gone = new Set(hidden.map((h) => h.id));
    const posts = base.posts.filter((p) => !gone.has(p.id)).map((p) => {
      const e = overlay.edits[p.id];
      const q = e ? { ...p, ...e } : p;
      if (webOverride) return { ...q, sessions: sessionsByPost.get(q.id) ?? null };
      return sessionsByPost.has(q.id) ? { ...q, sessions: sessionsByPost.get(q.id)! } : q;
    });
    return {
      ...base,
      web,
      posts,
      campaigns: [...base.campaigns, ...overlay.campaigns],
      targets: base.targets.map((t) =>
        overlay.targets[t.id] != null ? { ...t, monthly: overlay.targets[t.id] } : t,
      ),
    };
  }, [base, overlay, webOverride, hidden]);

  const updatePost = useCallback((id: string, edit: PostEdit) => {
    setOverlay((o) => ({ ...o, edits: { ...o.edits, [id]: { ...o.edits[id], ...edit } } }));
  }, []);

  const addPlanned = useCallback((p: Omit<PlannedPost, "id">) => {
    setOverlay((o) => ({ ...o, planned: [...o.planned, { ...p, id: `pl${Date.now()}` }] }));
  }, []);

  const removePlanned = useCallback((id: string) => {
    setOverlay((o) => ({ ...o, planned: o.planned.filter((x) => x.id !== id) }));
  }, []);

  const updatePlanned = useCallback((id: string, patch: Partial<Omit<PlannedPost, "id">>) => {
    setOverlay((o) => ({ ...o, planned: o.planned.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  }, []);

  const addCampaign = useCallback((name: string, product: string) => {
    const id = `c${Date.now()}`;
    setOverlay((o) => ({ ...o, campaigns: [...o.campaigns, { id, name, product }] }));
    return id;
  }, []);

  const setTarget = useCallback((id: string, monthly: number) => {
    setOverlay((o) => ({ ...o, targets: { ...o.targets, [id]: monthly } }));
  }, []);

  const resetLocalChanges = useCallback(() => setOverlay(EMPTY), []);

  const importWeb = useCallback(
    (rows: WebRow[], from: string, to: string) => {
      const kept = webOverride ? webOverride.filter((r) => r.date < from || r.date > to) : [];
      const next = [...kept, ...rows];
      setWebOverride(next);
      putShared({ web: next });
      try {
        localStorage.setItem(WEB_KEY, JSON.stringify(next));
        setWebPersisted(true);
      } catch {
        setWebPersisted(false); // works for this session, lost on reload
      }
    },
    [webOverride, putShared],
  );

  const clearWebImport = useCallback(() => {
    setWebOverride(null);
    putShared({ web: null });
    setWebPersisted(true);
    try {
      localStorage.removeItem(WEB_KEY);
    } catch {
      /* ignore */
    }
  }, [putShared]);

  const hasLocalChanges =
    Object.keys(overlay.edits).length +
      overlay.planned.length +
      overlay.campaigns.length +
      Object.keys(overlay.targets).length >
    0;

  const value: Ctx = {
    ds,
    updatePost,
    planned: overlay.planned,
    addPlanned,
    removePlanned,
    updatePlanned,
    addCampaign,
    setTarget,
    resetLocalChanges,
    hasLocalChanges,
    importWeb,
    clearWebImport,
    webImported: webOverride != null,
    webPersisted,
    reload,
    syncing,
    hidePost,
    restorePost,
    hiddenPosts: hidden,
  };

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useData() {
  const c = useContext(DataCtx);
  if (!c) throw new Error("useData must be used inside <DataProvider>");
  return c;
}
