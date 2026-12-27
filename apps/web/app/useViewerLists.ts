import { type ContinueWatchingItem, continueWatchingResponse } from "@matka/contracts/v1";
import { useCallback, useEffect, useRef, useState } from "react";

const get = (path: string) => fetch(`/api/v1/${path}`, { cache: "no-store" });
const send = (path: string, method: string, titleId: string) =>
  fetch(`/api/v1/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ titleId }),
  });

// The signed-in viewer's My List and Continue Watching, shared by both of their devices.
// Staff previews turn it off.
export function useViewerLists(live: boolean) {
  const [saved, setSaved] = useState<string[]>([]);
  const [continuing, setContinuing] = useState<ContinueWatchingItem[]>([]);
  const [notice, setNotice] = useState("");
  // Changes go out one at a time, and a reload that a later change overtook is ignored.
  const queue = useRef(Promise.resolve());
  const version = useRef(0);

  const load = useCallback(async () => {
    const current = version.current;
    const [list, resume] = await Promise.all([get("watchlist"), get("continue-watching")]);
    // Without paid access there is nothing to show.
    const items = list.ok ? ((await list.json()) as { items: { titleId: string }[] }).items : [];
    const next = resume.ok ? continueWatchingResponse.parse(await resume.json()).items : [];
    if (current !== version.current) return;
    if (list.ok || list.status === 403) setSaved(items.map((item) => item.titleId));
    if (resume.ok || resume.status === 403) setContinuing(next);
  }, []);

  const refresh = useCallback(() => {
    queue.current = queue.current.then(load).catch(() => {});
  }, [load]);

  // The other device may have changed either list while this one was in the background.
  useEffect(() => {
    if (!live) return;
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [live, refresh]);

  function change(path: string, method: string, titleId: string, failure: string) {
    version.current++;
    setNotice("");
    queue.current = queue.current
      .then(async () => {
        const response = await send(path, method, titleId);
        if (response.status === 403) setNotice("My List needs an active plan.");
        else if (!response.ok) setNotice(failure);
      })
      .catch(() => setNotice(failure))
      // Show what the server holds, whether or not the change worked.
      .then(load)
      .catch(() => {});
  }

  return {
    saved,
    continuing,
    notice,
    refresh,
    toggle(titleId: string) {
      const remove = saved.includes(titleId);
      setSaved((ids) => (remove ? ids.filter((id) => id !== titleId) : [titleId, ...ids]));
      change("watchlist", remove ? "DELETE" : "POST", titleId, "My List could not be updated. Try again.");
    },
    hide(titleId: string) {
      setContinuing((items) => items.filter((item) => item.titleId !== titleId));
      change("continue-watching", "DELETE", titleId, "That title could not be removed. Try again.");
    },
  };
}
