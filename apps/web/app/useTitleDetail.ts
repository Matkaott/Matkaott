import { type TitleDetail, titleDetail } from "@matka/contracts/v1";
import { useEffect, useState } from "react";

type State = { id: string; detail: TitleDetail | null; status: "ready" | "missing" | "failed" };

// Loads one catalogue title's details for the signed-in viewer. A null id turns it off.
export function useTitleDetail(id: string | null) {
  const [state, setState] = useState<State>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    void attempt;
    const abort = new AbortController();
    fetch(`/api/v1/titles/${id}`, { cache: "no-store", signal: abort.signal })
      .then(async (response) => {
        // The title was withdrawn or its rights ended after the list loaded.
        if (response.status === 404) return setState({ id, detail: null, status: "missing" });
        if (!response.ok) throw new Error("Details failed");
        setState({ id, detail: titleDetail.parse(await response.json()), status: "ready" });
      })
      .catch(() => {
        if (abort.signal.aborted) return;
        // A failed refresh keeps the details already on screen.
        setState((previous) =>
          previous?.id === id && previous.status === "ready" ? previous : { id, detail: null, status: "failed" },
        );
      });
    return () => abort.abort();
  }, [id, attempt]);

  const current = state?.id === id ? state : undefined;
  return {
    detail: current?.detail ?? null,
    status: current?.status ?? "loading",
    // Loads again while the current details stay on screen.
    refresh: () => setAttempt((value) => value + 1),
    retry: () => {
      setState(undefined);
      setAttempt((value) => value + 1);
    },
  };
}
