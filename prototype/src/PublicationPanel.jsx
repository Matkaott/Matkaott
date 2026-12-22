import React, { useEffect, useState } from "react";
import { effectiveStatus } from "./publication";
import "./publication.css";

const inputDate = (time) => {
  const date = new Date(time);
  return new Date(time - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};

function revision(record) {
  return {
    status: effectiveStatus(record),
    asset: record.asset,
    scheduledAt: record.scheduledAt,
    startedAt: null,
    failUpload: false,
  };
}

export default function PublicationPanel({ title, index, publication }) {
  const record = publication.getPublication(index);
  const save = (patch) => publication.updatePublication(index, patch);
  const [file, setFile] = useState(null);
  const [fail, setFail] = useState(false);
  const [date, setDate] = useState(inputDate(Date.now() + 120000));
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(Date.now);
  const status = effectiveStatus(record);
  const busy = status === "Uploading" || status === "Processing";
  const ready = status === "Ready to publish";
  const canUpload = ["Draft", "Upload failed", "Ready to publish"].includes(
    status,
  );

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [busy]);

  function upload(asset) {
    if (!asset) return;
    save({
      status: "Uploading",
      asset,
      startedAt: Date.now(),
      scheduledAt: null,
      failUpload: fail,
      previous: record.previous || revision(record),
    });
    setFile(null);
    setFail(false);
    setMessage("");
  }

  function schedule(time) {
    if (!ready) return;
    if (!Number.isFinite(time) || time <= Date.now()) {
      setMessage("Choose a future date and time.");
      return;
    }
    save({ status: "Scheduled", scheduledAt: time });
    setMessage("");
  }

  return (
    <section className="publication-panel">
      <h2 id="publication-title">{title}</h2>
      <p role="status">
        <strong>{status}</strong>
        {record.asset && <> · {record.asset.name}</>}
      </p>
      {canUpload && (
        <fieldset>
          <legend>Media master</legend>
          <label>
            Choose local video
            <input
              type="file"
              accept="video/*,.mov,.mp4,.webm"
              onChange={(e) => {
                const picked = e.target.files[0];
                if (!picked) return;
                if (
                  !picked.size ||
                  !(
                    picked.type.startsWith("video/") ||
                    /\.(mov|mp4|webm)$/i.test(picked.name)
                  )
                ) {
                  setFile(null);
                  setMessage("Choose a nonempty video file.");
                  return;
                }
                setFile({ name: picked.name, size: picked.size });
                setMessage("");
              }}
            />
          </label>
          <button
            onClick={() => {
              setFile({ name: title + " master.mp4", size: 184000000 });
              setMessage("");
            }}
          >
            Use demo asset
          </button>
          {file && <small>Selected: {file.name}</small>}
          <label>
            <input
              type="checkbox"
              checked={fail}
              onChange={(e) => setFail(e.target.checked)}
            />{" "}
            Simulate interrupted upload
          </label>
          <button
            className="primary"
            disabled={!file && status !== "Upload failed"}
            onClick={() => upload(file || record.asset)}
          >
            {status === "Upload failed" ? "Retry upload" : "Start upload"}
          </button>
        </fieldset>
      )}
      {busy && (
        <label>
          {status === "Processing" ? "Checking media" : "Upload progress"}
          <progress
            aria-label="Upload progress"
            max="100"
            value={Math.max(0, Math.min(100, (now - record.startedAt) / 12))}
          />
        </label>
      )}
      {status === "Upload failed" && (
        <p role="alert">
          The simulated transfer stopped. Retry the same file or select another.
        </p>
      )}
      {(ready || busy || status === "Draft") && (
        <fieldset>
          <legend>Publication</legend>
          <label>
            Go live at
            <input
              type="datetime-local"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <button
            disabled={!ready}
            onClick={() => schedule(new Date(date).getTime())}
          >
            Schedule publication
          </button>
          <button
            disabled={!ready}
            onClick={() => schedule(Date.now() + 10000)}
          >
            Schedule in 10 seconds
          </button>
          <button
            disabled={!ready}
            onClick={() => save({ status: "Published", scheduledAt: null })}
          >
            Publish now
          </button>
        </fieldset>
      )}
      {status === "Scheduled" && (
        <>
          <p>
            {record.scheduledAt
              ? "Goes live " + new Date(record.scheduledAt).toLocaleString()
              : "Sample scheduled title"}
          </p>
          <button
            onClick={() =>
              save({
                status: record.asset ? "Ready to publish" : "Draft",
                scheduledAt: null,
              })
            }
          >
            Cancel schedule
          </button>
        </>
      )}
      {status === "Published" && (
        <button
          onClick={() =>
            save({
              status: "Draft",
              scheduledAt: null,
              previous: revision(record),
            })
          }
        >
          Return to draft
        </button>
      )}
      {record.previous && !busy && (
        <button
          onClick={() => {
            save({ ...record.previous, previous: null });
            setFile(null);
            setMessage("Previous publication state restored.");
          }}
        >
          Restore previous
        </button>
      )}
      {message && <p role="status">{message}</p>}
      <small>Local preview. Only file details are saved in this browser.</small>
    </section>
  );
}
