"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import s from "./DemoPlayer.module.css";

export type Episode = { assetId: string; number: number; name: string; seconds: number };
export type Series = { name: string; rating: string; descriptors: string[]; episodes: Episode[] };
type Grant = { generation: string; token: string; expiresAt: string; resumeSeconds: number };
type Lease = Grant & { assetId: string };
type Conflict = { generation: string; deviceLabel: string };

async function post(action: string, body: object, timeout = 6000) {
  return fetch(`/api/v1/playback/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
    keepalive: action === "stop",
  });
}

function credentials(grant: Grant) {
  return { generation: grant.generation, token: grant.token };
}

// Without props this shows the development screening shelf. Given a title, it opens straight
// into the player for one of its episodes and reports when the viewer closes it.
// onStopped follows the last progress save of a session, so lists can be read again.
type Props = { title?: Series; first?: Episode; onClose?: () => void; onStopped?: () => void };

export default function DemoPlayer({ title, first, onClose, onStopped }: Props = {}) {
  const [series, setSeries] = useState<Series | undefined>(title);
  const [episode, setEpisode] = useState<Episode>();
  const [conflict, setConflict] = useState<Conflict>();
  const [message, setMessage] = useState("");
  const [finished, setFinished] = useState(false);
  const [source, setSource] = useState("");
  const [mark, setMark] = useState("");
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(0.6);
  const [captions, setCaptions] = useState(false);
  const [quality, setQuality] = useState("Auto");
  const [resolution, setResolution] = useState(360);
  const [fullscreen, setFullscreen] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lease = useRef<Lease | null>(null);
  const pending = useRef(Promise.resolve());
  const position = useRef(0);
  const expiry = useRef(0);
  const interrupted = useRef(false);
  const resumePlaying = useRef(true);
  const selectedQuality = useRef(quality);
  const timer = useRef(0);

  useEffect(() => {
    if (title) return;
    const controller = new AbortController();
    fetch("/api/v1/playback/demo", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(setSeries)
      .catch(() => {});
    return () => controller.abort();
  }, [title]);

  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );

  function clearLease() {
    window.clearTimeout(expiry.current);
    window.clearInterval(timer.current);
    video.current?.pause();
    lease.current = null;
    interrupted.current = false;
    resumePlaying.current = true;
    setSource("");
    setPlaying(false);
    setMark("");
  }

  function deny() {
    clearLease();
    setMessage("Playback stopped. Check your access or start a new session.");
  }

  // Serialize writes with token rotation so a pause cannot use a stale token.
  function enqueue(job: () => Promise<void>) {
    pending.current = pending.current.then(job).catch(() => {
      setMessage("Connection interrupted. Check your network and retry.");
    });
  }

  function accept(grant: Lease) {
    lease.current = grant;
    window.clearTimeout(expiry.current);
    expiry.current = window.setTimeout(deny, Date.parse(grant.expiresAt) - Date.now());
  }

  async function save() {
    const current = lease.current;
    if (!current || !navigator.onLine) return;
    const seconds = position.current;
    const result = await post("progress", { ...credentials(current), seconds });
    if (result.ok)
      setSeries(
        (previous) =>
          previous && {
            ...previous,
            episodes: previous.episodes.map((item) =>
              item.assetId === current.assetId ? { ...item, seconds } : item,
            ),
          },
      );
    if (result.status === 403 || result.status === 409) deny();
    else if (!result.ok) setMessage("Progress could not be saved. Retrying soon.");
  }

  async function heartbeat() {
    const current = lease.current;
    if (!current || !navigator.onLine) return;
    const result = await post("heartbeat", credentials(current));
    if (lease.current !== current) return;
    if (result.status === 403 || result.status === 409) return deny();
    if (!result.ok) return setMessage("Connection interrupted. Retrying soon.");
    const renewed = await result.json();
    if (lease.current !== current) return;
    accept({ ...current, ...renewed });
    if (interrupted.current && navigator.onLine) return media(selectedQuality.current);
    setMessage((previous) => (previous.startsWith("Connection interrupted") ? "" : previous));
    await save();
  }

  async function media(mode = quality) {
    const current = lease.current;
    if (!current) return;
    setMessage("Loading video…");
    async function fetchVideo(grant: Grant, quality: number, timeout?: number) {
      const result = await post("media", { ...credentials(grant), quality }, timeout);
      if (result.ok) return result.blob();
      if (result.status === 403 || result.status === 409) deny();
      else setMessage("Video unavailable. Retry playback.");
      return null;
    }
    let height = mode === "180" ? 180 : 360;
    let blob: Blob | null;
    try {
      blob = await fetchVideo(current, height, mode === "Auto" ? 1500 : 6000);
    } catch (error) {
      if (mode !== "Auto" || lease.current !== current) throw error;
      setMessage("Slow connection. Switching to 180p…");
      height = 180;
      blob = await fetchVideo(current, height);
    }
    if (!blob || lease.current !== current || !navigator.onLine) return;
    interrupted.current = false;
    setResolution(height);
    setSource(URL.createObjectURL(blob));
  }

  async function start(item: Episode, observed?: Conflict) {
    setFinished(false);
    setEpisode(item);
    setConflict(undefined);
    setMessage("Checking access…");
    dialog.current?.showModal();
    const result = await post(observed ? "transfer" : "sessions", {
      assetId: item.assetId,
      ...(observed && { generation: observed.generation, confirmed: true }),
    });
    if (result.status === 409) {
      const other = await result.json();
      if (!other.generation) return deny();
      setConflict(other);
      const notice = observed ? "Playback moved. Now playing" : "Already playing";
      return setMessage(`${notice} on ${other.deviceLabel}. Watch here instead?`);
    }
    if (!result.ok) return deny();
    const grant: Grant = await result.json();
    if (!dialog.current?.open) {
      await post("stop", credentials(grant));
      return;
    }
    accept({ ...grant, assetId: item.assetId });
    position.current = grant.resumeSeconds >= 30 ? 0 : grant.resumeSeconds;
    setSeconds(position.current);
    setMark(grant.generation.slice(0, 8).toUpperCase());
    timer.current = window.setInterval(() => enqueue(heartbeat), 8000);
    await media();
  }

  async function stop() {
    window.clearInterval(timer.current);
    if (!lease.current) return;
    try {
      await save();
    } finally {
      const current = lease.current;
      clearLease();
      try {
        if (current) await post("stop", credentials(current));
      } finally {
        onStopped?.();
      }
    }
  }

  const online = useEffectEvent(() => {
    if (interrupted.current) enqueue(heartbeat);
  });
  const release = useEffectEvent(() => {
    video.current?.pause();
    dialog.current?.close();
    const current = lease.current;
    clearLease();
    if (current) void post("stop", credentials(current)).catch(() => {});
  });

  useEffect(() => {
    function offline() {
      if (!lease.current) return;
      if (video.current) resumePlaying.current = !video.current.paused;
      interrupted.current = true;
      video.current?.pause();
      setPlaying(false);
      setSource("");
      setMessage("Offline. Checking access when you reconnect…");
    }
    function resize() {
      setFullscreen(document.fullscreenElement === stage.current);
    }
    document.addEventListener("fullscreenchange", resize);
    window.addEventListener("pagehide", release);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      document.removeEventListener("fullscreenchange", resize);
      window.removeEventListener("pagehide", release);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      release();
    };
  }, []);

  function close() {
    if (document.fullscreenElement) void document.exitFullscreen();
    video.current?.pause();
    dialog.current?.close();
    // Unmounting releases the lease at once, so report the close only after the last save.
    enqueue(async () => {
      try {
        await stop();
      } finally {
        onClose?.();
      }
    });
  }

  // Starting on the next task lets a discarded first mount cancel it, so only one start reaches the server.
  const open = useEffectEvent(() => {
    if (first) enqueue(() => start(first));
  });
  useEffect(() => {
    const timer = window.setTimeout(open, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function togglePlay() {
    const player = video.current;
    if (!player) return;
    if (player.paused) void player.play().catch(() => setMessage("Playback failed. Retry playback."));
    else player.pause();
  }

  function seek(value: number) {
    if (!video.current) return;
    position.current = Math.min(30, Math.max(0, value));
    video.current.currentTime = position.current;
    setSeconds(position.current);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stage.current?.requestFullscreen();
    } catch {
      setMessage("Fullscreen is unavailable in this browser.");
    }
  }

  if (!series) return null;
  const next = series.episodes.find((item) => item.number === (episode?.number ?? 0) + 1);

  const player = (
    <dialog
      ref={dialog}
      aria-label={series.name}
      className={s.player}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className={s.stage} ref={stage}>
        <header>
          <strong>
            {series.name} · {episode?.name}
          </strong>
          <button type="button" onClick={close}>
            {conflict ? "Cancel" : "Close player"}
          </button>
        </header>
        <p>
          {series.rating} · {series.descriptors.join(" · ")}
        </p>
        {source && (
          <>
            <div className={s.screen}>
              <video
                ref={video}
                src={source}
                playsInline
                disablePictureInPicture
                disableRemotePlayback
                controlsList="nodownload nofullscreen noremoteplayback"
                onLoadedMetadata={(e) => {
                  e.currentTarget.currentTime = position.current;
                  e.currentTarget.playbackRate = speed;
                  e.currentTarget.volume = volume;
                  e.currentTarget.textTracks[0].mode = captions ? "showing" : "disabled";
                  if (!resumePlaying.current) {
                    resumePlaying.current = true;
                    setMessage("");
                    return;
                  }
                  void e.currentTarget.play().catch(() => setMessage("Press Play to begin."));
                }}
                onPlaying={() => {
                  setPlaying(true);
                  setMessage("");
                }}
                onWaiting={() => setMessage("Buffering…")}
                onError={() => setMessage("Video unavailable. Retry playback.")}
                onTimeUpdate={(e) => {
                  position.current = Math.min(30, Math.floor(e.currentTarget.currentTime));
                  setSeconds(position.current);
                }}
                onPause={(event) => {
                  setPlaying(false);
                  if (!event.currentTarget.ended && dialog.current?.open) enqueue(save);
                }}
                onEnded={() => {
                  position.current = 30;
                  enqueue(async () => {
                    await stop();
                    setFinished(true);
                    setMessage("Episode complete.");
                  });
                }}
              >
                <track kind="captions" srcLang="en" label="English" src="/demo.vtt" />
              </video>
              <span className={s.mark}>MATKA · {mark}</span>
            </div>
            <div className={s.controls}>
              <button type="button" onClick={togglePlay}>
                {playing ? "Pause" : "Play"}
              </button>
              <input
                aria-label="Seek"
                type="range"
                min="0"
                max="30"
                value={seconds}
                aria-valuetext={`${seconds} seconds of 30`}
                onChange={(e) => seek(e.target.valueAsNumber)}
              />
              <span>0:{String(seconds).padStart(2, "0")} / 0:30</span>
              <label>
                Volume{" "}
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onChange={(e) => {
                    setVolume(e.target.valueAsNumber);
                    if (video.current) video.current.volume = e.target.valueAsNumber;
                  }}
                />
              </label>
              <button
                type="button"
                aria-pressed={captions}
                onClick={() => {
                  if (video.current) video.current.textTracks[0].mode = captions ? "disabled" : "showing";
                  setCaptions(!captions);
                }}
              >
                Captions
              </button>
              <label>
                Speed{" "}
                <select
                  value={speed}
                  onChange={(e) => {
                    setSpeed(Number(e.target.value));
                    if (video.current) video.current.playbackRate = Number(e.target.value);
                  }}
                >
                  {[0.5, 1, 1.5, 2].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}×
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Quality{" "}
                <select
                  value={quality}
                  onChange={(e) => {
                    const mode = e.target.value;
                    selectedQuality.current = mode;
                    setQuality(mode);
                    enqueue(() => media(mode));
                  }}
                >
                  <option value="Auto">Auto ({resolution}p)</option>
                  <option value="180">180p</option>
                  <option value="360">360p</option>
                </select>
              </label>
              <button type="button" onClick={toggleFullscreen}>
                {fullscreen ? "Exit fullscreen" : "Fullscreen"}
              </button>
              {next && (
                <button
                  type="button"
                  onClick={() =>
                    enqueue(async () => {
                      await stop();
                      if (dialog.current?.open) await start(next);
                    })
                  }
                >
                  Next episode
                </button>
              )}
            </div>
          </>
        )}
        <p role="status">{message}</p>
        {finished && next && (
          <button type="button" onClick={() => enqueue(() => start(next))}>
            Next episode
          </button>
        )}
        {episode && conflict && (
          <button type="button" onClick={() => enqueue(() => start(episode, conflict))}>
            Watch here
          </button>
        )}
        {finished && episode && (
          <button type="button" onClick={() => enqueue(() => start(episode))}>
            Replay
          </button>
        )}
        {episode && !finished && !conflict && message && !message.endsWith("…") && (
          <button type="button" onClick={() => enqueue(() => (lease.current ? media() : start(episode)))}>
            Retry playback
          </button>
        )}
      </div>
    </dialog>
  );
  if (title) return player;

  return (
    <section className={s.shelf} aria-label="Subscriber screening">
      <div>
        <small>Subscriber screening · Simulated series</small>
        <h2>{series.name}</h2>
        <p>
          {series.rating} · {series.descriptors.join(" · ")}
        </p>
      </div>
      {series.episodes.map((item) => (
        <button key={item.assetId} type="button" onClick={() => enqueue(() => start(item))}>
          {item.seconds && item.seconds < 30 ? "Resume" : "Play"} {item.number}. {item.name}
        </button>
      ))}
      {player}
    </section>
  );
}
