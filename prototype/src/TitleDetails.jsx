import React, { useState } from "react";
import { Check, Plus, Play, Monitor } from "lucide-react";

const episodes = [
  ["The Letter", "The Locked Room", "Jasmine at Dawn"],
  ["The Witness", "Northbound", "The Crossing"],
  ["First Rain", "Passing Clouds", "Shelter"],
  ["The Wager", "Double Cross", "Last Move"],
  ["A New Face", "In the Mirror", "The Getaway"],
  ["The Visitor", "Room Seven", "Checkout"],
  ["Opening Night", "The Audition", "The Final Bow"],
  ["Reflections", "Streetlights", "Daybreak"],
  ["The Fare", "Detour", "The Last Passenger"],
  ["Footprints", "The Search", "Clear Skies"],
];
export default function TitleDetails({
  index,
  title,
  format,
  poster,
  saved,
  onSave,
  play,
}) {
  const [season, choose] = useState(1),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState(null);
  function request(episode) {
    if (busy) setPending(episode);
    else play(episode);
  }
  if (pending !== null)
    return (
      <div className="transfer">
        <Monitor size={38} color="#ffc052" />
        <h2 id="title-dialog-heading">Already streaming</h2>
        <p>
          Matka OTT on Android is playing a video. Switch playback to this
          device? Both devices will stay signed in.
        </p>
        <button
          className="primary"
          onClick={() => {
            setBusy(false);
            setPending(null);
            play(pending);
          }}
        >
          Watch Here
        </button>
        <button className="cancelTransfer" onClick={() => setPending(null)}>
          Cancel
        </button>
      </div>
    );
  const series = format === "Series";
  return (
    <section className="titlePanel">
      <div className="line">
        {poster}
        <div>
          <h2 id="title-dialog-heading">{title}</h2>
          <p>{format} · Hindi · 18+</p>
          <small>Mature themes</small>
        </div>
      </div>
      <div className="line">
        <button
          className="primary"
          onClick={() => request(series ? "S" + season + " E1" : "")}
        >
          <Play size={16} fill="currentColor" />
          Play
        </button>
        <button className="glass" onClick={onSave}>
          {saved ? <Check /> : <Plus />}My List
        </button>
      </div>
      {series && (
        <>
          <div className="line">
            <b>Episodes</b>
            <select
              aria-label="Season"
              className="end"
              value={season}
              onChange={(e) => choose(+e.target.value)}
            >
              <option value="1">Season 1</option>
              <option value="2">Season 2</option>
            </select>
          </div>
          {(season === 1
            ? episodes[index]
            : ["The Return", "Old Friends", "A New Beginning"]
          ).map((ep, i) => (
            <button
              key={ep}
              className="episode"
              onClick={() => request("S" + season + " E" + (i + 1))}
            >
              <Play size={14} />
              {i + 1}. {ep}
              <small className="end">{22 + 3 * i} min</small>
            </button>
          ))}
        </>
      )}
      <label className="line">
        <input
          type="checkbox"
          checked={busy}
          onChange={(e) => setBusy(e.target.checked)}
        />
        Simulate playback on another device
      </label>
    </section>
  );
}
