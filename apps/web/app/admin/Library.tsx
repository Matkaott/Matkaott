"use client";

import Image from "next/image";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import styles from "./Library.module.css";

type Title = {
  id: string;
  name: string;
  format: "SERIES" | "MOVIE" | "SHORT_FILM";
  state: string;
  synopsis?: string | null;
  credits?: Record<string, string>;
  rights?: Array<{ territory: string; startsAt: string; endsAt: string | null }>;
  rating?: string | null;
  genres?: string[];
  languages?: string[];
  seasons?: Array<{
    id: string;
    number: number;
    name?: string | null;
    episodes?: Array<{ id: string; number: number; name?: string | null }>;
  }>;
  artworks?: Array<{
    id: string;
    altText: string;
    crops: Array<{ kind: string; url: string }>;
  }>;
  _count?: {
    seasons: number;
    assets: number;
    trailers: number;
    artworks: number;
  };
};

const formatLabel = (format: Title["format"]) =>
  ({ SERIES: "Series", MOVIE: "Movie", SHORT_FILM: "Short film" })[format];

export default function Library({ editable }: { editable: boolean }) {
  const [titles, setTitles] = useState<Title[]>([]);
  const [selected, setSelected] = useState<Title | null>(null);
  const [name, setName] = useState("");
  const [format, setFormat] = useState<Title["format"]>("MOVIE");
  const [synopsis, setSynopsis] = useState("");
  const [message, setMessage] = useState("");
  const [genres, setGenres] = useState("");
  const [languages, setLanguages] = useState("");
  const [seasonName, setSeasonName] = useState("");
  const [episodeName, setEpisodeName] = useState("");
  const [trailerVideo, setTrailerVideo] = useState("");

  const [query, search] = useState("");
  const load = useCallback(async (q = "") => {
    const result = await fetch(`/api/v1/admin/library?limit=100&q=${encodeURIComponent(q)}`, {
      cache: "no-store",
    });
    if (!result.ok) return setMessage("Could not load the library.");
    const body = (await result.json()) as { items: Title[] };
    setTitles(body.items);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function selectTitle(title: Title) {
    const result = await fetch(`/api/v1/admin/library/${title.id}`, {
      cache: "no-store",
    });
    const detail = result.ok ? ((await result.json()) as Title) : title;
    setSelected(detail);
    setName(detail.name);
    setFormat(detail.format);
    setSynopsis(detail.synopsis || "");
    setGenres(detail.genres?.join(", ") || "");
    setLanguages(detail.languages?.join(", ") || "");
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    const result = await fetch("/api/v1/admin/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, format, synopsis: synopsis || null }),
    });
    if (!result.ok) return setMessage("Save failed. Check the title details.");
    const title = (await result.json()) as Title;
    setTitles((current) => [title, ...current]);
    await selectTitle(title);
    setMessage("Draft saved.");
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = new FormData(event.currentTarget);
    const result = await fetch(`/api/v1/admin/library/${selected.id}/artwork`, {
      method: "POST",
      body: form,
    });
    setMessage(result.ok ? "Artwork uploaded and four crop previews generated." : "Artwork upload failed.");
    if (result.ok) {
      await selectTitle(selected);
      await load(query);
    }
  }

  async function saveMetadata(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = new FormData(event.currentTarget);
    const start = String(form.get("start") || "");
    const end = String(form.get("end") || "");
    if (end && (!start || start >= end)) return setMessage("Set a valid rights window.");
    const result = await fetch(`/api/v1/admin/library/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        format,
        synopsis: synopsis || null,
        rating: form.get("rating") || null,
        credits: { ...selected.credits, cast: form.get("cast") },
        ...(start
          ? {
              rights: [
                ...(selected.rights ?? []).filter((r) => r.territory !== "IN"),
                {
                  territory: "IN",
                  startsAt: new Date(start).toISOString(),
                  endsAt: end ? new Date(end).toISOString() : null,
                },
              ],
            }
          : {}),
        genres: genres
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        languages: languages
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      }),
    });
    setMessage(result.ok ? "Metadata updated." : "Metadata update failed.");
    if (result.ok) {
      setSelected((await result.json()) as Title);
      await load();
    }
  }

  async function addSeason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const number = (selected.seasons?.length ?? 0) + 1;
    const result = await fetch(`/api/v1/admin/library/${selected.id}/seasons`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number, name: seasonName || null }),
    });
    setMessage(result.ok ? "Season added." : "Season could not be added.");
    setSeasonName("");
    if (result.ok) await selectTitle(selected);
  }

  async function addEpisode(event: FormEvent<HTMLFormElement>, seasonId: string, count: number) {
    event.preventDefault();
    if (!selected) return;
    const result = await fetch(`/api/v1/admin/library/seasons/${seasonId}/episodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number: count + 1, name: episodeName || null }),
    });
    setMessage(result.ok ? "Episode added." : "Episode could not be added.");
    setEpisodeName("");
    if (result.ok) await selectTitle(selected);
  }

  async function addTrailer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const result = await fetch(`/api/v1/admin/library/${selected.id}/trailers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        providerLibraryId: "development",
        providerVideoId: trailerVideo,
      }),
    });
    setMessage(
      result.ok ? "Trailer draft added; approve only after processing." : "Trailer could not be added.",
    );
    setTrailerVideo("");
  }

  return (
    <main className={styles.library} aria-labelledby="library-title">
      <header className={styles.header}>
        <div>
          <p className={styles.kicker}>MATKA / ADMIN</p>
          <h1 id="library-title">Content library</h1>
        </div>
        <span className={styles.status} aria-live="polite">
          {message}
        </span>
      </header>
      <div className={styles.layout}>
        <section className={styles.panel} aria-labelledby="titles-heading">
          <div className={styles.panelHeader}>
            <h2 id="titles-heading">Titles</h2>
            <span>{titles.length}</span>
          </div>
          <form
            className={styles.inlineForm}
            onSubmit={(e) => {
              e.preventDefault();
              void load(query);
            }}
          >
            <input
              type="search"
              placeholder="Search titles"
              aria-label="Search titles"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <button type="submit">Search</button>
          </form>
          <div className={styles.list}>
            {titles.map((title) => (
              <button
                type="button"
                className={`${styles.row} ${selected?.id === title.id ? styles.active : ""}`}
                key={title.id}
                onClick={() => void selectTitle(title)}
              >
                <span>
                  <strong>{title.name}</strong>
                  <small>
                    {formatLabel(title.format)} · {title.state}
                  </small>
                </span>
                <span className={styles.count}>{title._count?.artworks ?? 0} art</span>
              </button>
            ))}
            {!titles.length && <p className={styles.empty}>No titles yet. Start a draft on the right.</p>}
          </div>
        </section>
        {!editable ? (
          <section className={styles.panel}>
            <h2>{selected?.name ?? "Select a title"}</h2>
            <p>{selected?.synopsis}</p>
            <p>{selected?.genres?.join(", ")}</p>
            <p>{selected?.rating}</p>
          </section>
        ) : (
          <section className={styles.panel} aria-labelledby="draft-heading">
            <div className={styles.panelHeader}>
              <h2 id="draft-heading">{selected ? selected.name : "New title draft"}</h2>
              {selected && (
                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setName("");
                    setSynopsis("");
                  }}
                >
                  New draft
                </button>
              )}
            </div>
            {!selected && (
              <form className={styles.form} onSubmit={create}>
                <label>
                  Title name
                  <input
                    required
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={300}
                  />
                </label>
                <label>
                  Format
                  <select
                    value={format}
                    onChange={(event) => setFormat(event.target.value as Title["format"])}
                  >
                    <option value="SERIES">Series</option>
                    <option value="MOVIE">Movie</option>
                    <option value="SHORT_FILM">Short film</option>
                  </select>
                </label>
                <label>
                  Synopsis
                  <textarea
                    value={synopsis}
                    onChange={(event) => setSynopsis(event.target.value)}
                    maxLength={10000}
                    rows={5}
                  />
                </label>
                <button className={styles.primary} type="submit">
                  Save draft
                </button>
              </form>
            )}
            {selected && (
              <div className={styles.detail}>
                <h2>Edit metadata</h2>
                <form className={styles.form} onSubmit={saveMetadata} key={selected.id}>
                  <label>
                    Cast
                    <input name="cast" defaultValue={selected.credits?.cast ?? ""} />
                  </label>
                  <label>
                    Rating
                    <input name="rating" maxLength={40} defaultValue={selected.rating ?? ""} />
                  </label>
                  <p>
                    India rights ·{" "}
                    {selected.rights
                      ?.filter((r) => r.territory === "IN")
                      .map((r) =>
                        [
                          new Date(r.startsAt).toLocaleString(),
                          r.endsAt ? new Date(r.endsAt).toLocaleString() : "open",
                        ].join(" – "),
                      )
                      .join(", ") || "Unset"}
                  </p>
                  <label>
                    Replace India windows from (local time)
                    <input name="start" type="datetime-local" />
                  </label>
                  <label>
                    Until
                    <input name="end" type="datetime-local" />
                  </label>
                  <label>
                    Title name
                    <input required value={name} onChange={(event) => setName(event.target.value)} />
                  </label>
                  <label>
                    Synopsis
                    <textarea
                      value={synopsis}
                      onChange={(event) => setSynopsis(event.target.value)}
                      rows={3}
                    />
                  </label>
                  <label>
                    Genres (comma separated)
                    <input
                      value={genres}
                      onChange={(event) => setGenres(event.target.value)}
                      placeholder="Drama, Family"
                    />
                  </label>
                  <label>
                    Languages (comma separated)
                    <input
                      value={languages}
                      onChange={(event) => setLanguages(event.target.value)}
                      placeholder="Hindi, English"
                    />
                  </label>
                  <button className={styles.secondary} type="submit">
                    Update metadata
                  </button>
                </form>
                {selected.format === "SERIES" && (
                  <div className={styles.detailBlock}>
                    <h2>Seasons and episodes</h2>
                    {selected.seasons?.map((season) => (
                      <div key={season.id}>
                        <strong>
                          Season {season.number}: {season.name || "Untitled"}
                        </strong>
                        <ul>
                          {season.episodes?.map((episode, index) => (
                            <li key={episode.id}>
                              Episode {episode.number}: {episode.name || "Untitled"}
                              {index > 0 && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const r = await fetch(`/api/v1/admin/library/episodes/${episode.id}`, {
                                      method: "PATCH",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ number: season.episodes?.[index - 1].number }),
                                    });
                                    if (r.ok) await selectTitle(selected);
                                    else setMessage("Reorder failed.");
                                  }}
                                >
                                  Move up
                                </button>
                              )}
                              <form
                                onSubmit={async (e) => {
                                  e.preventDefault();
                                  const form = new FormData(e.currentTarget);
                                  const r = await fetch(
                                    `/api/v1/admin/library/episodes/${episode.id}/assets`,
                                    {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({
                                        providerLibraryId: "development",
                                        providerVideoId: form.get("video"),
                                      }),
                                    },
                                  );
                                  setMessage(r.ok ? "Video linked for processing." : "Could not link video.");
                                }}
                              >
                                <input
                                  required
                                  name="video"
                                  placeholder="Video ID"
                                  aria-label="Episode video ID"
                                />
                                <button type="submit">Link video</button>
                              </form>
                            </li>
                          ))}
                        </ul>
                        <form
                          className={styles.inlineForm}
                          onSubmit={(event) =>
                            void addEpisode(event, season.id, season.episodes?.length ?? 0)
                          }
                        >
                          <input
                            aria-label={`New episode for season ${season.number}`}
                            value={episodeName}
                            onChange={(event) => setEpisodeName(event.target.value)}
                            placeholder="Episode name"
                          />
                          <button type="submit">Add episode</button>
                        </form>
                      </div>
                    ))}
                    <form className={styles.inlineForm} onSubmit={addSeason}>
                      <input
                        aria-label="New season name"
                        value={seasonName}
                        onChange={(event) => setSeasonName(event.target.value)}
                        placeholder="Season name"
                      />
                      <button type="submit">Add season</button>
                    </form>
                  </div>
                )}
                <div className={styles.detailBlock}>
                  <h2>General-audience trailer</h2>
                  <form className={styles.inlineForm} onSubmit={addTrailer}>
                    <input
                      required
                      aria-label="Trailer provider video ID"
                      value={trailerVideo}
                      onChange={(event) => setTrailerVideo(event.target.value)}
                      placeholder="Provider video ID"
                    />
                    <button type="submit">Add trailer draft</button>
                  </form>
                </div>
                <h2>Artwork for {selected.name}</h2>
                <form className={styles.form} onSubmit={upload}>
                  <label>
                    Image description (alt text)
                    <input required name="altText" maxLength={500} />
                  </label>
                  <label>
                    Original artwork
                    <input
                      required
                      name="file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                    />
                  </label>
                  <button className={styles.secondary} type="submit">
                    Upload and preview crops
                  </button>
                </form>
                {selected.artworks?.map((artwork) => (
                  <div className={styles.cropGrid} key={artwork.id}>
                    <span>{artwork.altText}</span>
                    {artwork.crops.map((crop) => (
                      <Image
                        unoptimized
                        key={crop.kind}
                        src={crop.url}
                        alt={artwork.altText}
                        width={120}
                        height={120}
                      />
                    ))}
                  </div>
                ))}
                {process.env.NODE_ENV !== "production" && (
                  <div className={styles.placeholder}>
                    <Image src="/hero.png" alt="" width={80} height={80} />
                    <Image src="/posters.png" alt="" width={80} height={80} />
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
