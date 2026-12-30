"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import "./viewer.css";
import Discovery from "./Discovery";
import Trailer from "./Trailer";
import { focusOnMount } from "./focus";
import { catalogue } from "./sample-catalogue";
import { featuredTrailerResponse, homeResponse, type FeaturedTrailer, type HomeResponse } from "@matka/contracts/v1";

type Stage = "login" | "otp" | "replace" | "plans" | "checkout" | "pending" | "failed" | "receipt" | "home";
const stageTitles: Record<Stage, string> = {
  login: "Sign in",
  otp: "Enter your code",
  replace: "Choose a device to sign out",
  plans: "Choose a plan",
  checkout: "Review your plan",
  pending: "Payment in progress",
  failed: "Payment not completed",
  receipt: "Payment confirmed",
  home: "",
};
// Each stage marks its heading with this, so focus and screen readers follow the viewer.
const stageHeading = { id: "matka-stage", tabIndex: -1 };
type Device = { id: string; label: string; signedInAt: string; lastSeenAt?: string; streaming?: boolean; current?: boolean };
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
  savingsMinor?: number;
  discountPercent?: number;
  currency: string;
  billingMethod?: "PREPAID" | "RECURRING";
  estimatedPaidThrough?: string | null;
  nextChargeAt?: string | null;
  hot?: boolean;
  eligible: boolean;
  eligibleFrom?: string | null;
};
type Order = {
  orderId: string;
  status: "PENDING" | "PAID" | "FAILED" | "REFUNDED";
  amountMinor: number;
  currency: string;
  offerVersion?: string;
  paidThrough?: string | null;
  nextChargeAt?: string | null;
};
type ErrorPayload = { error?: { code?: string; retryAfterSeconds?: number } };

const money = (minor: number, code = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    // Whole rupees stay short, but never ₹12.5 for ₹12.50.
    minimumFractionDigits: minor % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(minor / 100);
const indiaDate = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(new Date(value))
    : "—";
const planKey = (plan: Plan) => `${plan.planId ?? plan.offerVersion}:${plan.billingMethod ?? "PREPAID"}`;
type BillingMethod = NonNullable<Plan["billingMethod"]>;
const billingMethods: [BillingMethod, string][] = [
  ["PREPAID", "Prepaid"],
  ["RECURRING", "Auto-renew"],
];
const methodOf = (plan: Plan): BillingMethod => plan.billingMethod ?? "PREPAID";
const defaultPlan = (plans: Plan[]) =>
  plans.find((plan) => plan.eligible && plan.hot) ?? plans.find((plan) => plan.eligible);
const renewalTerms = (plan: Plan) =>
  plan.billingMethod === "RECURRING"
    ? `Renews at ${money(plan.amountMinor, plan.currency)}${plan.durationDays ? ` every ${plan.durationDays} days` : ""}.`
    : "One payment. No automatic renewal.";

type IconKind =
  | "play"
  | "arrow"
  | "lock"
  | "device"
  | "check"
  | "close"
  | "crown"
  | "film"
  | "sparkle"
  | "heart"
  | "clock"
  | "key"
  | "pin"
  | "moon";
function Icon({ kind }: { kind: IconKind }) {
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
    crown: <path d="m4 8 4 4 4-6 4 6 4-4-2 10H6L4 8Z" />,
    film: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M7 5v14M17 5v14M3 9h4m10 0h4M3 15h4m10 0h4" />
      </>
    ),
    sparkle: <path d="M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5m7 7L18 18M6 18l2.5-2.5m7-7L18 6" />,
    heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l3 2" />
      </>
    ),
    key: (
      <>
        <circle cx="8" cy="15" r="4" />
        <path d="m11 12 8-8m-3 3 2 2m-4 0 1.5 1.5" />
      </>
    ),
    pin: (
      <>
        <path d="M12 21s-6-5.7-6-11a6 6 0 0 1 12 0c0 5.3-6 11-6 11Z" />
        <circle cx="12" cy="10" r="2" />
      </>
    ),
    moon: <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" />,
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
  if (!status) return "Couldn’t connect. Check your connection and try again.";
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
  }).catch(() => null);
  if (!response) return { ok: false, status: 0, data: {} as T };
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
// Sliding tags on the sign-in screen. Each repeats what the product already promises elsewhere.
const tagRows: { kind: IconKind; label: string }[][] = [
  [
    { kind: "crown", label: "Matka originals" },
    { kind: "film", label: "Films and series" },
    { kind: "sparkle", label: "Grown-up stories" },
    { kind: "device", label: "Two devices, one account" },
    { kind: "lock", label: "Sign in with OTP" },
  ],
  [
    { kind: "moon", label: "Thrillers and mysteries" },
    { kind: "heart", label: "Romance and drama" },
    { kind: "clock", label: "Short films" },
    { kind: "key", label: "No password needed" },
    { kind: "pin", label: "Streaming in India" },
  ],
];
// Each track holds the tags three times, so it is wider than large screens, and a second
// track follows so the loop has no seam. Screen readers hear the tags once.
function TagStrip({ row, reverse = false }: { row: number; reverse?: boolean }) {
  const tags = tagRows[row];
  return (
    <div className={`matkaTags ${reverse ? "isReverse" : ""}`}>
      {[0, 1].map((track) => (
        <ul key={track} className="matkaTagTrack" aria-hidden={track === 1 || undefined}>
          {[0, 1, 2].flatMap((set) =>
            tags.map((tag) => (
              <li key={`${set}-${tag.label}`} aria-hidden={(track === 0 && set > 0) || undefined}>
                <Icon kind={tag.kind} />
                {tag.label}
              </li>
            )),
          )}
        </ul>
      ))}
    </div>
  );
}

// The development sign-in backdrop: tilted columns of the sample posters drifting in turn up and
// down. Each column repeats its set once so the loop has no seam.
const wallColumns = Array.from({ length: 16 }, (_, column) =>
  Array.from({ length: 7 }, (_, row) => (column * 5 + row * 7) % 12),
);
function PosterWall() {
  return (
    <div className="matkaWall">
      {wallColumns.map((posters, column) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: The wall is fixed decoration and never reorders.
        <div className="matkaWallColumn" key={column}>
          {[...posters, ...posters].map((poster, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: Posters repeat within a column by design.
              key={i}
              style={{ backgroundPosition: `${(poster % 6) * 20}% ${poster < 6 ? 0 : 100}%` }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function Button({ children, className = "", ...props }: React.ComponentProps<"button">) {
  return (
    <button className={`matkaButton ${className}`} {...props}>
      {children}
    </button>
  );
}

export default function ViewerApp({ isDevelopment }: { isDevelopment: boolean }) {
  const [generation, restart] = useState(0);
  const reset = useCallback(() => restart((value) => value + 1), []);
  return <ViewerSession key={generation} again={generation > 0} isDevelopment={isDevelopment} reset={reset} />;
}

// A new session must not inherit a prior viewer's receipt, devices or declaration.
type SessionProps = { again: boolean; isDevelopment: boolean; reset: () => void };
function ViewerSession({ again, isDevelopment, reset }: SessionProps) {
  const [stage, setStage] = useState<Stage>("login");
  const [phone, setPhone] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [otp, setOtp] = useState("");
  const [retryPhone, setRetryPhone] = useState("");
  const [retryIn, setRetryIn] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [replaceDevices, setReplaceDevices] = useState<Device[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  // The billing method stays chosen even when none of its plans can be bought.
  const [choice, setChoice] = useState<{ key: string; method?: BillingMethod }>({ key: "" });
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [quote, setQuote] = useState<{ quoteId: string; amountMinor: number; currency: string } | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [orderId, setOrderId] = useState("");
  const [devices, setDevices] = useState<Device[]>([]);
  const [home, setHome] = useState<HomeResponse | null>(null);
  const [trailer, setTrailer] = useState<FeaturedTrailer | null>(null);
  const [removeId, setRemoveId] = useState("");
  const [notice, setNotice] = useState("");
  const [still, setStill] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const selected = useMemo(
    () => plans.find((plan) => planKey(plan) === choice.key) ?? null,
    [plans, choice.key],
  );
  const method = choice.method ?? (plans[0] && methodOf(plans[0]));
  const offered = billingMethods.filter(([value]) => plans.some((plan) => methodOf(plan) === value));
  const shownPlans = plans.filter((plan) => methodOf(plan) === method);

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

  useEffect(() => {
    if (!session) return;
    let current = true;
    async function checkSession() {
      const response = await fetch("/api/v1/session", { cache: "no-store" }).catch(() => null);
      if (current && response?.status === 403) reset();
    }
    window.addEventListener("focus", checkSession);
    window.addEventListener("pageshow", checkSession);
    return () => {
      current = false;
      window.removeEventListener("focus", checkSession);
      window.removeEventListener("pageshow", checkSession);
    };
  }, [session, reset]);

  const loadPlans = useCallback(async () => {
    const items: Plan[] = [];
    for (let offset: number | null = 0; offset !== null; ) {
      type Page = { items?: Plan[]; page?: { nextOffset: number | null } };
      const result: { ok: boolean; status: number; data: Page | ErrorPayload } =
        await requestJson<Page | ErrorPayload>(`/api/v1/plans?limit=100&offset=${offset}`);
      if (!result.ok) {
        setError(apiMessage(result.status, result.data as ErrorPayload));
        return null;
      }
      const data = result.data as Page;
      items.push(...(data.items ?? []));
      offset = data.page?.nextOffset ?? null;
    }
    setQuote(null);
    setPlans(items);
    setChoice((current) => {
      if (items.some((item) => planKey(item) === current.key && item.eligible)) return current;
      const sameMethod = items.filter((item) => methodOf(item) === current.method);
      const next = defaultPlan(sameMethod.length ? sameMethod : items);
      if (next) return { key: planKey(next), method: methodOf(next) };
      return { key: "", method: sameMethod.length ? current.method : undefined };
    });
    return items;
  }, []);

  const homeRequest = useRef(0);
  const loadHome = useCallback(async () => {
    const request = ++homeRequest.current;
    const result = await requestJson<unknown>("/api/v1/home");
    if (request !== homeRequest.current) return;
    const parsed = homeResponse.safeParse(result.data);
    setHome(result.ok && parsed.success ? parsed.data : null);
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
    if (stage !== "plans") return;
    let current = true;
    // The trailer is optional, so a failure just leaves the plans on their own.
    void requestJson<unknown>("/api/v1/trailers").then((result) => {
      const response = featuredTrailerResponse.safeParse(result.data);
      if (current) setTrailer(result.ok && response.success ? response.data.trailer : null);
    });
    return () => {
      current = false;
    };
  }, [stage]);
  useEffect(() => {
    if (!isDevelopment || stage !== "home") return;
    void loadHome();
    window.addEventListener("focus", loadHome);
    return () => window.removeEventListener("focus", loadHome);
  }, [isDevelopment, stage, loadHome]);
  useEffect(() => {
    if (retryIn <= 0) return;
    const timer = window.setInterval(() => setRetryIn((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [retryIn]);

  const pollOrder = useCallback(
    async (id: string) => {
      const result = await requestJson<Order | ErrorPayload>(`/api/v1/orders/${id}`);
      if (!result.ok) {
        if (result.status === 403) reset();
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
    },
    [reset],
  );
  useEffect(() => {
    if (stage !== "pending" || !orderId) return;
    void pollOrder(orderId);
    pollRef.current = setInterval(() => void pollOrder(orderId), 3500);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [stage, orderId, pollOrder]);

  // The first stage is the page opening. The second is a restored session, or the code field,
  // which takes focus itself. After that the viewer has moved on, and focus goes with them.
  const stages = useRef(again ? 2 : 0);
  useEffect(() => {
    document.title = [stageTitles[stage], "Matka OTT"].filter(Boolean).join(" · ");
    if (++stages.current > 2) document.getElementById(stageHeading.id)?.focus();
  }, [stage]);
  useEffect(() => {
    if (stage === "otp") document.getElementById("otp")?.focus();
    if (stage === "login" && phone.length) document.getElementById("phone")?.focus();
  }, [stage, phone.length]);

  const waiting = retryPhone === phone && retryIn > 0;
  async function sendOtp() {
    if (busy || waiting) return;
    const digits = phone.replace(/\D/g, "");
    if (digits.length !== 10) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const result = await requestJson<{ challengeId?: string; retryAfterSeconds?: number } & ErrorPayload>(
      "/api/v1/otp/challenges",
      { method: "POST", body: JSON.stringify({ phone: `+91${digits}` }) },
    );
    setBusy(false);
    setRetryPhone(digits);
    if (!result.ok || !result.data.challengeId) {
      setRetryIn(result.data.error?.retryAfterSeconds ?? 0);
      setError(
        result.status === 503
          ? "We couldn’t send the code. Please try again."
          : apiMessage(result.status, result.data),
      );
      setOtp("");
      setChallengeId("");
      setStage("login");
      return;
    }
    if (stage === "otp") {
      setNotice("A new code is on its way.");
      document.getElementById("otp")?.focus();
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
    if (!latest) {
      setBusy(false);
      return;
    }
    const current = latest.find((plan) => planKey(plan) === planKey(selected));
    if (!current?.eligible || current.offerVersion !== selected.offerVersion) {
      setBusy(false);
      setError(
        current?.eligible
          ? "This plan has changed. Check the new details, then continue."
          : "This offer is no longer available. Choose another plan.",
      );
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
    if (quoteResponse.status === 403) {
      reset();
      return;
    }
    if (
      !quoteResponse.ok ||
      !quoteResponse.data.quoteId ||
      quoteResponse.data.amountMinor !== selected.amountMinor ||
      quoteResponse.data.currency !== selected.currency
    ) {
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
    if (declaration.status === 403) {
      reset();
      return;
    }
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
    if (orderResponse.status === 403) {
      reset();
      return;
    }
    if (!orderResponse.ok) {
      if (orderResponse.status === 400) {
        setAgeConfirmed(false);
        setStage("plans");
        setError("Your offer may have changed. Review the latest price and confirm again.");
        return;
      }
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
    flushSync(() => {
      setDevices(result.data.devices ?? devices.filter((device) => device.id !== removeId));
      setRemoveId("");
    });
    document.getElementById("matka-devices-heading")?.focus();
    setNotice("Device removed. It can no longer watch on this account.");
  }
  function keepDevice() {
    const kept = removeId;
    flushSync(() => setRemoveId(""));
    document.getElementById(`remove-${kept}`)?.focus();
  }
  async function logout() {
    const result = await requestJson("/api/v1/logout", { method: "POST" });
    if (result.ok) reset();
    else setError("Sign out failed. Try again.");
  }
  const phoneLabel = `+91 ••••••${phone.slice(-4)}`;

  const chargeLabel = isDevelopment ? "Next simulated charge" : "Estimated next charge";
  const viewerClass = isDevelopment ? "matkaViewer matkaDevelopment" : "matkaViewer";
  if (stage === "login" || stage === "otp" || stage === "replace")
    return (
      <div className={`${viewerClass} matkaGate ${still ? "isStill" : ""}`}>
        <div className="matkaBackdrop" aria-hidden="true">
          {isDevelopment && <PosterWall />}
        </div>
        <TagStrip row={0} />
        <header className="matkaTopbar">
          <Logo />
          <span className="matkaTopNote">India · Streaming for grown-up stories</span>
        </header>
        <main className="matkaGateMain">
          {stage === "login" && (
            <section className="matkaAuthCard">
              <p className="matkaKicker">Your night, your story</p>
              <h2 {...stageHeading}>
                Stories worth
                <br />
                <em>staying up for.</em>
              </h2>
              <p className="matkaLead">Sign in to watch Matka originals, films and series made for adults.</p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendOtp();
                }}
              >
                <label htmlFor="phone">Mobile number</label>
                {/* Indian mobile numbers have ten digits and start with 6 to 9. The server has the final say. */}
                <div className={`matkaInputGroup ${/^[6-9]\d{9}$/.test(phone) ? "isValid" : ""}`}>
                  <span>+91</span>
                  <input
                    id="phone"
                    readOnly={busy}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? "matka-error" : undefined}
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={10}
                    value={phone}
                    onChange={(event) => {
                      setError("");
                      setPhone(event.target.value.replace(/\D/g, "").slice(0, 10));
                    }}
                    placeholder="10-digit mobile number"
                  />
                </div>
                <Button className="matkaPrimary" disabled={busy || waiting}>
                  {waiting ? (
                    `Try again in ${retryIn}s`
                  ) : busy ? (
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
                <p className="matkaError" id="matka-error" role="alert">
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
                disabled={busy}
                type="button"
                onClick={() => {
                  setStage("login");
                  setError("");
                }}
              >
                ← Change number
              </button>
              <p className="matkaKicker">Check your phone</p>
              <h2 {...stageHeading}>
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
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? "matka-error" : undefined}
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
                <button type="button" onClick={() => void sendOtp()} disabled={retryIn > 0 || busy}>
                  {retryIn > 0 ? `Resend in ${retryIn}s` : "Resend code"}
                </button>
                <span>·</span>
                <button
                  disabled={busy}
                  type="button"
                  onClick={() => {
                    setStage("login");
                    setError("");
                  }}
                >
                  Edit number
                </button>
              </div>
              {/* Screen readers announce changes in a region they already know, so it is always here. */}
              <div role="status">{notice && <p className="matkaSuccess">{notice}</p>}</div>
              {error && (
                <p className="matkaError" id="matka-error" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}
          {stage === "replace" && (
            <section className="matkaAuthCard matkaReplaceCard">
              <p className="matkaKicker">One more step</p>
              <h2 {...stageHeading}>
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
                        {device.streaming
                          ? "Playing now"
                          : `Last active · ${new Date(device.lastSeenAt ?? device.signedInAt).toLocaleString("en-IN", {
                              day: "numeric",
                              month: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}`}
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
                <p className="matkaError" id="matka-error" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}
        </main>
        <TagStrip row={1} reverse />
        <footer className="matkaFooter">
          <span>© Matka OTT</span>
          <button type="button" className="matkaTextButton matkaMotion" onClick={() => setStill(!still)}>
            {still ? "Play motion" : "Pause motion"}
          </button>
          <span>Help · Privacy · Terms</span>
        </footer>
      </div>
    );

  // Keep the same plan when the viewer changes how to pay, if it can be bought that way.
  function chooseMethod(next: BillingMethod) {
    const inMethod = plans.filter((plan) => methodOf(plan) === next);
    const same = inMethod.find((plan) => plan.eligible && plan.planId === selected?.planId);
    const plan = same ?? defaultPlan(inMethod);
    setChoice({ key: plan ? planKey(plan) : "", method: next });
  }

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
            <button type="button" className="matkaTextButton" onClick={logout}>
              Sign out
            </button>
          </div>
        </header>
        <main className="matkaPlansMain">
          <div className="matkaSectionIntro">
            <p className="matkaKicker">{checkout ? "Review your plan" : "Choose your access"}</p>
            <h2 {...stageHeading}>{checkout ? "Ready when you are." : "Pick a plan. Press play."}</h2>
            <p>
              {checkout
                ? "Your access starts as soon as the payment is confirmed."
                : "All plans include the full Matka library and two signed-in devices."}
            </p>
            {isDevelopment && (
              <p className="matkaSimulatedNote">Test mode · INR prices · payments are simulated.</p>
            )}
          </div>
          {!checkout && trailer && (
            <section className="matkaTrailer" aria-label={`Trailer for ${trailer.name}`}>
              <h3>{trailer.name}</h3>
              <p>{[trailer.rating, trailer.advice, ...trailer.descriptors].filter(Boolean).join(" · ")}</p>
              <Trailer key={trailer.titleId} titleId={trailer.titleId} />
            </section>
          )}
          {!checkout && offered.length > 1 && (
            <fieldset className="matkaBilling">
              <legend className="matkaSpoken">Billing</legend>
              {offered.map(([value, label]) => (
                <button type="button" key={value} aria-pressed={method === value} onClick={() => chooseMethod(value)}>
                  {label}
                </button>
              ))}
            </fieldset>
          )}
          {!checkout && selected && <p className="matkaRenewal">{renewalTerms(selected)}</p>}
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
              {shownPlans.map((plan) => (
                <button
                  type="button"
                  className={`matkaPlanCard ${planKey(plan) === choice.key ? "isSelected" : ""} ${!plan.eligible ? "isDisabled" : ""}`}
                  key={plan.offerVersion}
                  disabled={!plan.eligible}
                  aria-pressed={planKey(plan) === choice.key}
                  onClick={() => setChoice({ key: planKey(plan), method: methodOf(plan) })}
                >
                  <span className="matkaPlanTop">
                    <span className="matkaPlanName">{plan.name ?? "Matka access"}</span>
                    {plan.hot && <span className="matkaHot">Hot Plan</span>}
                  </span>
                  <span className="matkaPlanPrice">
                    {money(plan.amountMinor, plan.currency)}
                    {plan.originalMinor && plan.originalMinor > plan.amountMinor && (
                      <s>
                        <span className="matkaSpoken">usual price </span>
                        {money(plan.originalMinor, plan.currency)}
                      </s>
                    )}
                  </span>
                  <span className="matkaPlanMeta">
                    {plan.durationDays ? `${plan.durationDays} days` : "Full library access"} ·{" "}
                    {plan.billingMethod === "RECURRING" ? "Auto-renew" : "Prepaid"}
                  </span>
                  {(plan.savingsMinor ?? 0) > 0 && (
                    <span className="matkaSavings">
                      {plan.discountPercent ? `${plan.discountPercent}% off · ` : ""}
                      Save {money(plan.savingsMinor ?? 0, plan.currency)}
                    </span>
                  )}
                  {plan.estimatedPaidThrough && (
                    <span className="matkaPlanEstimate">
                      Estimated access through {indiaDate(plan.estimatedPaidThrough)}
                    </span>
                  )}
                  {plan.billingMethod === "RECURRING" && plan.nextChargeAt && (
                    <span className="matkaPlanEstimate">
                      {chargeLabel} {indiaDate(plan.nextChargeAt)}
                    </span>
                  )}
                  {!plan.eligible && (
                    <span className="matkaUnavailable">
                      {plan.eligibleFrom
                        ? `Available from ${indiaDate(plan.eligibleFrom)}`
                        : "Unavailable with your current access"}
                    </span>
                  )}
                  <span className="matkaRadio" aria-hidden="true">
                    {planKey(plan) === choice.key && <Icon kind="check" />}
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
                  {selected.originalMinor && selected.originalMinor > selected.amountMinor && (
                    <s>
                      <span className="matkaSpoken">usual price </span>
                      {money(selected.originalMinor, selected.currency)}
                    </s>
                  )}
                </strong>
              </div>
              {(selected.savingsMinor ?? 0) > 0 && (
                <p className="matkaCheckoutSavings">
                  {selected.discountPercent ? `${selected.discountPercent}% off · ` : ""}
                  You save {money(selected.savingsMinor ?? 0, selected.currency)}
                </p>
              )}
              {selected.estimatedPaidThrough && (
                <p className="matkaCheckoutDates">
                  Estimated access through {indiaDate(selected.estimatedPaidThrough)}
                  {selected.billingMethod === "RECURRING" && selected.nextChargeAt
                    ? ` · ${chargeLabel} ${indiaDate(selected.nextChargeAt)}`
                    : ""}
                </p>
              )}
              <label className="matkaAgeCheck">
                <input
                  type="checkbox"
                  checked={ageConfirmed}
                  onChange={(event) => setAgeConfirmed(event.target.checked)}
                />
                <span>I confirm that I am 18 years old or older.</span>
              </label>
              <p className="matkaRenewal">{renewalTerms(selected)}</p>
              <p className="matkaTermsCopy">
                By continuing, you accept the published offer terms.
                {isDevelopment && " This payment is simulated. No real charge will be made."}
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
              {checkout
                ? isDevelopment
                  ? "Simulated total today"
                  : "Total today"
                : selected
                  ? `${selected.name ?? "Plan"} selected`
                  : "Choose a plan"}
            </small>
            <strong>
              {selected
                ? money(quote?.amountMinor ?? selected.amountMinor, quote?.currency ?? selected.currency)
                : "—"}
              {selected?.durationDays ? <span className="matkaStickyDays"> / {selected.durationDays} days</span> : null}
            </strong>
          </div>
          <Button
            className="matkaPrimary"
            disabled={!selected || (checkout && !ageConfirmed) || busy}
            onClick={checkout ? createOrder : beginCheckout}
          >
            {busy
              ? "Securing your order…"
              : checkout
                ? isDevelopment
                  ? "Simulate payment"
                  : "Continue to payment"
                : "Continue"}{" "}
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
          <h2 {...stageHeading}>{failed ? "Your order needs another try." : "We’re confirming your payment."}</h2>
          <p>
            {failed
              ? "Nothing was added to your account. You can try again now. If this payment is confirmed later, its days are added too."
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
          <h2 {...stageHeading}>You’re all set.</h2>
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
              <strong>{order?.paidThrough ? indiaDate(order.paidThrough) : "Active"}</strong>
            </span>
            {order?.nextChargeAt && (
              <span>
                <small>{chargeLabel}</small>
                <strong>{indiaDate(order.nextChargeAt)}</strong>
              </span>
            )}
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

  const account = (
    <>
      <section className="matkaAccessPanel">
        <div>
          <p className="matkaKicker">Your access</p>
          <h2>Two devices, one account.</h2>
          <p>
            {session?.paidThrough
              ? `Active through ${new Date(session.paidThrough).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`
              : "Your access is active."}
          </p>
        </div>
        <button
          type="button"
          className="matkaGlass"
          onClick={() => {
            const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
            document.getElementById("matka-devices")?.scrollIntoView({ behavior: still ? "auto" : "smooth" });
          }}
        >
          Manage access
        </button>
      </section>
      <section id="matka-devices" className="matkaDevicesPanel">
        <div className="matkaShelfHeading">
          <div>
            <p className="matkaKicker">Signed-in devices</p>
            <h2 id="matka-devices-heading" tabIndex={-1}>
              Manage your devices
            </h2>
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
                  <Button ref={focusOnMount} className="matkaDanger" onClick={removeDevice} disabled={busy}>
                    Remove
                  </Button>
                  <button type="button" className="matkaCancelButton" onClick={keepDevice}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  id={`remove-${device.id}`}
                  className="matkaRemoveButton"
                  onClick={() => setRemoveId(device.id)}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
      <div role="status">
        {notice && (
          <div className="matkaToast">
            {notice}
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss notice">
              <Icon kind="close" />
            </button>
          </div>
        )}
      </div>
      <footer className="matkaHomeFooter">
        <span>© Matka OTT</span>
        <button type="button" onClick={logout}>
          Sign out
        </button>
      </footer>
    </>
  );
  return (
    <main className={viewerClass} {...stageHeading}>
      {isDevelopment ? (
        <Discovery
          sections={home?.sections ?? []}
          titles={[...catalogue, ...(home?.titles ?? [])]}
          upcoming={home?.upcoming}
          account={account}
          brand={<Logo />}
        />
      ) : (
        account
      )}
    </main>
  );
}
