import Account, { preferencesStorageKey, starterHistory } from "./Account";
import DeviceAdmission from "./DeviceAdmission";
import TitleDetails from "./TitleDetails";
import { usePlans } from "./plans";
import Pricing from "./Pricing";
import {
  beginPaymentByKey,
  DEMO_SESSION_KEY,
  DIRECT_DEMO_ACCOUNT_KEY,
  deriveAccountKey,
  getPaymentByKey,
  normalizePhone,
  PAYMENT_STATUS,
  resolvePendingByKey,
} from "./payment";
import {
  DEVICE_ADMISSION_MODE_KEY,
  admitDevice,
  getDevices,
  DEVICE_STORAGE_KEY,
  demoIncomingDevices,
} from "./devices";
import { usePublication } from "./publication";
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
function Dialog({ close, children, labelledBy }) {
  return (
    <div className="overlay" onClick={close}>
      <section
        className="card"
        role="dialog"
        aria-labelledby={labelledBy}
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
  const [reference] = useState(() =>
    crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0").toUpperCase(),
  );
  const [captions, showCaptions] = useState(false);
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
      <small className="water" style={{ right: time % 30 < 15 ? "8%" : "18%" }}>
        MK · {reference}
      </small>
      {captions && (
        <span className="preview-caption">[Music fades]<br />The last train is leaving.</span>
      )}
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
          <button aria-label="Captions" aria-pressed={captions} onClick={() => showCaptions(!captions)}>
            CC
          </button>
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
function viewerRoute() {
  if (sessionStorage.getItem(DEVICE_ADMISSION_MODE_KEY))
    return "device-admission";
  const route = location.hash.slice(1) || "login";
  return route === "device-admission" ? "login" : route;
}
export function App() {
  const { isPublished: published } = usePublication(titles.length);
  const initialAccount = sessionStorage.getItem(DEMO_SESSION_KEY) || "";
  const initialPayment = getPaymentByKey(initialAccount);
  const [page, P] = useState(viewerRoute),
    [phone, F] = useState(""),
    [accountId, setAccountId] = useState(initialAccount),
    [deviceMode, setDeviceMode] = useState(
      () => sessionStorage.getItem(DEVICE_ADMISSION_MODE_KEY) || "new",
    ),
    [otp, O] = useState(""),
    [modal, M] = useState(""),
    [err, E] = useState(""),
    [selected, B] = useState(null),
    [payment, setPayment] = useState(initialPayment),
    [receipt, setReceipt] = useState(
      initialPayment?.status === PAYMENT_STATUS.confirmed
        ? { name: initialPayment.offer.name, auto: initialPayment.auto }
        : null,
    ),
    [outcome, setOutcome] = useState(PAYMENT_STATUS.confirmed),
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
      P(viewerRoute());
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
  useEffect(() => {
    if (!accountId && ["plans", "checkout"].includes(page)) {
      sessionStorage.setItem(DEMO_SESSION_KEY, DIRECT_DEMO_ACCOUNT_KEY);
      setAccountId(DIRECT_DEMO_ACCOUNT_KEY);
      setPayment(getPaymentByKey(DIRECT_DEMO_ACCOUNT_KEY));
    }
  }, [accountId, page]);
  const plans = allPlans.filter((p) => !p.archived);
  const paymentPage =
    page === "payment/pending" ||
    page === "payment/failed" ||
    page === "payment/success";
  const recovering =
    payment &&
    (payment.status === PAYMENT_STATUS.pending ||
      payment.status === PAYMENT_STATUS.failed) &&
    (page === "payment/retry" || paymentPage);
  const plan = recovering
    ? payment.offer
    : plans.find((p) => p.id === selected) ||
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
  useEffect(() => {
    function syncPayment() {
      if (!accountId) return;
      setPayment(getPaymentByKey(accountId));
    }
    window.addEventListener("storage", syncPayment);
    return () => window.removeEventListener("storage", syncPayment);
  }, [accountId]);
  useEffect(() => {
    if (!payment) {
      if (paymentPage || page === "payment/retry") go("plans");
      return;
    }
    const target =
      payment.status === PAYMENT_STATUS.confirmed
        ? "payment/success"
        : `payment/${payment.status}`;
    // Never leave a pending attempt on a checkout route, even when the route
    // was restored from a stale bookmark or another tab changed the account.
    const unfinished =
      payment.status === "pending" || payment.status === "failed";
    if (unfinished && ["checkout", "plans", "home"].includes(page)) {
      go(target);
    } else if (page === "payment/retry" && payment.status !== "failed") {
      go(target);
    } else if (paymentPage && page !== target) {
      go(target);
    }
  }, [payment?.status, page, paymentPage]);
  useEffect(() => {
    const id = sessionStorage.getItem("matka:current-device");
    if (!id || !accountId || sessionStorage.getItem(DEVICE_ADMISSION_MODE_KEY)) return;
    function checkDevice(event) {
      if (event?.key && event.key !== DEVICE_STORAGE_KEY) return;
      if (!getDevices(accountId).some(device => device.id === id)) signOut();
    }
    checkDevice();
    window.addEventListener("storage", checkDevice);
    window.addEventListener("focus", checkDevice);
    return () => {
      window.removeEventListener("storage", checkDevice);
      window.removeEventListener("focus", checkDevice);
    };
  }, [accountId, page]);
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
    checkout = page === "checkout" || page === "payment/retry",
    deviceAdmission = page === "device-admission";
  const name = receipt?.name ?? plan.name;
  const renewal = recovering
    ? payment.auto
    : plan.mode === "Both"
      ? auto
      : plan.mode === "Auto-renew";
  function signOut() {
    F("");
    O("");
    C(false);
    L([]);
    T("Home");
    B(null);
    A(false);
    setReceipt(null);
    setPayment(null);
    setAccountId("");
    sessionStorage.removeItem("matka:current-device");
    sessionStorage.removeItem(DEMO_SESSION_KEY);
    sessionStorage.removeItem(DEVICE_ADMISSION_MODE_KEY);
    go("login");
  }
  function cancelDeviceAdmission() {
    setAccountId("");
    setPayment(null);
    setReceipt(null);
    sessionStorage.removeItem("matka:current-device");
    sessionStorage.removeItem(DEMO_SESSION_KEY);
    sessionStorage.removeItem(DEVICE_ADMISSION_MODE_KEY);
    go("login");
  }
  function continueAfterDeviceAdmission(key = accountId) {
    const saved = getPaymentByKey(key);
    setPayment(saved);
    sessionStorage.removeItem(DEVICE_ADMISSION_MODE_KEY);
    sessionStorage.setItem("matka:current-device", demoIncomingDevices[deviceMode].id);
    setReceipt(saved?.status === "confirmed" ? {name:saved.offer.name, auto:saved.auto} : null);
    const target = saved?.status === "confirmed" ? "home" : saved ? "payment/" + saved.status : "plans";
    P(target);
    go(target);
  }
  async function completePayment(nextOutcome) {
    // Direct design routes use a separate sandbox account so the outcome
    // selector remains testable without requiring OTP first.
    const key = accountId || DIRECT_DEMO_ACCOUNT_KEY;
    if (!accountId) {
      setAccountId(key);
      sessionStorage.setItem(DEMO_SESSION_KEY, key);
    }
    const next = await beginPaymentByKey(
      key,
      plan,
      renewal,
      nextOutcome,
      payment?.attempt || 0,
    );
    setPayment(next);
    if (next.status === PAYMENT_STATUS.confirmed) {
      setReceipt({ name: next.offer.name, auto: next.auto });
      go("payment/success");
    } else go(`payment/${next.status}`);
  }
  async function resolvePayment(nextOutcome) {
    if (!accountId || !payment) return;
    const next = await resolvePendingByKey(
      accountId,
      nextOutcome,
      payment.attempt,
    );
    setPayment(next);
    if (next?.status === PAYMENT_STATUS.confirmed) {
      setReceipt({ name: next.offer.name, auto: next.auto });
      go("payment/success");
    } else if (next?.status === PAYMENT_STATUS.failed) go("payment/failed");
  }
  function retryPayment() {
    if (!payment?.offer) return;
    B(payment.offer.id);
    A(payment.auto);
    C(false);
    setOutcome(PAYMENT_STATUS.confirmed);
    go("payment/retry");
  }
  const save = () =>
    L(list.includes(pick) ? list.filter((n) => n !== pick) : [...list, pick]);
  const select = (i) => {
    N(i);
    M("details");
  };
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
  const prefs = JSON.parse(
    localStorage.getItem(
      preferencesStorageKey(
        accountId === DIRECT_DEMO_ACCOUNT_KEY ? "" : accountId,
      ),
    ) || "{}",
  );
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
      ) : deviceAdmission ? (
        <main className="gate device-admission-gate">
          <Wall />
          <header>{logo}</header>
          <section className="card device-admission-shell">
            <DeviceAdmission
              accountId={accountId}
              mode={deviceMode}
              onCancel={cancelDeviceAdmission}
              onAdmitted={() => continueAfterDeviceAdmission()}
            />
          </section>
        </main>
      ) : checkout || page === "plans" || paymentPage ? (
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
              setReceipt(
                payment?.status === PAYMENT_STATUS.confirmed
                  ? { name: payment.offer.name, auto: payment.auto }
                  : { name: plan.name, auto: renewal },
              );
            if (target === "checkout") B(plan.id);
            go(target);
          }}
          modal={M}
          trailer={() => {
            N(0);
            V(true);
          }}
          exit={signOut}
          outcome={outcome}
          setOutcome={setOutcome}
          paymentStatus={paymentPage ? payment?.status : undefined}
          payment={payment}
          retry={retryPayment}
          resolvePending={resolvePayment}
          pay={completePayment}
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
            onSubmit={async (e) => {
              e.preventDefault();
              if (login) {
                if (phone.length !== 10)
                  return E("Enter a 10-digit mobile number.");
                O("");
                go("otp");
              } else if (otp === "123456" && phone.length === 10) {
                const normalized = normalizePhone(phone);
                F(normalized);
                const key = await deriveAccountKey(normalized);
                setAccountId(key);
                sessionStorage.setItem(DEMO_SESSION_KEY, key);
                const admission = admitDevice(
                  key,
                  demoIncomingDevices[deviceMode],
                );
                if (admission.ok) continueAfterDeviceAdmission(key);
                else {
                  sessionStorage.setItem(DEVICE_ADMISSION_MODE_KEY, deviceMode);
                  go("device-admission");
                }
              } else E("Use 123456 for this preview.");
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
            {verify && (
              <fieldset className="device-mode" aria-label="Demo device mode">
                <legend>Demo sign-in device</legend>
                <label>
                  <input
                    type="radio"
                    name="device-mode"
                    value="new"
                    checked={deviceMode === "new"}
                    onChange={() => setDeviceMode("new")}
                  />
                  Chrome on Windows
                </label>
                <label>
                  <input
                    type="radio"
                    name="device-mode"
                    value="third"
                    checked={deviceMode === "third"}
                    onChange={() => setDeviceMode("third")}
                  />
                  Third device (test limit)
                </label>
              </fieldset>
            )}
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
        <Dialog
          close={() => M("")}
          labelledBy={modal === "details" ? "title-dialog-heading" : undefined}
        >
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
              accountId={accountId === DIRECT_DEMO_ACCOUNT_KEY ? "" : accountId}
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
