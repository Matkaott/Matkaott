"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  searchLimit,
  type ArtworkKind,
  type ContinueWatchingItem,
  type HomeSection,
  type Section,
  type TitleDetail,
} from "@matka/contracts/v1";
import {
  catalogue,
  findTitles,
  formats,
  resolveSection,
  sampleHome,
  type Format,
  type Title,
} from "./sample-catalogue";
import s from "./Discovery.module.css";
import DemoPlayer, { type Episode, type Series } from "./DemoPlayer";
import Trailer from "./Trailer";
import { useKeepFocus } from "./focus";
import { useTitleDetail } from "./useTitleDetail";
import { useTitleSearch } from "./useTitleSearch";
import { useViewerLists } from "./useViewerLists";

// Viewers and staff are separate identities, so each reads crops through its own route.
// The staff preview narrows a box, not the window, so it says when it shows a phone.
const Artworks = createContext({ route: "/api/v1/artwork", phone: false });

type Playable = NonNullable<TitleDetail["feature"]>;
type ArtProps = { title: Title; kind?: ArtworkKind; narrow?: ArtworkKind; alt?: string };

// Cards are decorative beside their names, so only larger artwork passes its description.
function Art({ title, kind = "poster", narrow, alt = "" }: ArtProps) {
  const { route, phone } = useContext(Artworks);
  const [failed, setFailed] = useState("");
  if (typeof title.id === "number") {
    const i = title.id - 1;
    return (
      <span
        className={s.art}
        aria-hidden
        style={{ backgroundPosition: `${(i % 6) * 20}% ${i < 6 ? 0 : 100}%` }}
      />
    );
  }
  const source = title.artwork && `${route}/${title.artwork.id}/${phone ? (narrow ?? kind) : kind}`;
  if (!source || failed === source) return <span aria-hidden className={s.art} style={{ background: "#302e39" }} />;
  return (
    <picture>
      {narrow && !phone && <source media="(max-width: 700px)" srcSet={`${route}/${title.artwork?.id}/${narrow}`} />}
      <img className={s.art} src={source} alt={alt} loading="lazy" onError={() => setFailed(source)} />
    </picture>
  );
}
function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)).toUpperCase();
}
type Actions = {
  open: (title: Title) => void;
  search: (query: string) => void;
  toggle: (id: Title["id"]) => void;
  saved: Title["id"][];
  // Announced titles cannot be watched yet, so they cannot be saved.
  canSave: (title: Title) => boolean;
  resume: ContinueWatchingItem[];
  hide: (id: string) => void;
  refresh: () => void;
};
function Save({ title, actions }: { title: Title; actions: Actions }) {
  const active = actions.saved.includes(title.id);
  if (!actions.canSave(title)) return null;
  return (
    <button type="button" aria-pressed={active} onClick={() => actions.toggle(title.id)}>
      {active ? "✓ In My List" : "+ My List"}
    </button>
  );
}
function Card({ title, open, rank, kind }: { title: Title; open: Actions["open"]; rank?: number; kind?: ArtworkKind }) {
  return (
    <button
      type="button"
      className={s.card}
      onClick={() => open(title)}
      // Tabbing can leave a card half outside its rail. A pointer must not move it mid-click.
      // Returning to the window repeats focus without a previous element, and must not scroll.
      onFocus={({ currentTarget: card, relatedTarget }) => {
        if (relatedTarget && card.matches(":focus-visible"))
          card.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
    >
      <span className={s.cover}>
        <Art title={title} kind={kind} />
        {rank && (
          <b>
            <span className={s.spoken}>Rank </span>
            {rank}
          </b>
        )}
      </span>
      <strong>{title.name}</strong>
      <small>
        {[title.format, title.genre].filter(Boolean).join(" · ")}
      </small>
    </button>
  );
}
function Progress({ percent, label }: { percent: number | null; label: string }) {
  if (!percent) return null;
  return <progress className={s.progress} max={100} value={percent} aria-label={`${percent}% of ${label} watched`} />;
}
// A card with where the viewer stopped, and a way to drop it from the row.
function Resume({ title, item, kind, actions }: { title: Title; item: ContinueWatchingItem; kind: ArtworkKind; actions: Actions }) {
  const { episode } = item;
  return (
    <div className={s.resume}>
      <Card title={title} open={actions.open} kind={kind} />
      <Progress percent={item.percent} label={title.name} />
      {episode && (
        <small>
          S{episode.season} E{episode.number}
          {episode.name ? ` · ${episode.name}` : ""}
        </small>
      )}
      <button
        type="button"
        aria-label={`Remove ${title.name} from Continue watching`}
        onClick={({ currentTarget }) => {
          // This card is about to go, so focus moves to its neighbour, or back to the menu.
          const card = currentTarget.parentElement;
          const neighbour = (card?.nextElementSibling ?? card?.previousElementSibling)?.querySelector("button");
          (neighbour ?? document.querySelector<HTMLElement>('nav [aria-current="page"]'))?.focus();
          actions.hide(item.titleId);
        }}
      >
        Remove
      </button>
    </div>
  );
}
function Shelf({ section, titles, actions }: { section: Section; titles: Title[]; actions: Actions }) {
  const [slide, setSlide] = useState(0);
  const { layout, name } = section;
  const current = titles[slide % titles.length];
  if (!current) return null;
  if (layout === "Hero carousel" || layout === "Featured" || layout === "Banner")
    return (
      <section aria-label={name} className={s.feature} data-layout={layout} style={typeof current.id === "string" ? { backgroundImage: "none" } : undefined}>
        {current.id !== 1 && (
          <Art
            key={current.id}
            title={current}
            kind="landscape"
            narrow="hero_mobile"
            alt={current.artwork?.alt}
          />
        )}
        <div className={s.copy} aria-live="polite">
          <small>
            {name} · {current.format}
          </small>
          {/* Keyed so each slide's words ease in, while the live region itself stays mounted. */}
          <h2 key={`name-${current.id}`}>{current.name}</h2>
          <p key={`story-${current.id}`}>{current.story}</p>
          <div className={s.actions}>
            <button type="button" className={s.primary} onClick={() => actions.open(current)}>
              View details
            </button>
            <Save title={current} actions={actions} />
          </div>
        </div>
        {layout === "Hero carousel" && titles.length > 1 && (
          <div className={s.slides}>
            {titles.map((t, i) => (
              <button
                type="button"
                key={t.id}
                aria-label={`Show ${t.name}`}
                aria-pressed={current === t}
                onClick={() => setSlide(i)}
              >
                <span />
              </button>
            ))}
          </div>
        )}
      </section>
    );
  // Search finds only watchable titles, so upcoming rows show cards instead of search chips.
  const labels =
    section.source !== "Coming soon" && (layout === "Cast" || layout === "Categories")
      ? [...new Set(titles.flatMap((t) => (layout === "Cast" ? t.cast : [t.genre])))]
          .filter(Boolean)
          .slice(0, section.limit)
      : null;
  // Titles without cast or genre leave these layouts with nothing to show.
  if (labels && !labels.length) return null;
  return (
    <section className={s.shelf} data-layout={layout} aria-label={name}>
      <h2>{name}</h2>
      <div className={s.rail}>
        {labels
          ? labels.map((label) => (
              <button type="button" className={s.chip} key={label} onClick={() => actions.search(label)}>
                {/* A title's poster is not the actor's portrait, so cast circles show initials. */}
                {layout === "Cast" && (
                  <span className={s.monogram} aria-hidden>
                    {initials(label)}
                  </span>
                )}
                {label}
              </button>
            ))
          : titles.slice(0, layout === "Top 10" ? 10 : titles.length).map((title, i) => {
              const kind = layout === "Landscape" ? "landscape" : "poster";
              const item =
                section.source === "Continue watching" && actions.resume.find((entry) => entry.titleId === title.id);
              return item ? (
                <Resume key={title.id} title={title} item={item} kind={kind} actions={actions} />
              ) : (
                <Card
                  key={title.id}
                  title={title}
                  open={actions.open}
                  rank={layout === "Top 10" ? i + 1 : undefined}
                  kind={kind}
                />
              );
            })}
      </div>
    </section>
  );
}
type DetailsProps = { title: Title; actions: Actions; notice: string; close: () => void; live: boolean };
function Details({ title, actions, notice, close, live }: DetailsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [season, setSeason] = useState(1);
  // The player closes only after its last save, so another may open before then.
  const [watching, setWatching] = useState<{ id: number; series: Series; first: Episode } | null>(null);
  const plays = useRef(0);
  const sample = typeof title.id === "number";
  // Staff previews show the card they already have. Signed-in viewers load the full record.
  const { detail, status, retry, refresh } = useTitleDetail(live && typeof title.id === "string" ? title.id : null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useKeepFocus(dialog);
  const seasons = detail?.seasons ?? [];
  const shownSeason = seasons.find((item) => item.number === season) ?? seasons[0];
  const minutes = detail?.feature?.minutes;
  const facts = detail && [detail.rating, ...detail.languages, minutes && `${minutes} min`].filter(Boolean).join(" · ");
  const watch = (name: string, number: number, media: Playable, episodes: Episode[]) => {
    if (!detail) return;
    setWatching({
      id: ++plays.current,
      series: { name: detail.name, rating: detail.rating, descriptors: detail.descriptors, episodes },
      first: { assetId: media.assetId, number, name, seconds: media.seconds },
    });
  };
  const verb = (media: Playable) => (media.seconds > 0 ? "Resume" : "Play");
  return (
    <dialog
      className={s.detail}
      ref={dialog}
      tabIndex={-1}
      aria-labelledby="sample-title"
      // The player inside is a dialog too, and its close event reaches here.
      onClose={(event) => event.target === event.currentTarget && close()}
    >
      <button type="button" className={s.close} aria-label="Close details" onClick={() => dialog.current?.close()}>
        ×
      </button>
      <div className={s.summary}>
        <Art title={title} alt={title.artwork?.alt} />
        <div>
          <small>
            {title.genre} · {title.format}
          </small>
          <h2 id="sample-title">{title.name}</h2>
          {sample ? (
            <p>18+ · Hindi · {title.minutes} min{title.format === "Series" ? " per episode" : ""}</p>
          ) : detail ? (
            <p>{facts}</p>
          ) : !live ? (
            <p>U</p>
          ) : null}
          <p>{detail?.story ?? title.story}</p>
          {detail?.feature && <Progress percent={detail.feature.percent} label={detail.name} />}
          {sample && <p>Content advice · Mature themes</p>}
          {detail && (detail.advice || detail.descriptors.length > 0) && (
            <p>Content advice · {[detail.advice, ...detail.descriptors].filter(Boolean).join(" · ")}</p>
          )}
        </div>
      </div>
      {live && !sample && status !== "ready" && (
        <p role="status">
          {status === "loading"
            ? "Loading details…"
            : status === "missing"
              ? "This title is no longer available."
              : "Details are unavailable. Please try again."}
          {status === "failed" && (
            <button type="button" onClick={retry}>
              Try again
            </button>
          )}
        </p>
      )}
      <div className={s.actions}>
        {detail?.canPlay && detail.feature && (
          <button
            type="button"
            className={s.primary}
            onClick={() => {
              const feature = detail.feature;
              if (feature) watch(detail.name, 1, feature, [{ assetId: feature.assetId, number: 1, name: detail.name, seconds: feature.seconds }]);
            }}
          >
            ▶ {verb(detail.feature)}
          </button>
        )}
        {status !== "missing" && <Save title={title} actions={actions} />}
      </div>
      {/* Starting the programme removes the trailer, so the two never play together. */}
      {detail?.trailer && !watching && <Trailer key={detail.id} titleId={detail.id} />}
      <div role="status">{notice && <p>{notice}</p>}</div>
      {(detail?.cast ?? title.cast).length > 0 && (
        <div className={s.actions}>
          <span className={s.label}>Cast</span>
          {(detail?.cast ?? title.cast).map((actor) => (
            <button
              type="button"
              key={actor}
              onClick={() => {
                dialog.current?.close();
                actions.search(actor);
              }}
            >
              {actor}
            </button>
          ))}
        </div>
      )}
      {detail && !detail.canPlay && <p>Playback needs an active plan.</p>}
      {shownSeason && (
        <>
          {seasons.length > 1 ? (
            <label>
              Season{" "}
              <select value={shownSeason.number} onChange={(e) => setSeason(Number(e.target.value))}>
                {seasons.map((item) => (
                  <option key={item.number} value={item.number}>
                    {item.number}
                    {item.name ? ` · ${item.name}` : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <h3>Season {shownSeason.number}{shownSeason.name ? ` · ${shownSeason.name}` : ""}</h3>
          )}
          <ol className={s.episodes}>
            {shownSeason.episodes.map((item) => {
              const name = item.name ?? `Episode ${item.number}`;
              const playable = shownSeason.episodes.flatMap((other) =>
                other.media
                  ? [{ assetId: other.media.assetId, number: other.number, name: other.name ?? `Episode ${other.number}`, seconds: other.media.seconds }]
                  : [],
              );
              return (
                <li key={item.number}>
                  <div>
                    <strong>
                      {item.number}. {name}
                    </strong>
                    <small>{item.media?.minutes ? `${item.media.minutes} min` : item.media ? "" : "Not available yet"}</small>
                    {item.synopsis && <p>{item.synopsis}</p>}
                    {item.media && <Progress percent={item.media.percent} label={`episode ${item.number}`} />}
                  </div>
                  {detail?.canPlay && item.media && (
                    <button
                      type="button"
                      aria-label={`${verb(item.media)} episode ${item.number}, ${name}`}
                      onClick={() => item.media && watch(name, item.number, item.media, playable)}
                    >
                      ▶ {verb(item.media)}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {sample && title.format === "Series" && (
        <>
          <label>
            Season{" "}
            <select value={season} onChange={(e) => setSeason(Number(e.target.value))}>
              <option value="1">1</option>
              <option value="2">2</option>
            </select>
          </label>
          <ol>
            {(season === 1
              ? ["The arrival", "Two strangers", "The call"]
              : ["Another night", "A promise", "Daybreak"]
            ).map((name) => (
              <li key={name}>
                <details>
                  <summary>
                    {name} · {title.minutes} min
                  </summary>
                  <p>
                    Season {season} · {title.name} · Hindi · 18+
                  </p>
                </details>
              </li>
            ))}
          </ol>
        </>
      )}
      {(sample || !live) && <p>Development preview · Playback and trailers are unavailable.</p>}
      {watching && (
        <DemoPlayer
          key={watching.id}
          title={watching.series}
          first={watching.first}
          onClose={() => setWatching((current) => (current === watching ? null : current))}
          onStopped={() => {
            refresh();
            actions.refresh();
          }}
        />
      )}
    </dialog>
  );
}
type Props = {
  sections?: HomeSection[];
  titles?: Title[];
  upcoming?: Title[];
  time?: number;
  returning?: boolean;
  account?: ReactNode;
  brand?: ReactNode;
  phone?: boolean;
};
export default function Discovery({
  sections = sampleHome,
  titles = catalogue,
  upcoming = [],
  time = Date.now(),
  returning = false,
  account,
  brand,
  phone = false,
}: Props) {
  const [page, setPage] = useState("Home");
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState<Format>("All");
  const [title, open] = useState<Title | null>(null);
  // Samples are saved on this screen only. Catalogue titles are saved to the account.
  const [savedSamples, setSaved] = useState<number[]>(returning ? [3, 8] : []);
  const root = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  // Signed-in viewers search the catalogue. The staff preview filters its own titles.
  const live = Boolean(account);
  const lists = useViewerLists(live);
  const saved: Title["id"][] = [...lists.saved, ...savedSamples];
  const found = useTitleSearch(live && page === "Search" ? { query, format } : null);
  function go(next: string) {
    setPage(next);
    root.current?.scrollIntoView({ block: "start" });
    if (next === "Search") requestAnimationFrame(() => searchInput.current?.focus());
  }
  function search(text: string) {
    setQuery(text);
    setFormat("All");
    go("Search");
  }
  const actions: Actions = {
    open,
    search,
    saved,
    toggle: (id) => {
      if (typeof id === "string") {
        if (live) lists.toggle(id);
      } else setSaved((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [id, ...ids]));
    },
    canSave: (title) => typeof title.id === "number" || (live && !upcoming.some((other) => other.id === title.id)),
    resume: lists.continuing,
    hide: lists.hide,
    refresh: lists.refresh,
  };
  const listed = [...titles, ...upcoming];
  const known: Title[] = [...listed, ...found.items.filter((item) => !listed.some((other) => other.id === item.id))];
  const samples = titles.filter((t) => typeof t.id === "number");
  const items =
    page !== "Search"
      ? known.filter((t) => saved.includes(t.id))
      : live
        ? found.items
        : findTitles(query, format, titles);
  const sampleItems = live && page === "Search" ? findTitles(query, format, samples) : [];
  const count = `${items.length}${found.more ? "+" : ""} ${items.length === 1 && !found.more ? "title" : "titles"}`;
  const rows = sections
    .map((section) => ({
      section,
      titles: resolveSection(
        section, time, saved, returning, titles, upcoming,
        live ? lists.continuing.map((item) => item.titleId) : undefined,
      ),
    }))
    .filter((row) => row.titles.length);
  return (
    <Artworks value={{ route: account ? "/api/v1/artwork" : "/api/v1/admin/library/artwork", phone }}>
    <div ref={root} className={s.discovery} data-preview={!account}>
      <header className={s.header}>
        {brand ?? <strong>MATKA</strong>}
        <nav aria-label="Discovery">
          {["Home", "Search", "My List", ...(account ? ["Account"] : [])].map((tab) => (
            <button
              type="button"
              key={tab}
              aria-current={page === tab ? "page" : undefined}
              onClick={() => go(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>
        <small>Preview</small>
      </header>
      <div role="status">{lists.notice && !title && <p className={s.shelf}>{lists.notice}</p>}</div>
      {page === "Account" ? (
        account
      ) : page === "Home" ? (
        <>
          {account && <DemoPlayer onStopped={lists.refresh} />}
          {rows.map(({ section, titles }, i) => (
            <Shelf
              // biome-ignore lint/suspicious/noArrayIndexKey: Draft rows can be identical and have no independent ID.
              key={`${section.name}-${section.layout}-${titles.map((t) => t.id).join("-")}-${i}`}
              section={section}
              titles={titles}
              actions={actions}
            />
          ))}
          {!rows.length && <p className={s.shelf}>No visible sections for this viewer and time.</p>}
        </>
      ) : (
        <div key={page} className={`${s.shelf} ${s.enter}`}>
          <h2>{page}</h2>
          {page === "Search" && (
            <>
              <input
                ref={searchInput}
                type="search"
                aria-label="Search titles, genres and cast"
                placeholder="Search titles, genres and cast"
                maxLength={searchLimit}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className={s.actions}>
                {formats.map((f) => (
                  <button type="button" key={f} aria-pressed={format === f} onClick={() => setFormat(f)}>
                    {f}
                  </button>
                ))}
                <button type="button" onClick={() => search("")}>
                  Clear filters
                </button>
              </div>
            </>
          )}
          <p role="status">
            {page === "Search" && live && found.failed
              ? "Search is unavailable. Please try again."
              : page === "Search" && live && found.loading
                ? "Searching…"
                : page === "My List" && live && lists.status !== "ready"
                  ? lists.status === "failed"
                    ? "Your list is unavailable. Please try again."
                    : "Loading your list…"
                : items.length
                  ? count
                  : page === "Search"
                    ? "No matches. Try a different title, cast member or genre."
                    : "Your list is empty. Add a title from its details."}
          </p>
          {page === "My List" && live && lists.status === "failed" && (
            <div className={s.actions}>
              <button type="button" onClick={lists.refresh}>
                Try again
              </button>
            </div>
          )}
          <div className={s.grid}>
            {items.map((t) => (
              <Card key={t.id} title={t} open={open} />
            ))}
          </div>
          {page === "Search" && live && (found.failed || found.more) && (
            <div className={s.actions}>
              <button type="button" onClick={found.failed ? found.retry : found.more}>
                {found.failed ? "Try again" : "Show more"}
              </button>
            </div>
          )}
          {sampleItems.length > 0 && (
            <section aria-label="Sample titles">
              <h2>Sample titles</h2>
              <p>Development examples, not part of the catalogue.</p>
              <div className={s.grid}>
                {sampleItems.map((t) => (
                  <Card key={t.id} title={t} open={open} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {title && known.some(item => item.id === title.id) && (
        <Details title={title} actions={actions} notice={lists.notice} close={() => open(null)} live={live} />
      )}
    </div>
    </Artworks>
  );
}
