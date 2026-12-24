"use client";
import { useCallback, useEffect, useState } from "react";
import Discovery from "../Discovery";
import { admin, localTime, utc } from "./client";
import { layouts, sources, type Section } from "./home-model";

type Draft = {
  revision: number;
  sections: Section[];
  scheduledAt: string | null;
  publishedRevision?: number;
  publishedAt?: string | null;
};
export default function Homepage({
  development,
  canPublish,
}: {
  development: boolean;
  canPublish: boolean;
}) {
  const [preview, show] = useState(false);
  const [when, at] = useState("");
  const [mobile, resize] = useState(false);
  const [returning, change] = useState(false);
  const [draft, set] = useState<Draft>();
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const [dirty, setDirty] = useState(false);
  const load = useCallback(
    () =>
      admin<Draft>("home")
        .then((value) => {
          set(value);
          setDirty(false);
          say("");
        })
        .catch((e) => say(e.message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!draft) return <p role="status">{message || "Loading draft…"}</p>;
  const { sections, revision, scheduledAt } = draft;
  function move(from: number, to: number) {
    const copy = sections.slice();
    copy.splice(to, 0, ...copy.splice(from, 1));
    set({ revision, scheduledAt, sections: copy });
    setDirty(true);
    say(`Moved to position ${to + 1}`);
  }
  return (
    <>
      {" "}
      {development && (
        <div className="stack">
          <div className="bar">
            <button type="button" aria-expanded={preview} onClick={() => show(!preview)}>
              {preview ? "Hide preview" : "Preview draft"}
            </button>
            <span>Sample titles 1–12 · Blank manual rows use the sample collection</span>
          </div>
          {preview && (
            <>
              <div className="bar">
                <label>
                  Preview time
                  <input type="datetime-local" value={when} onChange={(e) => at(e.target.value)} />
                </label>
                <label>
                  <input type="checkbox" checked={mobile} onChange={(e) => resize(e.target.checked)} /> Phone
                  width
                </label>
                <label>
                  <input type="checkbox" checked={returning} onChange={(e) => change(e.target.checked)} />{" "}
                  Returning viewer
                </label>
              </div>
              <div
                style={{
                  width: mobile ? "390px" : "100%",
                  maxWidth: "100%",
                  minWidth: 0,
                  maxHeight: "75dvh",
                  overflow: "auto",
                }}
              >
                <Discovery
                  key={String(returning)}
                  sections={sections}
                  time={when ? Date.parse(when) : Date.now()}
                  returning={returning}
                />
              </div>
            </>
          )}
        </div>
      )}
      <form
        inert={busy}
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          try {
            set(await admin<Draft>("home", { revision, scheduledAt, sections }));
            setDirty(false);
            say("Draft saved. The live homepage is unchanged.");
          } catch (e) {
            say((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <div className="bar">
          <b>Draft · revision {revision}</b>
          <button
            type="button"
            onClick={() => {
              if (confirm("Discard local edits and load the latest draft?")) void load();
            }}
          >
            Reload
          </button>
          <button type="submit" disabled={busy} className="primary">
            Save revision
          </button>
          {canPublish && (
            <button
              type="button"
              disabled={busy || dirty}
              title={dirty ? "Save your edits before publishing" : undefined}
              onClick={async () => {
                wait(true);
                try {
                  const next = await admin<Draft>("home/publish", { revision });
                  set(next);
                  setDirty(false);
                  say(`Published revision ${next.publishedRevision ?? revision}.`);
                } catch (e) {
                  say((e as Error).message);
                } finally {
                  wait(false);
                }
              }}
            >
              Publish saved revision
            </button>
          )}
        </div>
        <p role="status">{message}</p>
        <label>
          Planned release · local time
          <input
            type="datetime-local"
            value={localTime(scheduledAt)}
            onChange={(e) => {
              set({ ...draft, scheduledAt: utc(e.target.value) });
              setDirty(true);
            }}
          />
        </label>
        {sections.map((s, i) => {
          function edit(patch: Partial<Section>) {
            set({
              revision,
              scheduledAt,
              sections: sections.map((item, index) => (index === i ? { ...s, ...patch } : item)),
            });
            setDirty(true);
            say("Unsaved changes");
          }
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: Draft rows use controlled inputs and have no persistent ID.
            <fieldset className="panel" key={i}>
              <legend>
                {i + 1} · {s.name}
              </legend>
              <div className="bar">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={s.visible}
                    onChange={(e) => edit({ visible: e.target.checked })}
                  />
                  Visible
                </label>
                <button type="button" disabled={!i} onClick={() => move(i, i - 1)}>
                  Move up
                </button>
                <button type="button" disabled={i === sections.length - 1} onClick={() => move(i, i + 1)}>
                  Move down
                </button>
                <button
                  type="button"
                  disabled={sections.length < 2}
                  onClick={() => {
                    set({ ...draft, sections: sections.filter((_, j) => i !== j) });
                    setDirty(true);
                  }}
                >
                  Remove
                </button>
              </div>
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
                    onChange={(e) => edit({ source: e.target.value as Section["source"] })}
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
                <label>
                  {s.source === "Manual" ? "Title IDs, in order" : "Source filter"}
                  <input value={s.filter} onChange={(e) => edit({ filter: e.target.value })} />
                </label>
                <label>
                  Starts
                  <input
                    type="datetime-local"
                    value={localTime(s.startsAt)}
                    onChange={(e) => edit({ startsAt: utc(e.target.value) })}
                  />
                </label>
                <label>
                  Ends
                  <input
                    type="datetime-local"
                    value={localTime(s.endsAt)}
                    onChange={(e) => edit({ endsAt: utc(e.target.value) })}
                  />
                </label>
              </div>
            </fieldset>
          );
        })}
        <button
          type="button"
          disabled={sections.length >= 50}
          onClick={() => {
            set({
              ...draft,
              sections: [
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
            });
            setDirty(true);
          }}
        >
          + Add section
        </button>
      </form>
    </>
  );
}
