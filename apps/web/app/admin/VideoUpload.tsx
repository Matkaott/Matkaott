"use client";

import type { UploadGrant } from "@matka/contracts/v1";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Upload } from "tus-js-client";

type Phase = "Idle" | "Uploading" | "Paused" | "Upload failed" | "Uploaded";

const failures: Record<number, string> = {
  400: "This asset no longer accepts an upload. Reload the title.",
  403: "You do not have permission to upload video to this title.",
  409: "Another editor started this upload. Retry to continue it.",
};

// Bunny keeps completed pieces only, so a lost connection costs at most this much.
const pieceBytes = 8 * 1024 * 1024;

async function requestGrant(assetId: string): Promise<UploadGrant> {
  const result = await fetch("/api/v1/admin/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assetId }),
  });
  if (!result.ok) throw new Error(failures[result.status] ?? "The upload service is unavailable. Retry soon.");
  return result.json();
}

// Sends the file straight from this browser to the video provider. Progress is kept by the
// provider, so choosing the same file again continues where it stopped, even after a reload.
// failedVideo is the provider ID of a video that could not be processed.
export default function VideoUpload({
  assetId,
  failedVideo,
  onCheck,
}: {
  assetId: string;
  failedVideo: string | null;
  onCheck: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [phase, setPhase] = useState<Phase>("Idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const upload = useRef<Upload | null>(null);
  // Changes whenever the current attempt ends, so a slow answer cannot revive it.
  const attempt = useRef(0);

  const halt = useCallback(() => {
    attempt.current++;
    void upload.current?.abort().catch(() => {});
    upload.current = null;
  }, []);
  useEffect(() => halt, [halt]);
  useEffect(() => {
    if (!failedVideo) return;
    setError("The provider could not process this video. Try again or choose another file.");
    setPhase((previous) => (previous === "Uploaded" ? "Upload failed" : previous));
  }, [failedVideo]);

  function select(video?: File) {
    halt();
    setFile(undefined);
    setPhase("Idle");
    setProgress(0);
    setError("");
    if (!video) return;
    if (!video.size || !video.type.startsWith("video/")) return setError("Choose a nonempty video file.");
    setFile(video);
  }

  async function start(video: File) {
    halt();
    const mine = attempt.current;
    const current = () => mine === attempt.current;
    const fail = (message: string) => {
      if (!current()) return;
      halt();
      setError(message);
      setPhase("Upload failed");
    };
    setError("");
    setPhase("Uploading");
    try {
      const [tus, first] = await Promise.all([import("tus-js-client"), requestGrant(assetId)]);
      if (!current()) return;
      let grant = first;
      const next = new tus.Upload(video, {
        endpoint: first.endpoint,
        chunkSize: pieceBytes,
        retryDelays: [0, 1000, 3000, 5000, 10000, 20000],
        metadata: { filetype: video.type, title: assetId },
        // The video ID keeps a replacement upload from continuing a failed one.
        fingerprint: async () =>
          ["matka", first.videoId, video.name, video.size, video.lastModified].join(":"),
        removeFingerprintOnSuccess: true,
        async onBeforeRequest(request) {
          if (grant.expires - Date.now() / 1000 < 60) grant = await requestGrant(assetId);
          if (grant.videoId !== first.videoId) throw new Error("This upload was replaced. Start it again.");
          request.setHeader("AuthorizationSignature", grant.signature);
          request.setHeader("AuthorizationExpire", String(grant.expires));
          request.setHeader("LibraryId", grant.libraryId);
          request.setHeader("VideoId", grant.videoId);
        },
        onProgress: (sent, total) => {
          if (current()) setProgress(Math.floor((sent / total) * 100));
        },
        onError: (cause) =>
          fail(
            // Bunny forgets an unfinished upload when the permission that began it expires.
            "originalResponse" in cause && cause.originalResponse?.getStatus() === 404
              ? "This upload took longer than an hour and has to start again. Try a faster connection."
              : "The upload stopped. Check your connection and retry.",
          ),
        onSuccess: () => {
          if (!current()) return;
          upload.current = null;
          setProgress(100);
          setPhase("Uploaded");
        },
      });
      const [previous] = await next.findPreviousUploads();
      if (!current()) return;
      if (previous) next.resumeFromPreviousUpload(previous);
      upload.current = next;
      next.start();
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : "The upload could not start.");
    }
  }

  return (
    <fieldset className="stack">
      <legend>Upload video</legend>
      <small>
        To continue after a reload, choose the same file again. An upload interrupted more than an hour after it began
        starts again.
      </small>
      <label>
        Video file
        <input
          type="file"
          accept="video/*"
          disabled={phase === "Uploading" || phase === "Uploaded"}
          onChange={(event) => select(event.currentTarget.files?.[0])}
        />
      </label>
      {error && <small role="alert">{error}</small>}
      <div role="status">
        <span>{phase}</span> · {progress}%
      </div>
      <progress aria-label="Upload progress" value={progress} max="100" />
      <div className="row">
        {phase === "Uploaded" ? (
          <>
            <small>The provider is processing the video. It does not publish the title.</small>
            <button type="button" onClick={onCheck}>
              Check status
            </button>
          </>
        ) : phase === "Uploading" ? (
          <button
            type="button"
            onClick={() => {
              halt();
              setPhase("Paused");
            }}
          >
            Pause upload
          </button>
        ) : (
          <button type="button" disabled={!file} onClick={() => file && void start(file)}>
            {phase === "Upload failed" ? "Retry upload" : phase === "Paused" ? "Resume upload" : "Start upload"}
          </button>
        )}
      </div>
    </fieldset>
  );
}
