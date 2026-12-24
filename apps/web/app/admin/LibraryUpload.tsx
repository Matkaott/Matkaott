"use client";

import { useEffect, useState } from "react";
import styles from "./LibraryUpload.module.css";

type Phase = "Idle" | "Uploading" | "Paused" | "Upload failed" | "Encoding" | "Ready";

export default function LibraryUpload({ assetId }: { assetId: string }) {
  const [file, setFile] = useState<File>();
  const [phase, setPhase] = useState<Phase>("Idle");
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const key = `upload:${assetId}`;

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  useEffect(() => {
    if (phase === "Encoding") {
      const timer = window.setTimeout(() => setPhase("Ready"), 1500);
      return () => window.clearTimeout(timer);
    }
    if (phase !== "Uploading" || !file) return;
    const timer = window.setTimeout(() => {
      const next = progress + 5;
      setProgress(next);
      if (next === 100) setPhase("Encoding");
      try {
        if (next === 100) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, JSON.stringify([file.name, file.size, file.lastModified, next]));
      } catch {
        setError("Storage unavailable. Keep this page open to resume.");
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [file, key, phase, progress]);

  function select(video?: File) {
    setPreview("");
    setFile(undefined);
    setProgress(0);
    setPhase("Idle");
    setError("");
    if (!video) return;
    if (!video.size || !video.type.startsWith("video/")) return setError("Choose a nonempty video file.");
    setFile(video);
    try {
      const [name, size, modified, saved] = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      if (
        name === video.name &&
        size === video.size &&
        modified === video.lastModified &&
        Number.isInteger(saved) &&
        saved > 0 &&
        saved < 100 &&
        saved % 5 === 0
      ) {
        setProgress(saved);
        setPhase("Paused");
      }
    } catch {
      setError("Could not restore progress. Start a new upload.");
    }
  }

  return (
    <fieldset className={styles.upload}>
      <legend>Simulated upload</legend>
      <small>Video stays on this device. Select the same file after reload to resume in this tab.</small>
      <label>
        Local video
        <input
          type="file"
          accept="video/*"
          disabled={phase === "Uploading" || phase === "Encoding"}
          onChange={(event) => select(event.currentTarget.files?.[0])}
        />
      </label>
      {error && <small role="alert">{error}</small>}
      <div role="status">
        <span>{phase}</span> · {progress}%
      </div>
      <progress aria-label="Upload progress" value={progress} max="100" />
      <div className={styles.actions}>
        {phase === "Uploading" ? (
          <>
            <button type="button" onClick={() => setPhase("Paused")}>
              Pause upload
            </button>
            <button type="button" onClick={() => setPhase("Upload failed")}>
              Simulate failure
            </button>
          </>
        ) : (
          phase !== "Encoding" &&
          phase !== "Ready" && (
            <button type="button" disabled={!file} onClick={() => setPhase("Uploading")}>
              {phase === "Upload failed"
                ? "Retry upload"
                : phase === "Paused"
                  ? "Resume upload"
                  : "Start upload"}
            </button>
          )
        )}
        <button
          type="button"
          disabled={phase !== "Ready" || !file}
          onClick={() => file && setPreview(preview ? "" : URL.createObjectURL(file))}
        >
          {preview ? "Close preview" : "Preview rendition"}
        </button>
      </div>
      {preview && phase === "Ready" && (
        <video
          controls
          playsInline
          src={preview}
          aria-label="Simulated rendition"
          onError={() => setError("This browser cannot preview the selected video.")}
        >
          <track kind="captions" />
        </video>
      )}
    </fieldset>
  );
}
