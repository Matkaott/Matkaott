import Account, { starterHistory } from "./Account";
import TitleDetails from "./TitleDetails";
import { usePlans } from "./plans";
import Pricing from "./Pricing";
import React, { useState, useEffect } from "react";
import {
  ArrowRight,
  ArrowLeft,
  CircleHelp,
  ShieldCheck,
  Play,
  Search,
  UserRound,
  Plus,
  Check,
  ChevronRight,
  X,
  ArrowUp,
  ArrowDown,
  Sun,
  Moon,
  Library,
  LayoutDashboard,
  PanelsTopLeft,
  Users,
  IndianRupee,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Clapperboard,
  Bookmark,
  Monitor,
  Eye,
  History,
  LockKeyhole,
} from "lucide-react";
import "@fontsource-variable/manrope";

const titles = [
  "Raat Rani",
  "The Last Train",
  "Baarish",
  "Aakhri Daav",
  "Mirage",
  "The Guest",
  "Ruhani",
  "City of Glass",
  "Midnight Taxi",
  "Kohra",
  "Ek Pal",
  "Dusk",
];
const kinds = ["Series", "Movies", "Short films"];

const logo = (
  <span className="logo">
    <svg width="42" height="36" viewBox="0 0 42 36" fill="currentColor">
      <path d="M1 34V2L20 16L40 2V34H32V16L20 25L9 16V34Z" />
      <path d="M16 25L25 30L16 35Z" />
    </svg>
    MATKA<sup>OTT</sup>
  </span>
);
const go = (x) => (location.hash = x);
function Poster({ n }) {
  return (
    <span
      className="poster"
      style={{
        backgroundPosition: (n % 6) * 20 + "% " + (n < 6 ? 0 : 100) + "%",
      }}
    />
  );
}
function Wall() {
  return (
    <div className="wall" aria-hidden="true">
      {Array.from({ length: 40 }, (_, i) => (
        <Poster key={i} n={(i * 5 + Math.floor(i / 8) * 3) % 12} />
      ))}
    </div>
  );
}
const info = {
  Help: "This is a local design preview. Enter any ten digits, then use 123456. No SMS will be sent. Payments and streaming are simulated.",
  Privacy:
    "Demo only. Use fictional details. Your phone number stays in memory. No personal information is sent to a server.",
  Terms:
    "This prototype is for design review. The titles and prices are illustrative. There are no real subscriptions or charges.",
};
function Dialog({ close, children }) {
  return (
    <div className="overlay" onClick={close}>
      <section
        className="card"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <button aria-label="Close" className="close" onClick={close}>
          <X />
        </button>
        {children}
      </section>
    </div>
  );
}
function Player({ n, close, trailer, episode }) {
  const [playing, set] = useState(true),
    [time, tick] = useState(0),
    [silent, mute] = useState(false);
  useEffect(() => {
    if (!playing) return;
    let t = setInterval(() => tick((x) => Math.min(x + 1, 90)), 1000);
    return () => clearInterval(t);
  }, [playing]);
  return (
    <div className="player" style={{ "--art": n ? "none" : "url(/hero.png)" }}>
      {n > 0 && <Poster n={n} />}
      <header>
        <button onClick={close}>
          <ArrowLeft /> {titles[n]} ·{" "}
          {trailer
            ? "Trailer"
            : [episode, "18+ · Mature themes"].filter(Boolean).join(" · ")}
        </button>
        <small>Playback preview</small>
      </header>
      <small className="water">MK · 78AB</small>
      <footer>
        <input
          aria-label="Seek"
          type="range"
          min="0"
          max="90"
          value={time}
          onChange={(e) => tick(+e.target.value)}
        />
        <div className="line">
          <button
            aria-label="Play or pause"
            onClick={() => {
              if (time === 90) {
                tick(0);
                set(true);
              } else set(!playing);
            }}
          >
            {playing && time < 90 ? <Pause /> : <Play />}
          </button>
          <button aria-label="Sound" onClick={() => mute(!silent)}>
            {silent ? <VolumeX /> : <Volume2 />}
          </button>
          0{Math.floor(time / 60)}:{String(time % 60).padStart(2, "0")} / 01:30
          <button
            aria-label="Fullscreen"
            className="end"
            onClick={() =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen?.()
            }
          >
            <Maximize />
          </button>
        </div>
      </footer>
    </div>
  );
}
export function App() {
  const [page, P] = useState(location.hash.slice(1) || "login"),
    [phone, F] = useState(""),
    [otp, O] = useState(""),
    [modal, M] = useState(""),
    [err, E] = useState(""),
    [selected, B] = useState(null),
    [receipt, setReceipt] = useState(null),
    [auto, A] = useState(false),
    [adult, C] = useState(false),
    [filter, T] = useState("Home"),
    [query, Q] = useState(""),
    [list, L] = useState([]),
    [pick, N] = useState(0),
    [player, V] = useState(false),
    [episode, setEpisode] = useState("");
  useEffect(() => {
    function sync() {
      C(false);
      P(location.hash.slice(1) || "login");
      M("");
      V(false);
      E("");
      window.scrollTo(0, 0);
    }
    function key(e) {
      if (e.key === "Escape") {
        M("");
        V(false);
      }
    }
    window.addEventListener("hashchange", sync);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const { plans: allPlans } = usePlans();
  const plans = allPlans.filter((p) => !p.archived);
  const plan =
    plans.find((p) => p.id === selected) ||
    plans.find((p) => p.hot) ||
    plans[0];
  const terms = JSON.stringify([
    plan.id,
    plan.price,
    plan.days,
    plan.mode,
    plan.name,
    auto,
  ]);
  useEffect(() => {
    C(false);
    if (selected && selected !== plan.id) {
      B(null);
      if (page === "checkout") go("plans");
    }
  }, [terms, selected, page]);
  if (page === "admin" || page === "admin/plans")
    return (
      <Admin
        {...{
          titles,
          kinds,
          logo,
          Poster,
          Dialog,
          initialTab: page === "admin/plans" ? 3 : 0,
        }}
      />
    );
  const login = page === "login",
    verify = page === "otp",
    home = page === "home",
    checkout = page === "checkout";
  const name = receipt?.name ?? plan.name;
  const renewal = plan.mode === "Both" ? auto : plan.mode === "Auto-renew";
  function signOut() {
    F("");
    O("");
    C(false);
    L([]);
    T("Home");
    B(null);
    A(false);
    setReceipt(null);
    go("login");
  }
  const save = () =>
    L(list.includes(pick) ? list.filter((n) => n !== pick) : [...list, pick]);
  const select = (i) => {
    N(i);
    M("details");
  };
  const statuses = JSON.parse(localStorage.statuses || "{}");
  const published = (i) =>
    (statuses[i] || (i === 9 || i === 10 ? "Draft" : "Published")) ===
    "Published";
  const row = (label, source) => {
    let items = source.filter(published);
    return (
      <section className="shelf" key={label}>
        <h2>{label}</h2>
        <div className="rail">
          {items.map((i) => (
            <button aria-label={titles[i]} key={i} onClick={() => select(i)}>
              <Poster n={i} />
            </button>
          ))}
        </div>
        {!items.length && <p>No titles here yet. Try another selection.</p>}
      </section>
    );
  };
  const prefs = JSON.parse(localStorage.getItem("matka-account") || "{}");
  const recent = (prefs.history || starterHistory)
    .map((entry) => titles.indexOf(entry.title))
    .filter((i) => i >= 0 && published(i) && i !== 2);
  const deck = JSON.parse(localStorage.getItem("matka-sections") || "null") || [
    "New releases",
    "Trending now",
    "Short films",
  ];
  const shelves = {
    "New releases": [1, 2, 3, 4, 5, 6, 7, 8],
    "Trending now": [7, 8, 0, 11, 9, 10, 6, 3],
    "Short films": [2, 5, 8, 11],
  };
  return (
    <>
      {home ? (
        <main className="home">
          <header>
            {logo}
            <nav>
              {["Home", ...kinds, "My List"].map((x) => (
                <button
                  key={x}
                  className={filter === x ? "active" : ""}
                  onClick={() => {
                    T(x);
                    Q("");
                  }}
                >
                  {x}
                </button>
              ))}
            </nav>
            <button aria-label="Search" onClick={() => T("Search")}>
              <Search />
            </button>
            <button
              aria-label="Account"
              className="avatar"
              onClick={() => M("Account")}
            >
              <UserRound />
            </button>
          </header>
          {filter === "Home" ? (
            <>
              {published(0) ? (
                <section className="hero">
                  <div>
                    <strong>MATKA ORIGINAL</strong>
                    <h1>Raat Rani</h1>
                    <span>2026　·　18+　·　Hindi　·　Mystery</span>
                    <p>
                      A missing letter brings Meera back to the mansion she left
                      behind, where every room hides a different truth.
                    </p>
                    <div className="line">
                      <button
                        className="primary"
                        onClick={() => {
                          N(0);
                          setEpisode("S1 E1");
                          V(true);
                        }}
                      >
                        <Play fill="currentColor" /> Play now
                      </button>
                      <button className="glass" onClick={() => select(0)}>
                        Details <ChevronRight />
                      </button>
                    </div>
                  </div>
                </section>
              ) : (
                <div className="results" />
              )}
              {prefs.showContinueWatching !== false &&
                recent.length > 0 &&
                row("Continue Watching", recent)}
              {deck.map((x) => row(x, shelves[x]))}
              {prefs.personalization !== false &&
                prefs.historyMode !== "history-and-recommendations" &&
                row("For you", [6, 3, 5, 11, 1, 0])}
            </>
          ) : (
            <div className="results">
              {filter === "Search" && (
                <input
                  autoFocus
                  placeholder="Search titles"
                  value={query}
                  onChange={(e) => Q(e.target.value)}
                />
              )}
              {row(
                filter,
                titles
                  .map((_, i) => i)
                  .filter((i) =>
                    filter === "Search"
                      ? titles[i].toLowerCase().includes(query.toLowerCase())
                      : filter === "My List"
                        ? list.includes(i)
                        : kinds[i % 3] === filter,
                  ),
              )}
            </div>
          )}
        </main>
      ) : checkout || page === "plans" ? (
        <Pricing
          logo={logo}
          plans={plans}
          plan={plan}
          select={B}
          billing={checkout}
          auto={renewal}
          renew={A}
          adult={adult}
          confirm={C}
          go={(target) => {
            if (target === "home")
              setReceipt({ name: plan.name, auto: renewal });
            if (target === "checkout") B(plan.id);
            go(target);
          }}
          modal={M}
          trailer={() => {
            N(0);
            V(true);
          }}
          exit={signOut}
        />
      ) : (
        <main className="gate">
          <Wall />
          <header>
            {logo}
            <button className="help" onClick={() => M("Help")}>
              <CircleHelp size={17} />
              Need help?
            </button>
          </header>

          <form
            className="card login"
            onSubmit={(e) => {
              e.preventDefault();
              if (login) {
                if (phone.length !== 10)
                  return E("Enter a 10-digit mobile number.");
                O("");
                go("otp");
              } else if (otp === "123456") go("plans");
              else E("Use 123456 for this preview.");
            }}
          >
            {verify ? (
              <>
                <button
                  className="back"
                  aria-label="Change phone number"
                  type="button"
                  onClick={() => go("login")}
                >
                  <ArrowLeft />
                </button>
                <h1>Enter your code</h1>
                <p>
                  For +91 ••••••{phone.slice(-4)} · Demo code <b>123456</b>
                </p>
              </>
            ) : (
              <>
                <div className="eyebrow">MATKA ORIGINALS</div>
                <h1>
                  Stories worth
                  <br />
                  <em>staying up for.</em>
                </h1>
                <p>Exclusive series, movies & short films.</p>
              </>
            )}
            <label htmlFor="entry">
              {verify ? "Verification code" : "Mobile number"}
            </label>
            <div className="field">
              {login && (
                <span>
                  <i /> +91
                </span>
              )}
              <input
                id="entry"
                type="tel"
                inputMode="numeric"
                autoComplete="off"
                placeholder={verify ? "6-digit code" : "Enter mobile number"}
                value={verify ? otp : phone}
                onChange={(e) => {
                  E("");
                  (verify ? O : F)(
                    e.target.value.replace(/\D/g, "").slice(0, verify ? 6 : 10),
                  );
                }}
              />
            </div>
            {err && <small role="alert">{err}</small>}
            <button className="primary">
              {verify ? "Verify & continue" : "Watch Now"}{" "}
              <ArrowRight size={20} />
            </button>
            <small>
              <ShieldCheck size={15} />{" "}
              {verify
                ? "Preview only · No SMS sent"
                : "We’ll send a one-time code to verify your number"}
            </small>
          </form>
          <footer>
            <span>© 2026 Matka OTT</span>
            <div>
              <button onClick={() => M("Terms")}>Terms of Use</button>
              <button onClick={() => M("Privacy")}>Privacy Policy</button>
            </div>
          </footer>
        </main>
      )}
      {modal && (
        <Dialog close={() => M("")}>
          {modal === "details" ? (
            <TitleDetails
              index={pick}
              title={titles[pick]}
              format={kinds[pick % 3]}
              poster={<Poster n={pick} />}
              saved={list.includes(pick)}
              onSave={save}
              play={(code) => {
                setEpisode(code);
                V(true);
              }}
            />
          ) : modal === "Account" ? (
            <Account
              name={name}
              auto={receipt?.auto ?? renewal}
              onChangePlan={() => go("plans")}
              onSignOut={signOut}
              close={() => M("")}
            />
          ) : (
            <>
              <h2>{modal}</h2>
              <p>{info[modal]}</p>
            </>
          )}
        </Dialog>
      )}
      {player && (
        <Player
          n={pick}
          trailer={!home}
          episode={episode}
          close={() => {
            V(false);
            if (document.fullscreenElement) document.exitFullscreen();
          }}
        />
      )}
    </>
  );
}

import { Admin } from "./Admin.jsx";
