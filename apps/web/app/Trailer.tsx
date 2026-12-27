"use client";
import { useState } from "react";
import s from "./Trailer.module.css";

// Nothing loads until the viewer asks, and closing removes the video.
export default function Trailer({ titleId }: { titleId: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!open)
    return (
      <button type="button" className={s.button} onClick={() => setOpen(true)}>
        ▶ Watch trailer
      </button>
    );
  return (
    <div className={s.trailer}>
      {!failed && (
        <video
          className={s.video}
          src={`/api/v1/titles/${titleId}/trailer`}
          controls
          autoPlay
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          controlsList="nodownload noremoteplayback"
          onError={() => setFailed(true)}
        >
          <track kind="captions" srcLang="en" label="English" src="/demo.vtt" />
        </video>
      )}
      {failed && <p role="alert">This trailer is unavailable. Please try again.</p>}
      <button
        type="button"
        className={s.button}
        onClick={() => {
          setOpen(false);
          setFailed(false);
        }}
      >
        Close trailer
      </button>
    </div>
  );
}
