"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { localTime } from "./client";
import styles from "./Plans.module.css";

type Offer = {
  offerVersion: string;
  billingMethod: "PREPAID" | "RECURRING";
  amountMinor: number;
  originalMinor: number;
  discountBps: number;
  publishedAt: string;
  retiredAt: string | null;
  durationDays: number;
};
type Plan = {
  planId: string;
  name: string;
  version: number;
  displayOrder: number;
  hot: boolean;
  archived: boolean;
  offers: Offer[];
};

const minor = (value: string) => {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return NaN;
  const [whole, fraction = ""] = value.trim().split(".");
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(fraction)) return NaN;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
};
const rupees = (value: number) => (value / 100).toFixed(2).replace(/\.00$/, "");
const amount = (list: number, discount: number) =>
  Math.floor((list * (10000 - Math.round(discount * 100)) + 5000) / 10000);

export default function Plans() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Plan | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/v1/admin/plans", {
        credentials: "include",
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || "Unable to load plans");
      setPlans(body.items ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load plans");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const active = plans.filter((plan) => !plan.archived);
  const saveOrder = async (next: Plan[]) => {
    const response = await fetch("/api/v1/admin/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: next.map((plan) => plan.planId) }),
    });
    if (!response.ok) throw new Error("Unable to update display order");
    await load();
    setMessage("Display order updated");
  };
  const move = async (index: number, delta: number) => {
    const next = [...active];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    try {
      await saveOrder(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to update order");
    }
  };
  const archive = async (plan: Plan) => {
    try {
      const response = await fetch(`/api/v1/admin/plans/${plan.planId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: !plan.archived, version: plan.version }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || "Unable to change plan state");
      setMessage(plan.archived ? `${plan.name} restored` : `${plan.name} archived`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to change plan state");
    }
  };
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Commerce</p>
          <h1>Plans</h1>
          <p className={styles.muted}>
            {active.length} live · {plans.length - active.length} archived
          </p>
        </div>
        <div className={styles.actions}>
          <a href="/" target="_blank" rel="noreferrer">
            Open viewer
          </a>
          <button
            type="button"
            className={styles.primary}
            onClick={() =>
              setEditing({
                planId: "",
                name: "",
                version: 0,
                displayOrder: active.length,
                hot: false,
                archived: false,
                offers: [],
              })
            }
          >
            New plan
          </button>
        </div>
      </header>
      {message && (
        <p className={styles.status} role="status">
          {message}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className={styles.muted}>Loading plans…</p>
      ) : (
        <section className={styles.rows}>
          {plans.map((plan) => (
            <PlanRow
              key={plan.planId}
              plan={plan}
              index={active.indexOf(plan)}
              active={active.length}
              move={move}
              edit={() => setEditing(plan)}
              archive={() => void archive(plan)}
            />
          ))}
          {!plans.length && <p className={styles.empty}>No plans yet.</p>}
        </section>
      )}
      {editing && (
        <Editor
          plan={editing}
          hotPlan={plans.find(
            (candidate) => candidate.hot && !candidate.archived && candidate.planId !== editing.planId,
          )}
          onClose={() => {
            setEditing(null);
            void load();
          }}
          onSaved={async () => {
            setEditing(null);
            setMessage("Plan saved");
            await load();
          }}
        />
      )}
    </div>
  );
}

function PlanRow({
  plan,
  index,
  active,
  move,
  edit,
  archive,
}: {
  plan: Plan;
  index: number;
  active: number;
  move: (index: number, delta: number) => Promise<void>;
  edit: () => void;
  archive: () => void;
}) {
  const offer = plan.offers[0];
  return (
    <article className={`${styles.row} ${plan.archived ? styles.archived : ""}`}>
      {!plan.archived && (
        <div className={styles.sort}>
          <button
            type="button"
            aria-label={`Move ${plan.name} up`}
            disabled={!index}
            onClick={() => void move(index, -1)}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={`Move ${plan.name} down`}
            disabled={index === active - 1}
            onClick={() => void move(index, 1)}
          >
            ↓
          </button>
        </div>
      )}
      <div className={styles.details}>
        <strong>{plan.name}</strong>
        {offer?.publishedAt && (
          <small>
            From {new Date(offer.publishedAt).toLocaleString()}
            {offer.retiredAt && ` until ${new Date(offer.retiredAt).toLocaleString()}`}
          </small>
        )}
        {plan.hot && <span className={styles.hot}>Hot Plan</span>}
        <small>
          {offer?.durationDays ?? "—"} days ·{" "}
          {plan.offers
            .map((item) => (item.billingMethod === "RECURRING" ? "Auto-renew" : "Prepaid"))
            .join(" & ")}
        </small>
      </div>
      <div className={styles.price}>
        <strong>₹{offer ? rupees(offer.amountMinor) : "—"}</strong>
        {offer && offer.originalMinor > offer.amountMinor && (
          <small>
            <s>₹{rupees(offer.originalMinor)}</s> · {Math.round(offer.discountBps / 100)}% off
          </small>
        )}
      </div>
      <div className={styles.rowActions}>
        <button type="button" onClick={edit}>
          Edit
        </button>
        <button type="button" onClick={archive}>
          {plan.archived ? "Restore" : "Archive"}
        </button>
      </div>
    </article>
  );
}

function Editor({
  plan,
  hotPlan,
  onClose,
  onSaved,
}: {
  plan: Plan;
  hotPlan?: Plan;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const offer = plan.offers[0];
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, onError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const [name, setName] = useState(plan.name);
  const [list, setList] = useState(offer ? rupees(offer.originalMinor) : "");
  const [discount, setDiscount] = useState(offer ? String(offer.discountBps / 100) : "0");
  const [days, setDays] = useState(String(offer?.durationDays ?? 30));
  const [start, setStart] = useState(() =>
    offer?.publishedAt && Date.parse(offer.publishedAt) > Date.now() ? localTime(offer.publishedAt) : "",
  );
  const [end, setEnd] = useState(() => localTime(offer?.retiredAt));
  const [hot, setHot] = useState(plan.hot);
  const [prepaid, setPrepaid] = useState(
    plan.offers.some((item) => item.billingMethod === "PREPAID") || !plan.offers.length,
  );
  const [recurring, setRecurring] = useState(plan.offers.some((item) => item.billingMethod === "RECURRING"));
  const listMinor = useMemo(() => minor(list), [list]);
  const sell = Number.isFinite(listMinor) ? amount(listMinor, Number(discount) || 0) : NaN;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const methods = [prepaid && "PREPAID", recurring && "RECURRING"].filter(Boolean);
    if (
      !name.trim() ||
      !Number.isSafeInteger(listMinor) ||
      listMinor <= 0 ||
      !Number.isFinite(sell) ||
      sell <= 0 ||
      !methods.length ||
      !Number.isInteger(Number(days)) ||
      Number(days) < 1
    )
      return onError("Enter a valid name, price, duration and billing method.");
    try {
      const response = await fetch("/api/v1/admin/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: plan.planId || undefined,
          version: plan.planId ? plan.version : undefined,
          name: name.trim(),
          originalMinor: listMinor,
          discountPercent: Number(discount),
          durationDays: Number(days),
          billingMethods: methods,
          publishedAt: start ? new Date(start).toISOString() : undefined,
          retiredAt: end ? new Date(end).toISOString() : null,
          hot,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message || "Unable to save plan");
      await onSaved();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : "Unable to save plan");
    }
  };
  return (
    <dialog aria-labelledby="plan-heading" ref={dialog} onClose={onClose} className={styles.backdrop}>
      <form className={styles.dialog} onSubmit={(event) => void submit(event)}>
        <div className={styles.dialogHead}>
          <h2 id="plan-heading">{plan.planId ? "Edit plan" : "New plan"}</h2>
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close editor">
            ×
          </button>
        </div>
        <label>
          Plan name
          <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} required />
        </label>
        <div className={styles.grid}>
          <label>
            List price (₹)
            <input
              inputMode="decimal"
              value={list}
              onChange={(event) => setList(event.target.value)}
              required
            />
          </label>
          <label>
            Discount (%)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              max="99.99"
              step="0.01"
              value={discount}
              onChange={(event) => setDiscount(event.target.value)}
              required
            />
          </label>
          <label>
            Validity (days)
            <input
              type="number"
              min="1"
              max="36500"
              value={days}
              onChange={(event) => setDays(event.target.value)}
              required
            />
          </label>
        </div>
        <p className={styles.proof}>
          Selling price: <strong>{Number.isFinite(sell) ? `₹${rupees(sell)}` : "—"}</strong>
        </p>
        <label>
          Starts (local time, blank for now)
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Ends (optional)
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <fieldset>
          <legend>Billing</legend>
          <label>
            <input type="checkbox" checked={prepaid} onChange={(event) => setPrepaid(event.target.checked)} />{" "}
            Prepaid
          </label>
          <label>
            <input
              type="checkbox"
              checked={recurring}
              onChange={(event) => setRecurring(event.target.checked)}
            />{" "}
            Auto-renew
          </label>
        </fieldset>
        <label className={styles.check}>
          <input type="checkbox" checked={hot} onChange={(event) => setHot(event.target.checked)} /> Hot Plan
        </label>
        {hot && hotPlan && (
          <p className={styles.preview} role="status">
            Saving will move the Hot Plan badge from <strong>{hotPlan.name}</strong> to this plan.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.dialogActions}>
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className={styles.primary}>
            Save plan
          </button>
        </div>
      </form>
    </dialog>
  );
}
