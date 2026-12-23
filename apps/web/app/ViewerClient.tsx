"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./viewer.css";

type Stage = "login" | "otp" | "replace" | "plans" | "checkout" | "pending" | "failed" | "receipt" | "home";
type Device = { id: string; label: string; signedInAt: string; lastSeenAt?: string; current?: boolean };
type Session = {
  next: "home" | "plans";
  devices: Device[];
  paidThrough: string | null;
  pendingOrderId: string | null;
};
type Plan = {
  offerVersion: string;
  planId?: string;
  name?: string;
  durationDays?: number;
  amountMinor: number;
  originalMinor?: number;
  currency: string;
  billingMethod?: "PREPAID" | "RECURRING";
  hot?: boolean;
  eligible: boolean;
};
type Order = {
  orderId: string;
  status: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  amountMinor: number;
  currency: string;
  offerVersion?: string;
  paidThrough?: string | null;
};
type ErrorPayload = { error?: { code?: string; retryAfterSeconds?: number } };

const money = (minor: number, code = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(minor / 100);
const planKey = (plan: Plan) => `${plan.planId ?? plan.offerVersion}:${plan.billingMethod ?? "PREPAID"}`;

function Icon({ kind }: { kind: "play" | "arrow" | "lock" | "device" | "check" | "close" }) {
  const paths = {
    play: <path d="m9 6 9 6-9 6V6Z" />,
    arrow: <path d="M5 12h13m-6-6 6 6-6 6" />,
    lock: (
      <>
        <rect x="5" y="10" width="14" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </>
    ),
    device: (
      <>
        <rect x="4" y="3" width="16" height="14" rx="2" />
        <path d="M8 21h8m-4-4v4" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  } as const;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[kind]}
    </svg>
  );
}

function apiMessage(status: number, payload: ErrorPayload) {
  if (payload.error?.code === "RATE_LIMITED")
    return `Please wait ${payload.error.retryAfterSeconds ?? 30} seconds before trying again.`;
  if (payload.error?.code === "UNAVAILABLE")
    return "This service is briefly unavailable. Try again in a moment.";
  if (status === 403) return "That sign-in link has expired. Start again to continue.";
  return "Something went wrong. Check your details and try again.";
}

async function requestJson<T>(
  url: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T }> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  return {
    ok: response.ok,
    status: response.status,
    data: (await response.json().catch(() => ({}) as T)) as T,
  };
}

function Logo() {
  return (
    <div className="matkaLogo" role="img" aria-label="Matka OTT">
      <span className="matkaLogoMark">M</span>
      <span>
        MATKA<small>OTT</small>
      </span>
    </div>
  );
}
function Button({ children, className = "", ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`matkaButton ${className}`} {...props}>
      {children}
    </button>
  );
}

export default function ViewerApp({ isDevelopment }: { isDevelopment: boolean }) {
  const [stage, setStage] = useState<Stage>("login");
  const [phone, setPhone] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [retryIn, setRetryIn] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [replaceDevices, setReplaceDevices] = useState<Device[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [quote, setQuote] = useState<{ quoteId: string; amountMinor: number; currency: string } | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [orderId, setOrderId] = useState("");
  const [devices, setDevices] = useState<Device[]>([]);
  const [removeId, setRemoveId] = useState("");
  const [notice, setNotice] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const selected = useMemo(
    () => plans.find((plan) => planKey(plan) === selectedKey) ?? null,
    [plans, selectedKey],
  );

  const loadSession = useCallback(async () => {
    const result = await requestJson<Session | ErrorPayload>("/api/v1/session");
    if (!result.ok) return null;
    const next = result.data as Session;
    setSession(next);
    setDevices(next.devices ?? []);
    if (next.pendingOrderId) {
      setOrderId(next.pendingOrderId);
      setStage("pending");
    } else setStage(next.next);
    return next;
  }, []);

  const loadPlans = useCallback(async () => {
    const result = await requestJson<{ items?: Plan[] } | ErrorPayload>("/api/v1/plans?limit=20&offset=0");
    if (!result.ok) {
      setError(apiMessage(result.status, result.data as ErrorPayload));
      return [];
    }
    const items = (result.data as { items?: Plan[] }).items ?? [];
    setQuote(null);
    setPlans(items);
    setSelectedKey((current) =>
      items.some((item) => planKey(item) === current && item.eligible)
        ? current
        : planKey(
            items.find((item) => item.eligible && item.hot) ??
              items.find((item) => item.eligible) ?? {
                offerVersion: "",
                amountMinor: 0,
                currency: "INR",
                eligible: false,
              },
          ),
    );
    return items;
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);
  useEffect(() => {
    if (stage !== "plans") return;
    void loadPlans();
    const refresh = () => void loadPlans();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [stage, loadPlans]);
  useEffect(() => {
    if (retryIn <= 0) return;
    const timer = window.setInterval(() => setRetryIn((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [retryIn]);

  const pollOrder = useCallback(async (id: string) => {
    const result = await requestJson<Order | ErrorPayload>(`/api/v1/orders/${id}`);
    if (!result.ok) {
      if (result.status === 403) setStage("login");
      return;
    }
    const next = result.data as Order;
    setOrder(next);
    if (next.status === "PAID") {
      if (pollRef.current) clearInterval(pollRef.current);
      setStage("receipt");
    } else if (next.status === "FAILED") {
      if (pollRef.current) clearInterval(pollRef.current);
      setStage("failed");
    }
  }, []);
  useEffect(() => {
    if (stage !== "pending" || !orderId) return;
    void pollOrder(orderId);
    pollRef.current = setInterval(() => void pollOrder(orderId), 3500);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [stage, orderId, pollOrder]);

  async function sendOtp(event: React.FormEvent) {
    event.preventDefault();
    const digits = phone.replace(/\D/g, "");
    if (digits.length !== 10) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    setBusy(true);
    setError("");
    const result = await requestJson<{ challengeId?: string; retryAfterSeconds?: number } & ErrorPayload>(
      "/api/v1/otp/challenges",
      { method: "POST", body: JSON.stringify({ phone: `+91${digits}` }) },
    );
    setBusy(false);
    if (!result.ok || !result.data.challengeId) {
      setError(apiMessage(result.status, result.data));
      return;
    }
    setChallengeId(result.data.challengeId);
    setRetryIn(result.data.retryAfterSeconds ?? 30);
    setOtp("");
    setStage("otp");
  }
  async function verifyOtp(event: React.FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      setError("Enter the 6-digit code.");
      return;
    }
    setBusy(true);
    setError("");
    const result = await requestJson<{ next?: Stage; devices?: Device[] } & ErrorPayload>(
      "/api/v1/otp/verify",
      { method: "POST", body: JSON.stringify({ challengeId, code: otp }) },
    );
    setBusy(false);
    if (!result.ok || !result.data.next) {
      setError(apiMessage(result.status, result.data));
      return;
    }
    if (result.data.next === "replace") {
      setReplaceDevices(result.data.devices ?? []);
      setStage("replace");
      return;
    }
    await loadSession();
  }
  async function resendOtp() {
    if (retryIn > 0) return;
    setBusy(true);
    setError("");
    const result = await requestJson<{ challengeId?: string; retryAfterSeconds?: number } & ErrorPayload>(
      "/api/v1/otp/challenges",
      { method: "POST", body: JSON.stringify({ phone: `+91${phone.replace(/\D/g, "")}` }) },
    );
    setBusy(false);
    if (!result.ok || !result.data.challengeId) {
      setError(apiMessage(result.status, result.data));
      return;
    }
    setChallengeId(result.data.challengeId);
    setRetryIn(result.data.retryAfterSeconds ?? 30);
    setOtp("");
    setNotice("A new code is on its way.");
  }
  async function replaceDevice() {
    if (!removeId) return;
    setBusy(true);
    setError("");
    const result = await requestJson<Session | ErrorPayload>("/api/v1/devices/replace", {
      method: "POST",
      body: JSON.stringify({ deviceId: removeId }),
    });
    setBusy(false);
    if (!result.ok) {
      setError(apiMessage(result.status, result.data as ErrorPayload));
      return;
    }
    await loadSession();
  }
  async function beginCheckout() {
    if (!selected) return;
    setBusy(true);
    setError("");
    const latest = await loadPlans();
    const current = latest.find((plan) => plan.offerVersion === selected.offerVersion);
    if (!current?.eligible) {
      setBusy(false);
      setError("This offer is no longer available. Choose another plan.");
      return;
    }
    setQuote(null);
    setAgeConfirmed(false);
    setStage("checkout");
    setBusy(false);
  }
  async function createOrder() {
    if (!selected || !ageConfirmed) return;
    setBusy(true);
    setError("");
    const quoteResponse = await requestJson<
      { quoteId?: string; amountMinor?: number; currency?: string } & ErrorPayload
    >("/api/v1/quotes", { method: "POST", body: JSON.stringify({ offerId: selected.offerVersion }) });
    if (!quoteResponse.ok || !quoteResponse.data.quoteId) {
      setBusy(false);
      setStage("plans");
      setAgeConfirmed(false);
      setError("Please review the current plans before trying again.");
      return;
    }
    setQuote({
      quoteId: quoteResponse.data.quoteId,
      amountMinor: quoteResponse.data.amountMinor ?? selected.amountMinor,
      currency: quoteResponse.data.currency ?? selected.currency,
    });
    const declaration = await requestJson<{ declarationId?: string } & ErrorPayload>(
      "/api/v1/age-declarations",
      { method: "POST", body: JSON.stringify({ copyVersion: "age-v1", declared: true }) },
    );
    if (!declaration.ok || !declaration.data.declarationId) {
      setBusy(false);
      setError(apiMessage(declaration.status, declaration.data));
      return;
    }
    const requestKey = window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const orderResponse = await requestJson<Order | ErrorPayload>("/api/v1/orders", {
      method: "POST",
      body: JSON.stringify({
        offerId: selected.offerVersion,
        quoteId: quoteResponse.data.quoteId,
        ageDeclarationId: declaration.data.declarationId,
        requestKey,
      }),
    });
    setBusy(false);
    if (!orderResponse.ok) {
      setError(apiMessage(orderResponse.status, orderResponse.data as ErrorPayload));
      return;
    }
    const created = orderResponse.data as Order;
    setOrder(created);
    setOrderId(created.orderId);
    if (created.status === "PAID") setStage("receipt");
    else if (created.status === "FAILED") setStage("failed");
    else setStage("pending");
  }
  async function removeDevice() {
    if (!removeId) return;
    setBusy(true);
    setError("");
    const result = await requestJson<{ devices?: Device[] } & ErrorPayload>("/api/v1/devices/remove", {
      method: "POST",
      body: JSON.stringify({ deviceId: removeId }),
    });
    setBusy(false);
    if (!result.ok) {
      setError(apiMessage(result.status, result.data));
      return;
    }
    setDevices(result.data.devices ?? devices.filter((device) => device.id !== removeId));
    setRemoveId("");
    setNotice("Device removed. It can no longer watch on this account.");
  }
  async function logout() {
    await requestJson("/api/v1/logout", { method: "POST" });
    setSession(null);
    setDevices([]);
    setPlans([]);
    setSelectedKey("");
    setStage("login");
    setPhone("");
    setOtp("");
    setNotice("");
  }
  const phoneLabel = `+91 ${phone.replace(/\D/g, "") || "••••••••••"}`;

  const viewerClass = isDevelopment ? "matkaViewer matkaDevelopment" : "matkaViewer";
  if (stage === "login" || stage === "otp" || stage === "replace")
    return (
      <div className={`${viewerClass} matkaGate`}>
        <div className="matkaBackdrop" aria-hidden="true" />
        <header className="matkaTopbar">
          <Logo />
          <span className="matkaTopNote">India · Streaming for grown-up stories</span>
        </header>
        <main className="matkaGateMain">
          {stage === "login" && (
            <section className="matkaAuthCard">
              <p className="matkaKicker">Your night, your story</p>
              <h2>
                Stories worth
                <br />
                <em>staying up for.</em>
              </h2>
              <p className="matkaLead">Sign in to watch Matka originals, films and series made for adults.</p>
              <form onSubmit={sendOtp}>
                <label htmlFor="phone">Mobile number</label>
                <div className="matkaInputGroup">
                  <span>+91</span>
                  <input
                    id="phone"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={10}
                    value={phone}
                    onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                    placeholder="10-digit mobile number"
                  />
                </div>
                <Button className="matkaPrimary" disabled={busy}>
                  {busy ? (
                    "Sending code…"
                  ) : (
                    <>
                      Watch now <Icon kind="arrow" />
                    </>
                  )}
                </Button>
              </form>
              <p className="matkaFineprint">
                <span className="matkaFineIcon">
                  <Icon kind="lock" />
                </span>{" "}
                We’ll send a one-time code. No password needed.
              </p>
              {error && (
                <p className="matkaError" role="alert">
                  {error}
                </p>
              )}
              {isDevelopment && (
                <p className="matkaDevNote">Development mode · OTP delivery is simulated by the server.</p>
              )}
            </section>
          )}
          {stage === "otp" && (
            <section className="matkaAuthCard">
              <button
                className="matkaBack"
                type="button"
                onClick={() => {
                  setStage("login");
                  setError("");
                }}
              >
                ← Change number
              </button>
              <p className="matkaKicker">Check your phone</p>
              <h2>
                Enter your
                <br />
                <em>six-digit code.</em>
              </h2>
              <p className="matkaLead">
                We sent a code to <strong>{phoneLabel}</strong>.
              </p>
              <form onSubmit={verifyOtp}>
                <label htmlFor="otp">One-time code</label>
                <input
                  className="matkaOtpInput"
                  id="otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                />
                <Button className="matkaPrimary" disabled={busy}>
                  {busy ? (
                    "Checking…"
                  ) : (
                    <>
                      Continue <Icon kind="arrow" />
                    </>
                  )}
                </Button>
              </form>
              <div className="matkaOtpLinks">
                <button type="button" onClick={resendOtp} disabled={retryIn > 0 || busy}>
                  {retryIn > 0 ? `Resend in ${retryIn}s` : "Resend code"}
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    setStage("login");
                    setError("");
                  }}
                >
                  Edit number
                </button>
              </div>
              {notice && (
                <p className="matkaSuccess" role="status">
                  {notice}
                </p>
              )}
              {error && (
                <p className="matkaError" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}
          {stage === "replace" && (
            <section className="matkaAuthCard matkaReplaceCard">
              <p className="matkaKicker">One more step</p>
              <h2>
                Make room for
                <br />
                <em>this device.</em>
              </h2>
              <p className="matkaLead">
                Matka allows two signed-in devices. Sign out one before continuing here.
              </p>
              <div className="matkaDeviceChoices">
                {replaceDevices.map((device) => (
                  <label
                    className={`matkaDeviceChoice ${removeId === device.id ? "isSelected" : ""}`}
                    key={device.id}
                  >
                    <input
                      type="radio"
                      name="replace-device"
                      checked={removeId === device.id}
                      onChange={() => setRemoveId(device.id)}
                    />
                    <span className="matkaDeviceGlyph">
                      <Icon kind="device" />
                    </span>
                    <span>
                      <strong>{device.label}</strong>
                      <small>
                        Signed in{" "}
                        {new Date(device.signedInAt).toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                        })}
                      </small>
                    </span>
                    {removeId === device.id && (
                      <span className="matkaCheck">
                        <Icon kind="check" />
                      </span>
                    )}
                  </label>
                ))}
              </div>
              <p className="matkaCallout">
                The selected device will be signed out. Its account data stays safe.
              </p>
              <div className="matkaActionRow">
                <Button className="matkaQuiet" type="button" onClick={() => setStage("login")}>
                  Cancel
                </Button>
                <Button
                  className="matkaPrimary"
                  type="button"
                  disabled={!removeId || busy}
                  onClick={replaceDevice}
                >
                  {busy ? "Updating…" : "Continue"}
                </Button>
              </div>
              {error && (
                <p className="matkaError" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}
        </main>
        <footer className="matkaFooter">
          <span>© Matka OTT</span>
          <span>Help · Privacy · Terms</span>
        </footer>
      </div>
    );

  if (stage === "plans" || stage === "checkout") {
    const checkout = stage === "checkout";
    return (
      <div className={`${viewerClass} matkaApp`}>
        <header className="matkaAppbar">
          <Logo />
          <div className="matkaAppbarRight">
            <span className="matkaSecure">
              <Icon kind="lock" /> Secure checkout
            </span>
            <button type="button" className="matkaAvatar" onClick={logout} aria-label="Sign out">
              {phone.replace(/\D/g, "").slice(-2) || "M"}
            </button>
          </div>
        </header>
        <main className="matkaPlansMain">
          <div className="matkaSectionIntro">
            <p className="matkaKicker">{checkout ? "Review your plan" : "Choose your access"}</p>
            <h2>{checkout ? "Ready when you are." : "Pick a plan. Press play."}</h2>
            <p>
              {checkout
                ? "Your access starts as soon as the payment is confirmed."
                : "All plans include the full Matka library and two signed-in devices."}
            </p>
          </div>
          {!checkout && (
            <div className="matkaPlanGrid">
              {plans.length === 0 && (
                <div className="matkaEmpty">
                  <h3>No plans are available right now.</h3>
                  <p>Please check again shortly.</p>
                  <Button className="matkaQuiet" onClick={() => void loadPlans()}>
                    Refresh plans
                  </Button>
                </div>
              )}
              {plans.map((plan) => (
                <button
                  type="button"
                  className={`matkaPlanCard ${planKey(plan) === selectedKey ? "isSelected" : ""} ${!plan.eligible ? "isDisabled" : ""}`}
                  key={plan.offerVersion}
                  disabled={!plan.eligible}
                  onClick={() => setSelectedKey(planKey(plan))}
                >
                  <span className="matkaPlanTop">
                    <span className="matkaPlanName">{plan.name ?? "Matka access"}</span>
                    {plan.hot && <span className="matkaHot">Most loved</span>}
                  </span>
                  <span className="matkaPlanPrice">{money(plan.amountMinor, plan.currency)}</span>
                  <span className="matkaPlanMeta">
                    {plan.durationDays ? `${plan.durationDays} days` : "Full library access"} ·{" "}
                    {plan.billingMethod === "RECURRING" ? "Auto-renew" : "Prepaid"}
                  </span>
                  {plan.originalMinor && plan.originalMinor > plan.amountMinor && (
                    <span className="matkaSavings">
                      Save {money(plan.originalMinor - plan.amountMinor, plan.currency)}
                    </span>
                  )}
                  {!plan.eligible && (
                    <span className="matkaUnavailable">Unavailable with your current access</span>
                  )}
                  <span className="matkaRadio" aria-hidden="true">
                    {planKey(plan) === selectedKey && <Icon kind="check" />}
                  </span>
                </button>
              ))}
            </div>
          )}
          {checkout && selected && (
            <section className="matkaCheckoutCard">
              <div className="matkaCheckoutOffer">
                <span className="matkaCheckoutArt" />
                <div>
                  <p className="matkaKicker">Selected plan</p>
                  <h3>{selected.name ?? "Matka access"}</h3>
                  <p>
                    {selected.durationDays ? `${selected.durationDays} days` : "Full library access"} ·{" "}
                    {selected.billingMethod === "RECURRING" ? "Auto-renewing" : "One-time prepaid"}
                  </p>
                </div>
                <strong>
                  {money(quote?.amountMinor ?? selected.amountMinor, quote?.currency ?? selected.currency)}
                </strong>
              </div>
              <label className="matkaAgeCheck">
                <input
                  type="checkbox"
                  checked={ageConfirmed}
                  onChange={(event) => setAgeConfirmed(event.target.checked)}
                />
                <span>I confirm that I am 18 years old or older.</span>
              </label>
              <p className="matkaTermsCopy">
                By continuing, you accept the plan terms and the{" "}
                {selected.billingMethod === "RECURRING"
                  ? "recurring renewal and cancellation terms"
                  : "prepaid access terms"}
                . You will see a receipt after payment confirmation.
              </p>
            </section>
          )}
          {checkout && !selected && (
            <div className="matkaEmpty">
              <h3>Select a plan to continue.</h3>
              <Button className="matkaQuiet" onClick={() => setStage("plans")}>
                Back to plans
              </Button>
            </div>
          )}
          {error && (
            <p className="matkaError matkaPageError" role="alert">
              {error}
            </p>
          )}
        </main>
        <div className="matkaStickyBar">
          <div>
            <small>
              {checkout ? "Total today" : selected ? `${selected.name ?? "Plan"} selected` : "Choose a plan"}
            </small>
            <strong>
              {selected
                ? money(quote?.amountMinor ?? selected.amountMinor, quote?.currency ?? selected.currency)
                : "—"}
            </strong>
          </div>
          <Button
            className="matkaPrimary"
            disabled={!selected || (checkout && !ageConfirmed) || busy}
            onClick={checkout ? createOrder : beginCheckout}
          >
            {busy ? "Securing your order…" : checkout ? "Continue to payment" : "Continue"}{" "}
            <Icon kind="arrow" />
          </Button>
        </div>
      </div>
    );
  }

  if (stage === "pending" || stage === "failed") {
    const failed = stage === "failed";
    return (
      <div className={`${viewerClass} matkaStatusPage`}>
        <header className="matkaAppbar">
          <Logo />
          <button className="matkaTextButton" type="button" onClick={logout}>
            Sign out
          </button>
        </header>
        <main className="matkaStatusCard">
          <span className={`matkaStatusIcon ${failed ? "isFailed" : ""}`}>{failed ? "!" : "…"}</span>
          <p className="matkaKicker">{failed ? "Payment not completed" : "Payment in progress"}</p>
          <h2>{failed ? "Your order needs another try." : "We’re confirming your payment."}</h2>
          <p>
            {failed
              ? "Nothing was added to your account. You can retry safely without being charged for this attempt."
              : "Keep this page open or come back later. We’ll never create a second order from a refresh."}
          </p>
          {order && (
            <div className="matkaOrderSummary">
              <span>Order reference</span>
              <strong>{order.orderId.slice(0, 8).toUpperCase()}</strong>
              <span>Amount</span>
              <strong>{money(order.amountMinor, order.currency)}</strong>
            </div>
          )}
          {failed ? (
            <div className="matkaActionRow">
              <Button className="matkaQuiet" onClick={() => setStage("plans")}>
                Choose another plan
              </Button>
              <Button
                className="matkaPrimary"
                onClick={() => {
                  setQuote(null);
                  setAgeConfirmed(false);
                  setStage("plans");
                }}
              >
                Retry payment <Icon kind="arrow" />
              </Button>
            </div>
          ) : (
            <p className="matkaPolling">
              <span className="matkaPulse" /> Checking for confirmation…
            </p>
          )}
          {error && (
            <p className="matkaError" role="alert">
              {error}
            </p>
          )}
        </main>
      </div>
    );
  }
  if (stage === "receipt")
    return (
      <div className={`${viewerClass} matkaStatusPage`}>
        <header className="matkaAppbar">
          <Logo />
          <button className="matkaTextButton" type="button" onClick={() => void loadSession()}>
            Skip to home
          </button>
        </header>
        <main className="matkaStatusCard">
          <span className="matkaStatusIcon isPaid">
            <Icon kind="check" />
          </span>
          <p className="matkaKicker">Payment confirmed</p>
          <h2>You’re all set.</h2>
          <p>Your Matka access is ready. Put your feet up and find your next story.</p>
          <div className="matkaReceipt">
            <span>
              <small>Plan</small>
              <strong>{selected?.name ?? "Matka access"}</strong>
            </span>
            <span>
              <small>Paid today</small>
              <strong>
                {order
                  ? money(order.amountMinor, order.currency)
                  : selected
                    ? money(selected.amountMinor, selected.currency)
                    : "—"}
              </strong>
            </span>
            <span>
              <small>Access through</small>
              <strong>
                {order?.paidThrough
                  ? new Date(order.paidThrough).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })
                  : "Active"}
              </strong>
            </span>
          </div>
          <Button
            className="matkaPrimary"
            onClick={() => {
              setStage("home");
              void loadSession();
            }}
          >
            Open Matka home <Icon kind="arrow" />
          </Button>
        </main>
      </div>
    );

  return (
    <div className={`${viewerClass} matkaHome`}>
      <header className="matkaHomebar">
        <Logo />
        <div className="matkaHomeActions">
          <button
            className="matkaTextButton"
            type="button"
            onClick={() => document.getElementById("matka-devices")?.scrollIntoView({ behavior: "smooth" })}
          >
            Manage devices
          </button>
          <button
            className="matkaAvatar"
            type="button"
            onClick={() => document.getElementById("matka-devices")?.scrollIntoView({ behavior: "smooth" })}
            aria-label="Manage devices"
          >
            {phone.replace(/\D/g, "").slice(-2) || "M"}
          </button>
        </div>
      </header>
      <main>
        <section className="matkaHero">
          <div className="matkaHeroCopy">
            <p className="matkaKicker">Now showing on Matka</p>
            <h2>
              Stay a little
              <br />
              <em>longer.</em>
            </h2>
            <p>Stories for the hours when the world gets quiet.</p>
            <div className="matkaHeroActions">
              <Button
                className="matkaPrimary"
                onClick={() => document.getElementById("matka-picks")?.scrollIntoView({ behavior: "smooth" })}
              >
                Browse picks <Icon kind="arrow" />
              </Button>
            </div>
          </div>
        </section>
        <section id="matka-picks" className="matkaShelf">
          <div className="matkaShelfHeading">
            <div>
              <p className="matkaKicker">Made for tonight</p>
              <h3>Editorial picks</h3>
            </div>
          </div>
          <div className="matkaPosterRail">
            {["Raat Rani", "The Last Train", "Baarish", "Aakhri Daav", "Mirage"].map((title, index) => (
              <div className="matkaPosterCard" key={title}>
                <span style={{ backgroundPosition: `${(index % 6) * 20}% ${index > 4 ? "100%" : "0%"}` }} />
                <strong>{title}</strong>
                <small>{index % 2 ? "Film" : "Series"} · 18+</small>
              </div>
            ))}
          </div>
        </section>
        <section className="matkaAccessPanel">
          <div>
            <p className="matkaKicker">Your access</p>
            <h3>Two devices, one account.</h3>
            <p>
              {session?.paidThrough
                ? `Active through ${new Date(session.paidThrough).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`
                : "Your access is active."}
            </p>
          </div>
          <button
            type="button"
            className="matkaGlass"
            onClick={() => document.getElementById("matka-devices")?.scrollIntoView({ behavior: "smooth" })}
          >
            Manage access
          </button>
        </section>
        <section id="matka-devices" className="matkaDevicesPanel">
          <div className="matkaShelfHeading">
            <div>
              <p className="matkaKicker">Signed-in devices</p>
              <h3>Manage your devices</h3>
            </div>
            <span className="matkaDeviceCount">{devices.length}/2 devices</span>
          </div>
          <p className="matkaPanelIntro">
            Remove a device if you no longer recognize it or need room for a new one.
          </p>
          <div className="matkaDeviceList">
            {devices.length === 0 && <p className="matkaPanelIntro">No device details are available yet.</p>}
            {devices.map((device) => (
              <div className="matkaHomeDevice" key={device.id}>
                <span className="matkaDeviceGlyph">
                  <Icon kind="device" />
                </span>
                <span>
                  <strong>{device.label}</strong>
                  <small>
                    {device.current ? "This device · " : "Last active · "}
                    {new Date(device.lastSeenAt ?? device.signedInAt).toLocaleString("en-IN", {
                      hour: "numeric",
                      minute: "2-digit",
                      day: "numeric",
                      month: "short",
                    })}
                  </small>
                </span>
                {device.current ? (
                  <span className="matkaCurrentTag">Current</span>
                ) : removeId === device.id ? (
                  <span className="matkaConfirmButtons">
                    <Button className="matkaDanger" onClick={removeDevice} disabled={busy}>
                      Remove
                    </Button>
                    <button type="button" className="matkaCancelButton" onClick={() => setRemoveId("")}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button type="button" className="matkaRemoveButton" onClick={() => setRemoveId(device.id)}>
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>
      {notice && (
        <div className="matkaToast" role="status">
          {notice}
          <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notice">
            <Icon kind="close" />
          </button>
        </div>
      )}
      <footer className="matkaHomeFooter">
        <span>© Matka OTT</span>
        <button type="button" onClick={logout}>
          Sign out
        </button>
      </footer>
    </div>
  );
}
