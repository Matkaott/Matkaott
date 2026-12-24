import { type TitleCard, type TitleFormat, titlesResponse } from "@matka/contracts/v1";
import { useEffect, useState } from "react";

const pageSize = 20;
type Page = { search: string; offset: number };
type Results = { search: string; items: TitleCard[]; nextOffset: number | null };

// Loads catalogue results for the latest filters. Null filters turn the search off.
export function useTitleSearch(filters: { query: string; format: TitleFormat | "All" } | null) {
  const search = filters && JSON.stringify([filters.query.trim(), filters.format]);
  const [results, setResults] = useState<Results>();
  const [request, setRequest] = useState<Page>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (search === null) return;
    const timer = window.setTimeout(() => setRequest({ search, offset: 0 }), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!request) return;
    const { search, offset } = request;
    const [q, format] = JSON.parse(search) as [string, string];
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
    if (q) params.set("q", q);
    if (format !== "All") params.set("format", format);
    const abort = new AbortController();
    setFailed(false);
    fetch(`/api/v1/titles?${params}`, { cache: "no-store", signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Search failed");
        const { items, page } = titlesResponse.parse(await response.json());
        setResults((current) => {
          const earlier = offset && current?.search === search ? current.items : [];
          const known = new Set(earlier.map((title) => title.id));
          return {
            search,
            items: [...earlier, ...items.filter((title) => !known.has(title.id))],
            nextOffset: page.nextOffset,
          };
        });
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [request]);

  const current = results?.search === search ? results : undefined;
  const nextOffset = current?.nextOffset ?? null;
  return {
    items: current?.items ?? [],
    loading: !current && !failed,
    failed,
    retry: () => request && setRequest({ ...request }),
    more:
      search !== null && nextOffset !== null ? () => setRequest({ search, offset: nextOffset }) : undefined,
  };
}
