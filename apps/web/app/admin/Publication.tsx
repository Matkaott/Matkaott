"use client";

import { type ReadinessItem, readinessItems, type TitleAction } from "@matka/contracts/v1";
import { useState } from "react";
import { india, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

export type PublicationTitle = {
  id: string;
  state: string;
  revision: number;
  publishAt: string | null;
  missing: ReadinessItem[];
  history: Array<{
    revision: number;
    action: string;
    note: string | null;
    editor: string;
    createdAt: string;
  }>;
};

const requirement: Record<ReadinessItem, string> = {
  MEDIA: "Processed video (every episode for a series)",
  RIGHTS: "Current India rights",
  RATING: "U rating",
  DESCRIPTORS: "Content descriptors",
  INDIA_AVAILABILITY: "Available in India",
};

const steps: Array<{
  action: TitleAction;
  label: string;
  done: string;
  states: string[];
  publisher: boolean;
  gated: boolean;
}> = [
  {
    action: "submit",
    label: "Submit for review",
    done: "Submitted for review.",
    states: ["DRAFT", "WITHDRAWN"],
    publisher: false,
    gated: false,
  },
  {
    action: "approve",
    label: "Approve",
    done: "Title approved.",
    states: ["REVIEW"],
    publisher: true,
    gated: true,
  },
  {
    action: "publish",
    label: "Publish",
    done: "Title published.",
    states: ["DRAFT", "REVIEW", "READY", "SCHEDULED", "WITHDRAWN"],
    publisher: true,
    gated: true,
  },
  {
    action: "schedule",
    label: "Schedule release",
    done: "Release scheduled.",
    states: ["DRAFT", "REVIEW", "READY", "SCHEDULED", "WITHDRAWN"],
    publisher: true,
    gated: true,
  },
  {
    action: "return",
    label: "Return to draft",
    done: "Returned to draft.",
    states: ["REVIEW", "READY", "SCHEDULED"],
    publisher: true,
    gated: false,
  },
  {
    action: "withdraw",
    label: "Withdraw",
    done: "Title withdrawn.",
    states: ["PUBLISHED"],
    publisher: true,
    gated: false,
  },
];

const describe = (entry: PublicationTitle["history"][number]) =>
  [entry.action, entry.editor, india(entry.createdAt), entry.note].filter(Boolean).join(" · ");

export default function Publication({
  title,
  canEdit,
  canPublish,
  dirty,
  onReload,
}: {
  title: PublicationTitle;
  canEdit: boolean;
  canPublish: boolean;
  dirty: boolean;
  onReload: () => Promise<void>;
}) {
  const { notify: onMessage } = usePanel();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [release, setRelease] = useState("");
  const [latest, ...earlier] = title.history;
  const available = steps.filter(
    (step) => step.states.includes(title.state) && (step.publisher ? canPublish : canEdit),
  );

  // Current rights are not required yet for a release that starts them later.
  const blocked = (step: (typeof steps)[number]) =>
    step.action === "schedule"
      ? !release || title.missing.some((item) => item !== "RIGHTS")
      : step.gated && title.missing.length > 0;

  async function run({ action, done }: (typeof steps)[number]) {
    setBusy(true);
    onMessage("");
    try {
      const result = await fetch(`/api/v1/admin/library/${title.id}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // India has no daylight saving, so the offset of the entered time is fixed.
        body: JSON.stringify({
          revision: title.revision,
          note,
          publishAt: action === "schedule" ? `${release}:00+05:30` : undefined,
        }),
      });
      if (result.ok) setNote("");
      if (result.ok || result.status === 409 || result.status === 422) await onReload();
      onMessage(
        result.ok
          ? done
          : result.status === 409
            ? "This title changed after you opened it. Review the latest version and try again."
            : result.status === 422
              ? "Not saved. Complete the missing requirements, with rights covering the release time."
              : result.status === 403
                ? "Access denied. Sign in again or check permissions."
                : action === "schedule" && result.status === 400
                  ? "Choose a release time in the future."
                  : "Could not save this step. Please retry.",
      );
    } catch {
      onMessage("Connection failed. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="publication-heading">
      <h2 id="publication-heading">Publication</h2>
      <p className="row">
        <Status value={title.state} />
        <span className="hint">Revision {title.revision}</span>
      </p>
      {title.publishAt && <p>Releases {india(title.publishAt)}</p>}
      <ul className="readiness">
        {readinessItems.map((item) => (
          <li key={item} className={title.missing.includes(item) ? "missing" : undefined}>
            {requirement[item]}: {title.missing.includes(item) ? <strong>missing</strong> : "ready"}
          </li>
        ))}
      </ul>
      {available.length > 0 && (
        <>
          <input
            aria-label="Publication note"
            placeholder="Note (optional)"
            maxLength={240}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {available.some((step) => step.action === "schedule") && (
            <label>
              Release time · India time (IST)
              <input
                type="datetime-local"
                value={release}
                onChange={(event) => setRelease(event.target.value)}
              />
            </label>
          )}
          <div className="row">
            {available.map((step) => (
              <button
                key={step.action}
                type="button"
                className={step.action === "publish" ? "primary" : undefined}
                disabled={busy || dirty || blocked(step)}
                onClick={() => void run(step)}
              >
                {step.label}
              </button>
            ))}
          </div>
          {dirty && <small>Update the metadata before continuing.</small>}
        </>
      )}
      {latest && <small>Last change · {describe(latest)}</small>}
      {earlier.length > 0 && (
        <details>
          <summary>Earlier revisions</summary>
          <ul className="list">
            {earlier.map((entry) => (
              <li key={entry.revision}>
                <small>
                  {entry.revision} · {describe(entry)}
                </small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
