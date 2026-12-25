"use client";
import { useCallback, useEffect, useState } from "react";
import Discovery from "../Discovery";
import { catalogue } from "../sample-catalogue";
import { admin } from "./client";
import { layouts, sources, type Section, type EditorHomeResponse as HomeInfo } from "@matka/contracts/v1";

// India uses a fixed UTC+05:30 offset. datetime-local values have no zone.
const utc = (value: string) => (value ? new Date(`${value}+05:30`).toISOString() : null);
const indiaTime = (value?: string | null) =>
  value ? new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16) : "";

export default function Homepage({ development, canPublish }: { development: boolean; canPublish: boolean }) {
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
  const load = useCallback(async () => {
    try {
      const value = await admin<HomeInfo>("home");
      set(value);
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
  if (!draft) return <p role="status">{message || "Loading draft…"}</p>;
  const current = draft;
  const { sections, revision, scheduledAt, history, scheduled } = current;
  const publishTitle = dirty ? "Save your edits before publishing" : undefined;
  const scheduleTitle = dirty ? "Save your edits before scheduling" : undefined;
  const restoreTitle = dirty ? "Save your edits before restoring" : undefined;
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

  function move(from: number, to: number) {
    const copy = sections.slice();
    copy.splice(to, 0, ...copy.splice(from, 1));
    set({ ...current, sections: copy });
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
            <span>Sample titles 1–12</span>
          </div>
          {preview && (
            <>
              <div className="bar">
                <label>
                  Preview time (IST)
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
                  titles={[...catalogue, ...previewTitles]}
                  time={Date.parse(utc(when) ?? "") || Date.now()}
                  returning={returning}
                  phone={mobile}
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
          await submit(
            "home",
            { revision, scheduledAt, sections, note },
            "Draft saved. The live homepage is unchanged.",
          );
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
              title={publishTitle}
              onClick={() => submit("home/publish", { revision }, `Published revision ${revision}.`)}
            >
              Publish saved revision
            </button>
          )}
          {canPublish && (
            <button
              type="button"
              disabled={busy || dirty || scheduled || !scheduledAt || Date.parse(scheduledAt) <= Date.now()}
              title={
                scheduled
                  ? "This revision is already scheduled"
                  : !scheduledAt || Date.parse(scheduledAt) <= Date.now()
                    ? "Set a future planned release before scheduling"
                    : scheduleTitle
              }
              onClick={() => submit("home/schedule", { revision }, `Scheduled revision ${revision}.`)}
            >
              Schedule saved revision
            </button>
          )}
        </div>
        <p role="status">{message}</p>
        <p>Last editor · {current.editor}</p>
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
        <p className="hint">
          Manual rows support comma-separated catalogue UUIDs and numeric sample IDs 1–12.
        </p>
        <p className="hint">
          Saving a newer revision cancels any pending schedule. Save first, then schedule the saved revision
          again when it is ready.
        </p>
        {scheduled && !dirty && (
          <p className="hint">
            Revision {revision} is scheduled for{" "}
            {scheduledAt
              ? new Date(scheduledAt).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  timeZoneName: "short",
                })
              : "a future release"}
            .
          </p>
        )}
        <label>
          Planned release · India time (IST)
          <input
            type="datetime-local"
            value={indiaTime(scheduledAt)}
            onChange={(e) => {
              set({ ...current, scheduledAt: utc(e.target.value) });
              setDirty(true);
            }}
          />
        </label>
        {sections.map((s, i) => {
          function edit(patch: Partial<Section>) {
            set({
              ...current,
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
                    set({ ...current, sections: sections.filter((_, j) => i !== j) });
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
                  Starts (IST)
                  <input
                    type="datetime-local"
                    value={indiaTime(s.startsAt)}
                    onChange={(e) => edit({ startsAt: utc(e.target.value) })}
                  />
                </label>
                <label>
                  Ends (IST)
                  <input
                    type="datetime-local"
                    value={indiaTime(s.endsAt)}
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
              ...current,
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
        {history.length > 0 && (
          <fieldset className="panel">
            <legend>Revision history</legend>
            <p className="hint">
              Restore a previously published revision as an unscheduled draft for review.
            </p>
            {history.map(({ revision: sourceRevision, editor, note }) => (
              <div className="bar" key={sourceRevision}>
                <span>
                  Revision {sourceRevision} · {editor} · {note}
                </span>
                {canPublish && (
                  <button
                    type="button"
                    disabled={busy || dirty}
                    title={restoreTitle}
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
              </div>
            ))}
          </fieldset>
        )}
      </form>
    </>
  );
}
