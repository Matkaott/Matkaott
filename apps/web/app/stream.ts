export type Stream = { setHeight: (height: number | null) => void; destroy: () => void };

type Options = {
  // The newest signed link. It is read again for every request.
  link: () => string;
  position: number;
  onHeights: (heights: number[]) => void;
  onHeightChange: (height: number) => void;
  // The stream cannot go on by itself. The reason is shown to the viewer.
  onStop: (reason: string) => void;
};

const unavailable = "Video unavailable. Retry playback.";

// A signed link carries its token as the first folder of the path, and the addresses inside a
// playlist inherit the token it was fetched with. Links last a minute at most, so each request
// swaps in the newest token.
export function withNewestToken(url: string, link: string) {
  const request = new URL(url);
  const newest = new URL(link);
  const [, , ...file] = request.pathname.split("/");
  const [, token] = newest.pathname.split("/");
  if (request.origin !== newest.origin) return url;
  return `${newest.origin}/${[token, ...file].join("/")}${request.search}`;
}

// Plays an adaptive stream in a video element. The library loads only when a stream does.
// Browsers' own HLS support is not used, because it cannot change an expiring link.
export function attachStream(video: HTMLVideoElement, options: Options): Stream {
  let detached = false;
  let release = () => {};
  let setHeight: Stream["setHeight"] = () => {};

  async function attach() {
    const { default: Hls } = await import("hls.js/light");
    if (detached) return;
    if (!Hls.isSupported())
      return options.onStop("This browser cannot play this video. Update it or use another browser.");
    const hls = new Hls({
      startPosition: options.position,
      // Otherwise it fetches up to 60 MB ahead, far beyond the last access check.
      maxMaxBufferLength: 30,
      xhrSetup: (xhr, url) => xhr.open("GET", withNewestToken(url, options.link()), true),
    });
    // After a failed request the library may wait for good without calling it fatal. Loaded video
    // plays on, but once it runs out with nothing new arriving, the viewer is told.
    let failing = 0;
    const settle = () => {
      window.clearInterval(failing);
      failing = 0;
    };
    const starved = () => {
      if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) options.onStop(unavailable);
    };
    release = () => {
      settle();
      hls.destroy();
    };
    setHeight = (height) => {
      hls.nextLevel = hls.levels.findIndex((level) => level.height === height);
    };
    hls.on(Hls.Events.MANIFEST_PARSED, () =>
      options.onHeights([...new Set(hls.levels.map((level) => level.height))].filter(Boolean)),
    );
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => options.onHeightChange(hls.levels[level].height));
    hls.on(Hls.Events.FRAG_LOADED, settle);
    hls.on(Hls.Events.ERROR, (_, { fatal, response, type }) => {
      // The link is always current, so a refusal is final. Left alone, the library goes on
      // trying other qualities and the viewer waits without an explanation.
      const refused = response?.code === 403;
      if (!fatal && !refused) {
        if (type === Hls.ErrorTypes.NETWORK_ERROR && !failing) failing = window.setInterval(starved, 5000);
        return;
      }
      options.onStop(
        refused
          ? "The video service refused playback. Videos play only in India. Turn off any VPN and retry."
          : unavailable,
      );
    });
    hls.loadSource(options.link());
    hls.attachMedia(video);
  }
  attach().catch(() => {
    if (!detached) options.onStop(unavailable);
  });

  return {
    setHeight: (height) => setHeight(height),
    destroy: () => {
      detached = true;
      release();
    },
  };
}
