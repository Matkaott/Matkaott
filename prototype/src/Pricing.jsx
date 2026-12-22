import { discount, duration, planTitle } from "./plans";
import React from "react";
import {
  ArrowRight,
  CircleAlert,
  Check,
  CircleHelp,
  CircleCheck,
  Clock3,
  Flame,
  LogOut,
  Monitor,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
  TrendingDown,
} from "lucide-react";
import "./pricing.css";

const benefits = [
  "Full catalogue access",
  "2 signed-in devices",
  "1 stream at a time",
];
const devices = [
  [Smartphone, "Mobile"],
  [Tablet, "Tablet"],
  [Monitor, "Desktop"],
];
const savings = (offer) => discount(offer) + "%";
function endDate(start, days) {
  const date = new Date(start);
  date.setDate(date.getDate() + days);
  return date.toLocaleDateString("en-IN", { dateStyle: "medium" });
}

function Offer({ offer, chosen, onSelect, featured }) {
  const { name, price, days, original } = offer;
  return (
    <button className="offer" aria-pressed={chosen} onClick={onSelect}>
      {featured && (
        <span className="hot">
          <Flame size={16} fill="currentColor" /> Hot Plan
        </span>
      )}
      <span className="offerHead">
        <span>
          <strong>{planTitle(name)}</strong>
          <small>{duration(days)} of unlimited viewing</small>
        </span>
        <span className="offerPrice">
          ₹{price}
          <small>/ {duration(days)}</small>
        </span>
      </span>
      {original > price && (
        <span className="discount">
          <s>₹{original}</s>
          <span className="saving">
            <TrendingDown size={13} /> Save {savings(offer)}
          </span>
        </span>
      )}
      <span className="perks">
        {benefits.map((x) => (
          <span key={x}>
            <Check size={14} strokeWidth={3} />
            {x}
          </span>
        ))}
      </span>
      <span className="deviceLabel">Supported devices</span>
      <span className="devices">
        {devices.map(([Icon, title]) => (
          <span key={title}>
            <Icon size={13} />
            {title}
          </span>
        ))}
      </span>
    </button>
  );
}

export default function Pricing({
  logo,
  plans,
  plan,
  select,
  billing,
  auto,
  renew,
  adult,
  confirm,
  go,
  modal,
  trailer,
  exit,
  outcome = "confirmed",
  setOutcome,
  paymentStatus,
  payment,
  retry,
  resolvePending,
  pay,
}) {
  const offer = plan,
    { name, price, days, original } = offer;
  const retrying = billing && payment?.status === "failed";
  if (paymentStatus) {
    const pending = paymentStatus === "pending";
    const confirmed = paymentStatus === "confirmed";
    const frozen = payment?.offer || offer;
    return (
      <main className="pricing paymentStatus">
        <div className="planNav">
          <button aria-label="Sign out" className="leave" onClick={exit}>
            <LogOut size={19} />
          </button>
        </div>
        <div className="offerIntro">
          {logo}
          <span
            className={
              pending
                ? "statusMark pending"
                : confirmed
                  ? "statusMark confirmed"
                  : "statusMark failed"
            }
          >
            {pending ? (
              <Clock3 />
            ) : confirmed ? (
              <CircleCheck />
            ) : (
              <CircleAlert />
            )}
          </span>
          <h1>
            {pending ? (
              <>
                Payment <em>pending</em>
              </>
            ) : confirmed ? (
              <>
                Payment <em>confirmed</em>
              </>
            ) : (
              <>
                Payment <em>failed</em>
              </>
            )}
          </h1>
          <p className="statusLead">
            {pending
              ? "Your payment is awaiting confirmation. Return here after refreshing or signing in again."
              : confirmed
                ? "Your receipt is ready. Continue to Home when you are ready to start watching."
                : "No charge was completed. Check the result and retry this same offer."}
          </p>
        </div>
        <section className="bill statusCard" aria-live="polite">
          <div className="offerHead">
            <strong>{planTitle(frozen.name)}</strong>
            <span className="offerPrice">₹{frozen.price}</span>
          </div>
          <p>
            {duration(frozen.days)} · {payment.auto ? "Auto-renew" : "Prepaid"}
          </p>
          {confirmed && (
            <p>
              Paid on {new Date(payment.updatedAt).toLocaleDateString("en-IN")}.{" "}
              {payment.auto ? "Next renewal" : "Access ends"} on{" "}
              {endDate(payment.updatedAt, frozen.days)}.
            </p>
          )}
          <p className="statusNote">
            {pending
              ? "Simulate the payment provider’s response below. Both options update this attempt."
              : confirmed
                ? "Receipt · Demo payment confirmed. No real payment was taken."
                : `Attempt ${payment?.attempt || 1} did not complete. The offer and total stay unchanged when you retry.`}
          </p>
          <div className="statusActions">
            {pending && (
              <>
                <button
                  className="primary"
                  onClick={() => resolvePending?.("confirmed")}
                >
                  Confirm payment
                </button>
                <button
                  className="secondary"
                  onClick={() => resolvePending?.("failed")}
                >
                  Mark failed
                </button>
              </>
            )}
            {!pending && !confirmed && (
              <button className="primary" onClick={retry}>
                Retry payment <ArrowRight size={19} />
              </button>
            )}
            {confirmed && (
              <button className="primary" onClick={() => go("home")}>
                Continue to Home <ArrowRight size={19} />
              </button>
            )}
          </div>
        </section>
        <div className="fineprint">
          Demo checkout · No real payment will be taken.
        </div>
      </main>
    );
  }
  return (
    <main className="pricing">
      <div className="planNav">
        <button aria-label="Sign out" className="leave" onClick={exit}>
          <LogOut size={19} />
        </button>
        <div className="steps">
          {["Plans", "Billing"].map((title, i) => (
            <button
              key={title}
              disabled={retrying}
              aria-current={billing === !!i ? "step" : undefined}
              onClick={() => go(i ? "checkout" : "plans")}
            >
              {title}
            </button>
          ))}
        </div>
      </div>
      <div className="offerIntro">
        {logo}
        {billing ? (
          <h1>
            Confirm your <em>plan</em>
          </h1>
        ) : (
          <>
            <span className="promo">
              <Clock3 size={13} />{" "}
              {plans.some((p) => p.price < p.original)
                ? "Limited time offer"
                : "Subscription plans"}
            </span>
            <h1>
              Don't miss out —{" "}
              <em>
                grab your
                <br /> Premium Access today
              </em>
            </h1>
          </>
        )}
      </div>
      {billing ? (
        <section className="bill">
          <div className="offerHead">
            <strong>{planTitle(name)}</strong>
            {retrying ? (
              <button onClick={() => go("payment/failed")}>
                Back to status
              </button>
            ) : (
              <button onClick={() => go("plans")}>Change</button>
            )}
          </div>
          <p>{duration(days)} · All titles included</p>
          <div className="steps">
            {["Prepaid", "Auto-renew"].map((t, i) => (
              <button
                key={t}
                disabled={
                  retrying || (offer.mode !== "Both" && offer.mode !== t)
                }
                aria-pressed={auto === !!i}
                onClick={() => renew(!!i)}
              >
                {t}
              </button>
            ))}
          </div>
          <p>
            {auto
              ? "Renews at ₹" +
                price +
                " every " +
                duration(days) +
                " until cancelled."
              : "One payment. No automatic renewal."}
          </p>
          <fieldset className="demoOutcome">
            <legend>Simulated payment result</legend>
            <div className="steps">
              {[
                ["confirmed", "Success"],
                ["pending", "Pending"],
                ["failed", "Failed"],
              ].map(([value, label]) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={outcome === value}
                  onClick={() => setOutcome?.(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <small>
              Choose an outcome to exercise payment recovery in this preview.
            </small>
          </fieldset>
          <div className="offerHead">
            <b>Total today</b>
            <span className="offerPrice">₹{price}</span>
          </div>
          <label>
            <input
              type="checkbox"
              checked={adult}
              onChange={(e) => confirm(e.target.checked)}
            />
            I confirm that I am 18 years old or older.
          </label>
          <small>Demo checkout · No real payment will be taken.</small>
        </section>
      ) : (
        <section className="offers" aria-label="Choose your plan">
          <div className="offerGrid">
            {plans.map((item) => (
              <Offer
                key={item.id}
                offer={item}
                chosen={plan.id === item.id}
                featured={item.hot}
                onSelect={() => select(item.id)}
              />
            ))}
          </div>
          <div className="trust">
            <span>
              <ShieldCheck /> Secure payment
            </span>
            <span>
              <RefreshCw /> Cancel renewal
            </span>
            <span>
              <Monitor /> All devices
            </span>
          </div>
        </section>
      )}
      <div className="fineprint">
        By continuing, you agree to our{" "}
        <button onClick={() => modal("Terms")}>Terms of Use</button> and{" "}
        <button onClick={() => modal("Privacy")}>Privacy Policy</button>.
      </div>
      <div className="planLinks">
        <button onClick={() => modal("Help")}>
          <CircleHelp /> Need help? Contact Support
        </button>
        {!billing && (
          <button onClick={trailer}>
            <Play /> Raat Rani · Trailer
          </button>
        )}
      </div>
      <div className="fineprint">© 2026 Matka OTT · Illustrative pricing</div>
      <div className="dock">
        <div>
          <div aria-live="polite">
            <strong>{planTitle(name)}</strong>
            <span>
              <b>₹{price}</b> / {duration(days)}{" "}
              {!billing && original > price && (
                <span className="saving">{savings(offer)} OFF</span>
              )}
            </span>
          </div>
          <button
            className="primary"
            disabled={billing && !adult}
            onClick={() => (billing ? pay?.(outcome) : go("checkout"))}
          >
            {billing ? "Demo pay" : "Continue"} <ArrowRight size={19} />
          </button>
        </div>
      </div>
    </main>
  );
}
