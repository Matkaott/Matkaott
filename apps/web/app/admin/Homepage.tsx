"use client";
import { type EditorHomeResponse as HomeInfo, layouts, type Section, sources } from "@matka/contracts/v1";
import { useCallback, useEffect, useRef, useState } from "react";
import Discovery from "../Discovery";
import { catalogue } from "../sample-catalogue";
import { admin } from "./client";
import { Icon, india, MoveButtons, PageHeader, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

// India uses a fixed UTC+05:30 offset. datetime-local values have no zone.
const utc = (value: string) => (value ? new Date(`${value}+05:30`).toISOString() : null);
const indiaInput = (value?: string | null) =>
  value ? new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16) : "";

const ids = (filter: string) =>
  filter
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

// Picks and orders the titles of a manual row. The saved value stays a comma-separated list of IDs.
function TitlePicker({
  value,
  options,
  onChange,
}: {
  value: string;
  options: Array<{ id: string; name: string }>;
  onChange: (value: string) => void;
}) {
  const chosen = ids(value);
  const name = (id: string) => options.find((o) => o.id === id)?.name ?? `Unavailable title (${id})`;
  const set = (next: string[]) => onChange(next.join(","));
  return (
    <div className="stack wide">
      <label>
        Add a title
        <select value="" onChange={(e) => e.target.value && set([...chosen, e.target.value])}>
          <option value="">{options.length ? "Choose a title…" : "No watchable titles yet"}</option>
          {options
            .filter((o) => !chosen.includes(o.id))
            .map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
        </select>
      </label>
      <ol className="list" aria-label="Titles in this row">
        {chosen.map((id, index) => (
          <li key={id} tabIndex={-1}>
            <span>
              {index + 1}. {name(id)}
            </span>
            <button
              type="button"
              className="quiet icon"
              aria-label={`Move ${name(id)} earlier`}
              disabled={!index}
              onClick={({ currentTarget }) => {
                // This button turns off at the top, so the title itself keeps the place.
                if (index === 1) currentTarget.closest("li")?.focus();
                const next = chosen.slice();
                next.splice(index - 1, 0, ...next.splice(index, 1));
                set(next);
              }}
            >
              <Icon name="up" />
            </button>
            <button
              type="button"
              className="quiet icon"
              aria-label={`Remove ${name(id)}`}
              onClick={({ currentTarget }) => {
                const item = currentTarget.closest("li");
                const neighbour = item?.nextElementSibling ?? item?.previousElementSibling;
                (neighbour as HTMLElement | null)?.focus();
                set(chosen.filter((other) => other !== id));
              }}
            >
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function Homepage() {
  const { staff, can, ask, guard } = usePanel();
  const development = staff.development;
  const canPublish = can("homepage.publish");
  const [preview, show] = useState(false);
  const [when, at] = useState("");
  const [mobile, resize] = useState(false);
  const [returning, change] = useState(false);
  const [draft, set] = useState<HomeInfo>();
  const [note, setNote] = useState("");
  const [previewTitles, setPreviewTitles] = useState<HomeInfo["titles"]>([]);
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Rows have no saved ID, so the editor keeps its own to follow them while they move.
  const [keys, setKeys] = useState<number[]>([]);
  const [expanded, expand] = useState<number[]>([0]);
  const [dragged, drag] = useState<number | null>(null);
  const [grabbed, grab] = useState<number | null>(null);
  const nextKey = useRef(0);

  const load = useCallback(async () => {
    try {
      const value = await admin<HomeInfo>("home");
      set(value);
      setKeys(value.sections.map((_, index) => index));
      nextKey.current = value.sections.length;
      setNote("");
      setDirty(false);
      say("");
      return true;
    } catch (e) {
      say((e as Error).message);
      return false;
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    guard(dirty);
    return () => guard(false);
  }, [dirty, guard]);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    setPreviewTitles([]);
    const time = utc(when);
    admin<HomeInfo>(time ? `home?previewAt=${encodeURIComponent(time)}` : "home")
      .then((value) => {
        if (active) setPreviewTitles(value.titles);
      })
      .catch(() => {
        if (active) say("Could not load catalogue rights for this preview.");
      });
    return () => {
      active = false;
    };
  }, [when, preview]);

  if (!draft)
    return (
      <>
        <PageHeader title="Homepage" />
        <p role="status">{message || "Loading draft…"}</p>
      </>
    );
  const current = draft;
  const { sections, revision, scheduledAt, history, scheduled } = current;
  const unsaved = (action: string) => (dirty ? `Save your edits before ${action}` : undefined);
  const due = !!scheduledAt && Date.parse(scheduledAt) > Date.now();
  const options = [
    ...current.titles.map((t) => ({ id: String(t.id), name: t.name })),
    ...(development ? catalogue.map((t) => ({ id: String(t.id), name: `${t.name} (sample)` })) : []),
  ];

  async function submit(path: string, body: object, success: string) {
    wait(true);
    try {
      await admin(path, body);
      if (await load()) say(success);
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function replace(next: Section[], nextKeys = keys) {
    set({ ...current, sections: next });
    setKeys(nextKeys);
    setDirty(true);
    say("Unsaved changes");
  }
  function move(from: number, to: number) {
    const rows = sections.slice();
    rows.splice(to, 0, ...rows.splice(from, 1));
    const order = keys.slice();
    order.splice(to, 0, ...order.splice(from, 1));
    replace(rows, order);
    say(`Moved to position ${to + 1}`);
  }

  return (
    <>
      <PageHeader
        title="Homepage"
        description="Choose the rows viewers see, then publish the saved revision."
      >
        <button type="button" aria-expanded={preview} onClick={() => show(!preview)}>
          {preview ? "Hide preview" : "Preview draft"}
        </button>
      </PageHeader>
      <div className="row savebar">
        <strong>Draft · revision {revision}</strong>
        <small>Last editor · {current.editor}</small>
        <span role="status" className="push">
          {message}
        </span>
        <button
          type="button"
          onClick={async () => {
            if (
              !dirty ||
              (await ask({
                title: "Discard your edits?",
                body: "The latest saved draft is loaded again.",
                confirm: "Discard and reload",
                danger: true,
              }))
            )
              void load();
          }}
        >
          Reload
        </button>
        <button type="submit" form="homepage" disabled={busy} className="primary">
          Save revision
        </button>
        {canPublish && (
          <>
            <button
              type="button"
              disabled={busy || dirty}
              title={unsaved("publishing")}
              onClick={() => submit("home/publish", { revision }, `Published revision ${revision}.`)}
            >
              Publish saved revision
            </button>
            <button
              type="button"
              disabled={busy || dirty || scheduled || !due}
              title={
                scheduled
                  ? "This revision is already scheduled"
                  : !due
                    ? "Set a future planned release before scheduling"
                    : unsaved("scheduling")
              }
              onClick={() => submit("home/schedule", { revision }, `Scheduled revision ${revision}.`)}
            >
              Schedule saved revision
            </button>
          </>
        )}
      </div>
      {scheduled && !dirty && (
        <p className="note">
          Revision {revision} is scheduled for {scheduledAt ? india(scheduledAt) : "a future release"}.
        </p>
      )}
      <div className={preview ? "home-grid with-preview" : "home-grid"}>
        <form
          id="homepage"
          inert={busy}
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            await submit(
              "home",
              { revision, scheduledAt, sections, note },
              "Draft saved. The live homepage is unchanged.",
            );
          }}
        >
          <div className="panel">
            <div className="fields">
              <label>
                Revision note
                <input
                  maxLength={240}
                  value={note}
                  onChange={(event) => {
                    setNote(event.target.value);
                    setDirty(true);
                  }}
                />
              </label>
              <label>
                Planned release · India time (IST)
                <input
                  type="datetime-local"
                  value={indiaInput(scheduledAt)}
                  onChange={(e) => {
                    set({ ...current, scheduledAt: utc(e.target.value) });
                    setDirty(true);
                  }}
                />
              </label>
            </div>
            <small>
              Saving a newer revision cancels any pending schedule. Save first, then schedule the saved
              revision.
            </small>
          </div>
          {sections.map((s, i) => {
            const key = keys[i] ?? i;
            const open = expanded.includes(key);
            const edit = (patch: Partial<Section>) =>
              replace(sections.map((item, index) => (index === i ? { ...s, ...patch } : item)));
            return (
              // biome-ignore lint/a11y/useSemanticElements: A fieldset would add its own frame and legend.
              <div
                role="group"
                aria-label={`Row ${i + 1}: ${s.name || "Untitled row"}`}
                className={dragged === i ? "section-row dragging" : "section-row"}
                key={key}
                draggable={grabbed === key}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", String(i));
                  drag(i);
                }}
                onDragOver={(e) => dragged !== null && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragged !== null && dragged !== i) move(dragged, i);
                }}
                onDragEnd={() => {
                  drag(null);
                  grab(null);
                }}
              >
                <div className="section-head">
                  <span
                    className="grip"
                    title="Drag to reorder"
                    onPointerDown={() => grab(key)}
                    onPointerUp={() => grab(null)}
                  >
                    <Icon name="grip" />
                  </span>
                  <span className="name">
                    <strong>
                      {i + 1}. {s.name || "Untitled row"}
                    </strong>
                    <small>
                      {s.layout} · {s.source} · up to {s.limit} titles
                    </small>
                  </span>
                  {!s.visible && <Status value="Hidden" />}
                  <MoveButtons
                    up="Move up"
                    down="Move down"
                    first={!i}
                    last={i === sections.length - 1}
                    onMove={(step) => move(i, i + step)}
                  />
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => expand(open ? expanded.filter((k) => k !== key) : [...expanded, key])}
                  >
                    {open ? "Close" : "Edit"}
                  </button>
                </div>
                <div className="section-body" hidden={!open}>
                  <div className="fields">
                    <label>
                      Heading
                      <input
                        required
                        maxLength={80}
                        value={s.name}
                        onChange={(e) => edit({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      Layout
                      <select
                        value={s.layout}
                        onChange={(e) => edit({ layout: e.target.value as Section["layout"] })}
                      >
                        {layouts.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Source
                      <select
                        value={s.source}
                        onChange={(e) =>
                          edit({
                            source: e.target.value as Section["source"],
                            filter: "",
                          })
                        }
                      >
                        {sources.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Item limit
                      <input
                        type="number"
                        min={1}
                        max={100}
                        required
                        value={s.limit || ""}
                        onChange={(e) => edit({ limit: Number(e.target.value) })}
                      />
                    </label>
                    {s.source === "Manual" ? (
                      <TitlePicker
                        value={s.filter}
                        options={options}
                        onChange={(filter) => edit({ filter })}
                      />
                    ) : (
                      <label>
                        Source filter
                        <input value={s.filter} onChange={(e) => edit({ filter: e.target.value })} />
                      </label>
                    )}
                    <label>
                      Starts (IST)
                      <input
                        type="datetime-local"
                        value={indiaInput(s.startsAt)}
                        onChange={(e) => edit({ startsAt: utc(e.target.value) })}
                      />
                    </label>
                    <label>
                      Ends (IST)
                      <input
                        type="datetime-local"
                        value={indiaInput(s.endsAt)}
                        onChange={(e) => edit({ endsAt: utc(e.target.value) })}
                      />
                    </label>
                  </div>
                  <div className="row">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={s.visible}
                        onChange={(e) => edit({ visible: e.target.checked })}
                      />
                      Visible
                    </label>
                    <button
                      type="button"
                      className="danger push"
                      disabled={sections.length < 2}
                      onClick={({ currentTarget }) => {
                        // The next row, or Add section after the last one.
                        const next = currentTarget.closest(".section-row")?.nextElementSibling;
                        (next?.querySelector<HTMLElement>("[aria-expanded]") ?? (next as HTMLElement | null))?.focus();
                        replace(
                          sections.filter((_, j) => i !== j),
                          keys.filter((_, j) => i !== j),
                        );
                      }}
                    >
                      Remove row
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            disabled={sections.length >= 50}
            onClick={() => {
              const key = nextKey.current++;
              replace(
                [
                  ...sections,
                  {
                    name: "New section",
                    layout: "Portrait",
                    source: "Manual",
                    limit: 10,
                    visible: true,
                    filter: "",
                  },
                ],
                [...keys, key],
              );
              expand([...expanded, key]);
            }}
          >
            <Icon name="plus" />
            Add section
          </button>
          {history.length > 0 && (
            <section className="panel">
              <h2>Revision history</h2>
              <p className="hint">
                Restore a previously published revision as an unscheduled draft for review.
              </p>
              <ul className="list">
                {history.map(({ revision: sourceRevision, editor, note }) => (
                  <li key={sourceRevision}>
                    <span>
                      Revision {sourceRevision} · {editor} · {note}
                    </span>
                    {canPublish && (
                      <button
                        type="button"
                        disabled={busy || dirty}
                        title={unsaved("restoring")}
                        onClick={() =>
                          submit(
                            "home/restore",
                            { revision, sourceRevision },
                            `Restored revision ${sourceRevision} as an unscheduled draft.`,
                          )
                        }
                      >
                        Restore revision {sourceRevision}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </form>
        {preview && (
          <div className="stack">
            <div className="row end">
              <label>
                Preview time (IST)
                <input type="datetime-local" value={when} onChange={(e) => at(e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={mobile} onChange={(e) => resize(e.target.checked)} />
                Phone width
              </label>
              <label className="check">
                <input type="checkbox" checked={returning} onChange={(e) => change(e.target.checked)} />
                Returning viewer
              </label>
            </div>
            {development && <small>Includes sample titles 1 to 12.</small>}
            <div className="preview-frame" style={mobile ? { maxWidth: 390 } : undefined}>
              <Discovery
                key={String(returning)}
                sections={sections}
                titles={development ? [...catalogue, ...previewTitles] : previewTitles}
                time={Date.parse(utc(when) ?? "") || Date.now()}
                returning={returning}
                phone={mobile}
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
}
