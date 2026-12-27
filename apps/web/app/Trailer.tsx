"use client";
import { useEffect, useRef, useState } from "react";
import s from "./Trailer.module.css";

// Nothing loads until the viewer asks, and closing removes the video.
export default function Trailer({ titleId }: { titleId: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const watch = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  // Each button replaces the other, so focus follows rather than falling to the page.
  useEffect(() => {
    if (moved.current) (open ? close : watch).current?.focus();
  }, [open]);
  function show(next: boolean) {
    moved.current = true;
    setFailed(false);
    setOpen(next);
  }
  if (!open)
    return (
      <button ref={watch} type="button" className={s.button} onClick={() => show(true)}>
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
      {failed && (
        <>
          <p role="alert">This trailer is unavailable.</p>
          <button type="button" className={s.button} onClick={() => setFailed(false)}>
            Try again
          </button>
        </>
      )}
      <button ref={close} type="button" className={s.button} onClick={() => show(false)}>
        Close trailer
      </button>
    </div>
  );
}
