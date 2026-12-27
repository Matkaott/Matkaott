"use client";

import Image from "next/image";
import Link from "next/link";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import LibraryUpload from "./LibraryUpload";
import Publication from "./Publication";
import { formats, type LibraryAsset, type LibraryTrailer, type Title } from "./title";
import { india, PageHeader, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";
import VideoUpload from "./VideoUpload";

const cropLabels: Record<string, string> = {
  POSTER: "Poster",
  LANDSCAPE: "Landscape",
  HERO_MOBILE: "Mobile hero",
  SQUARE: "Cast / circular",
};

const captionText = (captions?: Record<string, string> | null) =>
  Object.entries(captions ?? {})
    .map(([locale, source]) => `${locale}=${source}`)
    .join("\n");

function parseCaptionText(value: string) {
  const captions: Record<string, string> = {};
  for (const line of value.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1 || separator === trimmed.length - 1) return null;
    const locale = trimmed.slice(0, separator).trim();
    const source = trimmed.slice(separator + 1).trim();
    if (!locale || !source) return null;
    captions[locale] = source;
  }
  return captions;
}

const list = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

// Sends one admin library request as JSON.
const send = (path: string, method: "POST" | "PATCH", body: object) =>
  fetch(`/api/v1/admin/library/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

function CaptionsEditor({ asset, onSaved }: { asset: LibraryAsset; onSaved: () => Promise<void> }) {
  const { notify } = usePanel();
  const [draft, setDraft] = useState(() => captionText(asset.captions));
  const locked = asset.state === "READY";
  useEffect(() => {
    setDraft(captionText(asset.captions));
  }, [asset.captions]);

  async function save() {
    const captions = parseCaptionText(draft);
    if (!captions) return notify("Use one locale=caption source per line.");
    const result = await send(`assets/${asset.id}`, "PATCH", { captions });
    if (result.ok) await onSaved();
    notify(result.ok ? "Captions saved." : "Captions could not be saved for this asset.");
  }

  return (
    <div className="stack">
      <label>
        Captions (locale=source, one per line)
        <textarea
          aria-label={`Captions for ${asset.providerVideoId || "asset"}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="en=https://cdn.example/subtitles/en.vtt"
          rows={2}
          disabled={locked}
        />
      </label>
      <div className="row">
        <button type="button" onClick={() => void save()} disabled={locked}>
          Save captions
        </button>
        {locked && <small>Captions are locked after processing is ready.</small>}
      </div>
    </div>
  );
}

// A one-field form that adds something to the title.
function AddForm({
  label,
  placeholder,
  button,
  required,
  onAdd,
}: {
  label: string;
  placeholder: string;
  button: string;
  required?: boolean;
  onAdd: (value: string) => Promise<boolean>;
}) {
  return (
    <form
      className="row"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const value = String(new FormData(form).get("value") ?? "");
        if (await onAdd(value)) form.reset();
      }}
    >
      <input className="grow" name="value" required={required} aria-label={label} placeholder={placeholder} />
      <button type="submit">{button}</button>
    </form>
  );
}

export default function TitleEditor({ id }: { id: string }) {
  const { staff, can, notify, guard } = usePanel();
  const editable = can("catalogue.write");
  const canPublish = can("publish.write");
  const canUpload = can("media.upload");
  const uploads = staff.uploads && canUpload;
  const simulateUploads = staff.development && !staff.uploads && canUpload;
  const [title, setTitle] = useState<Title>();
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState("details");

  const load = useCallback(async () => {
    const result = await fetch(`/api/v1/admin/library/${id}`, {
      cache: "no-store",
    });
    if (!result.ok) return setError("Could not load this title.");
    setTitle((await result.json()) as Title);
    setError("");
    setDirty(false);
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => setTab(location.hash.slice(1) || "details"), []);
  useEffect(() => {
    guard(dirty);
    return () => guard(false);
  }, [dirty, guard]);

  const back = (
    <Link className="button" href="/admin/library">
      Back to library
    </Link>
  );
  if (!title)
    return (
      <>
        <PageHeader title="Title">{back}</PageHeader>
        {error ? <p role="alert">{error}</p> : <p role="status">Loading title…</p>}
      </>
    );
  const current = title;
  const locked = ["PUBLISHED", "SCHEDULED"].includes(current.state) && !canPublish;
  const readOnly = !editable || locked;

  async function request(path: string, method: "POST" | "PATCH", body: object, done: string, failed: string) {
    const result = await send(path, method, body);
    notify(result.ok ? done : failed);
    if (result.ok) await load();
    return result.ok;
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const start = String(form.get("start") || "");
    const end = String(form.get("end") || "");
    if (end && (!start || start >= end)) return notify("Set a valid rights window.");
    // India has no daylight saving, so the offset of an entered time is fixed.
    const utc = (value: string) => new Date(`${value}+05:30`).toISOString();
    await request(
      current.id,
      "PATCH",
      {
        name: form.get("name"),
        format: current.format,
        synopsis: form.get("synopsis") || null,
        rating: form.get("rating") || null,
        credits: { ...current.credits, cast: form.get("cast") },
        ...(start
          ? {
              rights: [
                ...(current.rights ?? []).filter((r) => r.territory !== "IN"),
                {
                  territory: "IN",
                  startsAt: utc(start),
                  endsAt: end ? utc(end) : null,
                },
              ],
            }
          : {}),
        genres: list(form.get("genres")),
        languages: list(form.get("languages")),
        descriptors: list(form.get("descriptors")),
        indiaAvailable: form.get("indiaAvailable") === "on",
      },
      "Metadata updated.",
      "Metadata update failed.",
    );
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await fetch(`/api/v1/admin/library/${current.id}/artwork`, {
      method: "POST",
      body: new FormData(form),
    });
    notify(result.ok ? "Artwork uploaded and four crop previews generated." : "Artwork upload failed.");
    if (result.ok) {
      form.reset();
      await load();
    }
  }

  const assetEditor = (asset: LibraryAsset) => (
    <div key={asset.id} className="stack">
      <p className="row">
        <code>{asset.providerVideoId || "Unlinked asset"}</code>
        <Status value={asset.state} />
      </p>
      <CaptionsEditor asset={asset} onSaved={load} />
      {simulateUploads && asset.state !== "READY" && <LibraryUpload assetId={asset.id} />}
      {uploads && ["PENDING", "UPLOADING", "FAILED"].includes(asset.state) && (
        <VideoUpload
          assetId={asset.id}
          failedVideo={asset.state === "FAILED" ? (asset.providerVideoId ?? null) : null}
          // Loading the title again would discard what is being typed.
          onCheck={() => (dirty ? notify("Save your changes before checking the video.") : void load())}
        />
      )}
    </div>
  );

  // With a provider the video ID comes from the upload, so nobody types one.
  const addUpload = (label: string, path: string) =>
    uploads && (
      <div className="row">
        <button
          type="button"
          onClick={() => void request(path, "POST", {}, "Ready for a video file.", "Could not add a video.")}
        >
          {label}
        </button>
      </div>
    );

  const assetsPath = (episodeId?: string) => `${episodeId ? `episodes/${episodeId}` : current.id}/assets`;
  const videoLink = (episodeId?: string) => staff.uploads ? addUpload("Add video", assetsPath(episodeId)) : (
    <AddForm
      required
      label={episodeId ? "Episode video ID" : "Title video ID"}
      placeholder="Video ID"
      button="Link video"
      onAdd={(providerVideoId) =>
        request(
          assetsPath(episodeId),
          "POST",
          { providerLibraryId: "development", providerVideoId },
          "Video reference saved. Processing is pending.",
          "Could not link video.",
        )
      }
    />
  );

  const rights =
    current.rights
      ?.filter((r) => r.territory === "IN")
      .map((r) => `${india(r.startsAt)} to ${r.endsAt ? india(r.endsAt) : "open"}`)
      .join(", ") || "Unset";
  const titleAssets =
    current.assets?.filter((a) => !current.trailers?.some((t) => t.asset.id === a.id)) ?? [];

  const trailer = (item: LibraryTrailer) => {
    const ready =
      item.asset.state === "READY" &&
      Boolean(item.asset.providerLibraryId && item.asset.providerVideoId) &&
      (current.state === "READY" || current.state === "PUBLISHED");
    return (
      <div className="block" key={item.id}>
        <div className="row">
          <strong>{item.asset.providerVideoId || "Trailer draft"}</strong>
          <small>
            Asset: {item.asset.state} · {item.approvedForPreview ? "Approved" : "Not approved"}
          </small>
          <button
            type="button"
            className="push"
            disabled={!ready && !item.approvedForPreview}
            onClick={() =>
              void request(
                `trailers/${item.id}`,
                "PATCH",
                { approvedForPreview: !item.approvedForPreview },
                item.approvedForPreview
                  ? "Trailer preview approval removed."
                  : "Trailer approved for general-audience preview.",
                "Trailer approval requires a ready title and processed asset.",
              )
            }
          >
            {item.approvedForPreview ? "Remove approval" : "Approve for preview"}
          </button>
        </div>
        {!ready && !item.approvedForPreview && (
          <small>Requires a processed asset and a READY or PUBLISHED title.</small>
        )}
        {assetEditor(item.asset)}
      </div>
    );
  };

  const details: ReactNode = readOnly ? (
    <div className="panel">
      {editable && locked && (
        <p className="note">
          This title is live or scheduled. Only staff with publishing permission can edit it.
        </p>
      )}
      <p>{current.synopsis || "No synopsis"}</p>
      <p>Cast · {current.credits?.cast || "Unset"}</p>
      <p>Genres · {current.genres?.join(", ") || "Unset"}</p>
      <p>Languages · {current.languages?.join(", ") || "Unset"}</p>
      <p>Rating · {current.rating || "Unset"}</p>
      <p>Descriptors · {current.descriptors?.join(", ") || "Unset"}</p>
      <p>India rights · {rights}</p>
    </div>
  ) : (
    <form
      className="panel"
      onSubmit={saveDetails}
      onChange={() => setDirty(true)}
      key={`${current.id}:${current.revision}`}
    >
      <label>
        Title name
        <input name="name" required maxLength={300} defaultValue={current.name} />
      </label>
      <label>
        Synopsis
        <textarea name="synopsis" rows={4} maxLength={10000} defaultValue={current.synopsis ?? ""} />
      </label>
      <div className="fields">
        <label>
          Cast
          <input name="cast" defaultValue={current.credits?.cast ?? ""} />
        </label>
        <label>
          Rating
          <input name="rating" maxLength={40} defaultValue={current.rating ?? ""} />
        </label>
        <label>
          Genres (comma separated)
          <input name="genres" defaultValue={current.genres?.join(", ")} placeholder="Drama, Family" />
        </label>
        <label>
          Languages (comma separated)
          <input name="languages" defaultValue={current.languages?.join(", ")} placeholder="Hindi, English" />
        </label>
        <label className="wide">
          Descriptors (comma separated)
          <input
            name="descriptors"
            defaultValue={current.descriptors?.join(", ")}
            placeholder="Family, Hopeful"
          />
        </label>
      </div>
      <fieldset className="stack">
        <legend>Availability</legend>
        <label className="check">
          <input type="checkbox" name="indiaAvailable" defaultChecked={current.indiaAvailable ?? false} />
          Available in India
        </label>
        <p>India rights · {rights}</p>
        <div className="fields">
          <label>
            Replace India windows from (IST)
            <input name="start" type="datetime-local" />
          </label>
          <label>
            Until (IST)
            <input name="end" type="datetime-local" />
          </label>
        </div>
      </fieldset>
      <div className="row">
        {dirty && <small>Unsaved changes</small>}
        <button type="submit" className="primary push">
          Update metadata
        </button>
      </div>
    </form>
  );

  const video = (
    <div className="panel">
      {current.format === "SERIES" ? (
        <>
          {current.seasons?.map((season) => (
            <div className="block" key={season.id}>
              <h3>
                Season {season.number}: {season.name || "Untitled"}
              </h3>
              {season.episodes?.map((episode, index) => (
                <fieldset className="stack" key={episode.id}>
                  <legend>
                    Episode {episode.number}: {episode.name || "Untitled"}
                  </legend>
                  {index > 0 && (
                    <div className="row">
                      <button
                        type="button"
                        onClick={() =>
                          void request(
                            `episodes/${episode.id}`,
                            "PATCH",
                            { number: season.episodes?.[index - 1].number },
                            "Episode moved.",
                            "Reorder failed.",
                          )
                        }
                      >
                        Move up
                      </button>
                    </div>
                  )}
                  {videoLink(episode.id)}
                  {episode.assets?.map(assetEditor)}
                </fieldset>
              ))}
              <AddForm
                label={`New episode for season ${season.number}`}
                placeholder="Episode name"
                button="Add episode"
                onAdd={(name) =>
                  request(
                    `seasons/${season.id}/episodes`,
                    "POST",
                    {
                      number: (season.episodes?.length ?? 0) + 1,
                      name: name || null,
                    },
                    "Episode added.",
                    "Episode could not be added.",
                  )
                }
              />
            </div>
          ))}
          <AddForm
            label="New season name"
            placeholder="Season name"
            button="Add season"
            onAdd={(name) =>
              request(
                `${current.id}/seasons`,
                "POST",
                {
                  number: (current.seasons?.length ?? 0) + 1,
                  name: name || null,
                },
                "Season added.",
                "Season could not be added.",
              )
            }
          />
        </>
      ) : (
        <>
          <h2>Video</h2>
          {videoLink()}
        </>
      )}
      {titleAssets.map(assetEditor)}
      <div className="block">
        <h2>General-audience trailer</h2>
        {staff.uploads ? (
          addUpload("Add trailer", `${current.id}/trailers`)
        ) : (
          <AddForm
            required
            label="Trailer provider video ID"
            placeholder="Provider video ID"
            button="Add trailer draft"
            onAdd={(providerVideoId) =>
              request(
                `${current.id}/trailers`,
                "POST",
                { providerLibraryId: "development", providerVideoId },
                "Trailer draft added; approve only after processing.",
                "Trailer could not be added.",
              )
            }
          />
        )}
        {current.trailers?.map(trailer)}
      </div>
    </div>
  );

  const artwork = (
    <div className="panel">
      <h2>Artwork</h2>
      {!readOnly && (
        <form className="stack" onSubmit={upload}>
          <div className="fields">
            <label>
              Image description (alt text)
              <input required name="altText" maxLength={500} />
            </label>
            <label>
              Original artwork
              <input required name="file" type="file" accept="image/jpeg,image/png,image/webp,image/avif" />
            </label>
          </div>
          <div className="row">
            <button type="submit">Upload and preview crops</button>
          </div>
        </form>
      )}
      {!current.artworks?.length && <p className="hint">No artwork yet.</p>}
      {current.artworks?.map((item) => (
        <div className="block" key={item.id}>
          <p className="hint">{item.altText}</p>
          <div className="crops">
            <figure>
              <Image
                unoptimized
                src={item.originalUrl}
                alt={item.altText}
                width={item.width}
                height={item.height}
              />
              <figcaption>Original</figcaption>
            </figure>
            {item.crops.map((crop) => (
              <figure className={crop.kind === "SQUARE" ? "round" : undefined} key={crop.kind}>
                <Image
                  unoptimized
                  src={crop.url}
                  alt={crop.altText || item.altText}
                  width={crop.width}
                  height={crop.height}
                />
                <figcaption>{cropLabels[crop.kind] ?? crop.kind}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const tabs = [
    ["details", "Details", details],
    ...(readOnly
      ? []
      : [["video", current.format === "SERIES" ? "Episodes and video" : "Video and captions", video]]),
    ["artwork", "Artwork", artwork],
  ] as Array<[string, string, ReactNode]>;
  const active = tabs.some(([key]) => key === tab) ? tab : "details";

  return (
    <>
      <PageHeader title={current.name} description={formats[current.format]}>
        <Status value={current.state} />
        {back}
      </PageHeader>
      {error && <p role="alert">{error}</p>}
      <div className="editor">
        <div className="stack">
          <div className="tabs" role="tablist">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={key === active}
                onClick={() => {
                  setTab(key);
                  history.replaceState(null, "", `#${key}`);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {/* Panels stay mounted so unsaved entries and uploads survive a tab change. */}
          {tabs.map(([key, label, content]) => (
            <div key={key} role="tabpanel" aria-label={label} hidden={key !== active}>
              {content}
            </div>
          ))}
        </div>
        <aside className="rail">
          {current.missing && current.history && current.revision && (
            <Publication
              key={current.id}
              title={{
                id: current.id,
                state: current.state,
                revision: current.revision,
                missing: current.missing,
                history: current.history,
                publishAt: current.publishAt ?? null,
              }}
              canEdit={editable}
              canPublish={canPublish}
              dirty={dirty}
              onReload={load}
            />
          )}
        </aside>
      </div>
    </>
  );
}
