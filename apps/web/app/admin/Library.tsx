"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formats, type Title } from "./title";
import { Icon, india, PageHeader, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

const states = ["DRAFT", "REVIEW", "READY", "SCHEDULED", "PUBLISHED", "WITHDRAWN"];
const size = 25;

type Filters = { q: string; format: string; state: string; offset: number };

export default function Library() {
  const { can } = usePanel();
  const [filters, setFilters] = useState<Filters>();
  const [query, setQuery] = useState("");
  const [titles, setTitles] = useState<Title[]>();
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState("");

  // Filters live in the address, so refresh, Back and shared links keep them.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const q = params.get("q") ?? "";
    setQuery(q);
    setFilters({
      q,
      format: params.get("format") ?? "",
      state: params.get("state") ?? "",
      offset: Number(params.get("offset")) || 0,
    });
  }, []);

  const load = useCallback(async (current: Filters) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(current)) if (value) params.set(key, String(value));
    history.replaceState(null, "", params.size ? `?${params}` : location.pathname);
    params.set("limit", String(size));
    const response = await fetch(`/api/v1/admin/library?${params}`, {
      cache: "no-store",
    });
    if (!response.ok) return setError("Could not load the library.");
    const body = (await response.json()) as {
      items: Title[];
      page: { nextOffset: number | null };
    };
    setError("");
    setTitles(body.items);
    setNext(body.page.nextOffset);
  }, []);
  useEffect(() => {
    if (filters) void load(filters);
  }, [filters, load]);

  const change = (patch: Partial<Filters>) =>
    setFilters((current) => current && { ...current, offset: 0, ...patch });

  return (
    <>
      <PageHeader title="Content library" description="Films, series and short films.">
        {can("catalogue.write") && (
          <Link className="button primary" href="/admin/library/new">
            <Icon name="plus" />
            New title
          </Link>
        )}
      </PageHeader>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          change({ q: query });
        }}
      >
        <input
          className="grow"
          type="search"
          placeholder="Search titles"
          aria-label="Search titles"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          style={{ width: "auto" }}
          aria-label="Filter by status"
          value={filters?.state ?? ""}
          onChange={(event) => change({ state: event.target.value })}
        >
          <option value="">All statuses</option>
          {states.map((state) => (
            <option key={state} value={state}>
              {state.charAt(0) + state.slice(1).toLowerCase()}
            </option>
          ))}
        </select>
        <select
          style={{ width: "auto" }}
          aria-label="Filter by format"
          value={filters?.format ?? ""}
          onChange={(event) => change({ format: event.target.value })}
        >
          <option value="">All formats</option>
          {Object.entries(formats).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit">Search</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th className="optional">Format</th>
              <th>Status</th>
              <th className="optional">Last change</th>
            </tr>
          </thead>
          <tbody>
            {titles?.map((title) => (
              <tr key={title.id}>
                <td>
                  <Link className="main-link" href={`/admin/library/${title.id}`}>
                    {title.posterUrl ? (
                      <Image
                        unoptimized
                        className="thumb"
                        src={title.posterUrl}
                        alt=""
                        width={34}
                        height={50}
                      />
                    ) : (
                      <span className="thumb">
                        <Icon name="library" />
                      </span>
                    )}
                    <span>{title.name}</span>
                  </Link>
                </td>
                <td className="optional">{formats[title.format]}</td>
                <td>
                  <Status value={title.state} />
                </td>
                <td className="optional">{india(title.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!titles?.length && !error && (
          <p className="empty" role="status">
            {!titles
              ? "Loading titles…"
              : filters?.q || filters?.state || filters?.format
                ? "No titles match these filters."
                : "No titles yet. Create the first one with New title."}
          </p>
        )}
      </div>
      {filters && (filters.offset > 0 || next !== null) && (
        <div className="row">
          <button
            type="button"
            className="push"
            disabled={!filters.offset}
            onClick={() => change({ offset: Math.max(0, filters.offset - size) })}
          >
            Previous
          </button>
          <button type="button" disabled={next === null} onClick={() => change({ offset: next ?? 0 })}>
            Next
          </button>
        </div>
      )}
    </>
  );
}
