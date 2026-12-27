import { type ContinueWatchingItem, continueWatchingResponse, watchlistResponse } from "@matka/contracts/v1";
import { useCallback, useEffect, useRef, useState } from "react";

// Requests go out in turn, so one that hangs must not hold back the rest.
const timeout = () => AbortSignal.timeout(6000);
const get = (path: string) => fetch(`/api/v1/${path}`, { cache: "no-store", signal: timeout() });
const send = (path: string, method: string, titleId: string) =>
  fetch(`/api/v1/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ titleId }),
    signal: timeout(),
  });

// The signed-in viewer's My List and Continue Watching, shared by both of their devices.
// Staff previews turn it off.
export function useViewerLists(live: boolean) {
  const [saved, setSaved] = useState<string[]>([]);
  const [continuing, setContinuing] = useState<ContinueWatchingItem[]>([]);
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  // Changes go out one at a time, and a reload that a later change overtook is ignored.
  const queue = useRef(Promise.resolve());
  const version = useRef(0);

  // `asOf` is the number of changes asked for when this reload was queued.
  const load = useCallback(async (asOf: number) => {
    try {
      const [list, resume] = await Promise.all([get("watchlist"), get("continue-watching")]);
      // Without paid access there is nothing to show.
      const readable = (response: Response) => response.ok || response.status === 403;
      if (!readable(list) || !readable(resume)) throw new Error("Lists failed");
      const items = list.ok ? watchlistResponse.parse(await list.json()).items : [];
      const next = resume.ok ? continueWatchingResponse.parse(await resume.json()).items : [];
      if (asOf !== version.current) return;
      setSaved(items.map((item) => item.titleId));
      setContinuing(next);
      setStatus("ready");
    } catch {
      // Keep what is already on screen. Only a first load has nothing to show.
      setStatus((current) => (current === "ready" ? current : "failed"));
    }
  }, []);

  const refresh = useCallback(() => {
    const asOf = version.current;
    queue.current = queue.current.then(() => load(asOf));
  }, [load]);

  // The other device may have changed either list while this one was in the background.
  useEffect(() => {
    if (!live) return;
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [live, refresh]);

  function change(path: string, method: string, titleId: string, failure: string) {
    const asOf = ++version.current;
    setNotice("");
    queue.current = queue.current
      .then(async () => {
        const response = await send(path, method, titleId);
        if (!response.ok) setNotice(failure);
      })
      .catch(() => setNotice(failure))
      // Show what the server holds, whether or not the change worked.
      .then(() => load(asOf));
  }

  return {
    saved,
    continuing,
    notice,
    status,
    refresh,
    toggle(titleId: string) {
      const remove = saved.includes(titleId);
      setSaved((ids) => (remove ? ids.filter((id) => id !== titleId) : [titleId, ...ids]));
      change("watchlist", remove ? "DELETE" : "POST", titleId, "My List could not be updated. Check your plan, then try again.");
    },
    hide(titleId: string) {
      setContinuing((items) => items.filter((item) => item.titleId !== titleId));
      change("continue-watching", "DELETE", titleId, "That title could not be removed. Try again.");
    },
  };
}
