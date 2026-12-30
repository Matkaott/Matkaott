"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon, india, Modal, MoveButtons, rupees as money, PageHeader, Status } from "./ui/kit";
import { usePanel } from "./ui/Shell";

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
// India uses a fixed UTC+05:30 offset. datetime-local values have no zone.
const indiaInput = (value?: string | null) =>
  value ? new Date(Date.parse(value) + 330 * 60000).toISOString().slice(0, 16) : "";
const utc = (value: string) => new Date(`${value}+05:30`).toISOString();
const amount = (list: number, discount: number) =>
  Math.floor((list * (10000 - Math.round(discount * 100)) + 5000) / 10000);
// The server rounds the same way, and never stores a full 100%.
const percentOff = (list: number, price: number) =>
  Math.min(9999, Math.round(((list - price) * 10000) / list)) / 100;

export default function Plans() {
  const { ask, notify: setMessage } = usePanel();
  const [plans, setPlans] = useState<Plan[]>([]);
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
    if (
      !plan.archived &&
      !(await ask({
        title: `Archive ${plan.name}?`,
        body: "Viewers can no longer buy it. Purchased access stays as it is.",
        confirm: "Archive plan",
        danger: true,
      }))
    )
      return;
    try {
      const response = await fetch(`/api/v1/admin/plans/${plan.planId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          archived: !plan.archived,
          version: plan.version,
        }),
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
    <>
      <PageHeader
        title="Plans"
        description={`${active.length} live, ${plans.length - active.length} archived`}
      >
        <a className="button" href="/" target="_blank" rel="noreferrer">
          Open viewer
        </a>
        <button
          type="button"
          className="primary"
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
          <Icon name="plus" />
          New plan
        </button>
      </PageHeader>
      {error && <p role="alert">{error}</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Order</th>
              <th>Plan</th>
              <th className="optional">Validity and billing</th>
              <th className="num">Price</th>
              <th className="optional">Status</th>
              <th>
                <span className="spoken">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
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
          </tbody>
        </table>
        {!plans.length && (
          <p className="empty" role="status">
            {loading ? "Loading plans…" : "No plans yet. Create the first one with New plan."}
          </p>
        )}
      </div>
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
    </>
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
    <tr>
      <td>
        {!plan.archived && (
          <div className="row" style={{ flexWrap: "nowrap", gap: 2 }}>
            <MoveButtons
              up={`Move ${plan.name} up`}
              down={`Move ${plan.name} down`}
              first={!index}
              last={index === active - 1}
              onMove={(step) => void move(index, step)}
            />
          </div>
        )}
      </td>
      <td>
        <strong>{plan.name}</strong> {plan.hot && <span className="status warn">Hot Plan</span>}
        {offer?.publishedAt && (
          <div>
            <small>
              From {india(offer.publishedAt)}
              {offer.retiredAt && ` until ${india(offer.retiredAt)}`}
            </small>
          </div>
        )}
      </td>
      <td className="optional">
        {offer?.durationDays ?? "—"} days ·{" "}
        {plan.offers
          .map((item) => (item.billingMethod === "RECURRING" ? "Auto-renew" : "Prepaid"))
          .join(" & ")}
      </td>
      <td className="num">
        <strong>{offer ? money(offer.amountMinor) : "—"}</strong>
        {offer && offer.originalMinor > offer.amountMinor && (
          <div>
            <small>
              <s>{money(offer.originalMinor)}</s> · {Math.round(offer.discountBps / 100)}% off
            </small>
          </div>
        )}
      </td>
      <td className="optional">
        <Status value={plan.archived ? "Archived" : "Live"} />
      </td>
      <td>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" onClick={edit}>
            Edit
          </button>
          <button type="button" onClick={archive}>
            {plan.archived ? "Restore" : "Archive"}
          </button>
        </div>
      </td>
    </tr>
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
  const [error, onError] = useState("");
  const [name, setName] = useState(plan.name);
  const [list, setList] = useState(offer ? rupees(offer.originalMinor) : "");
  // Whichever of the two staff typed last stays put, and the other follows it. A saved offer
  // opens with its price held, because its rounded discount may not give the same paise.
  const [priced, setPriced] = useState<{ by: "discount" | "price"; text: string }>(
    offer ? { by: "price", text: rupees(offer.amountMinor) } : { by: "discount", text: "0" },
  );
  const [days, setDays] = useState(String(offer?.durationDays ?? 30));
  const [start, setStart] = useState(() =>
    offer?.publishedAt && Date.parse(offer.publishedAt) > Date.now() ? indiaInput(offer.publishedAt) : "",
  );
  const [end, setEnd] = useState(() => indiaInput(offer?.retiredAt));
  const [hot, setHot] = useState(plan.hot);
  const [prepaid, setPrepaid] = useState(
    plan.offers.some((item) => item.billingMethod === "PREPAID") || !plan.offers.length,
  );
  const [recurring, setRecurring] = useState(plan.offers.some((item) => item.billingMethod === "RECURRING"));
  const listMinor = useMemo(() => minor(list), [list]);
  const sell =
    priced.by === "price"
      ? minor(priced.text)
      : Number.isFinite(listMinor)
        ? amount(listMinor, Number(priced.text) || 0)
        : NaN;
  const discount =
    priced.by === "discount"
      ? priced.text
      : listMinor > 0 && sell > 0 && sell <= listMinor
        ? String(percentOff(listMinor, sell))
        : "";
  const selling = priced.by === "price" ? priced.text : Number.isFinite(sell) ? rupees(sell) : "";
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
    if (sell > listMinor) return onError("The selling price cannot be more than the list price.");
    try {
      const response = await fetch("/api/v1/admin/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: plan.planId || undefined,
          version: plan.planId ? plan.version : undefined,
          name: name.trim(),
          originalMinor: listMinor,
          ...(priced.by === "price" ? { amountMinor: sell } : { discountPercent: Number(discount) }),
          durationDays: Number(days),
          billingMethods: methods,
          publishedAt: start ? utc(start) : undefined,
          retiredAt: end ? utc(end) : null,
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
  const title = plan.planId ? "Edit plan" : "New plan";
  return (
    <Modal label={title} drawer onClose={onClose}>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <div className="row">
          <h2>{title}</h2>
          <button type="button" className="quiet icon push" onClick={onClose} aria-label="Close editor">
            <Icon name="close" />
          </button>
        </div>
        <label>
          Plan name
          <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} required />
        </label>
        <div className="fields">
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
              onChange={(event) => setPriced({ by: "discount", text: event.target.value })}
              required={priced.by === "discount"}
            />
          </label>
          <label>
            Selling price (₹)
            <input
              inputMode="decimal"
              value={selling}
              onChange={(event) => setPriced({ by: "price", text: event.target.value })}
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
        <label>
          Starts (IST, blank for now)
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label>
          Ends (IST, optional)
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <fieldset className="row">
          <legend>Billing</legend>
          <label className="check">
            <input type="checkbox" checked={prepaid} onChange={(event) => setPrepaid(event.target.checked)} />
            Prepaid
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={recurring}
              onChange={(event) => setRecurring(event.target.checked)}
            />
            Auto-renew
          </label>
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={hot} onChange={(event) => setHot(event.target.checked)} />
          Hot Plan
        </label>
        {hot && hotPlan && (
          <p className="note" role="status">
            Saving will move the Hot Plan badge from <strong>{hotPlan.name}</strong> to this plan.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button type="button" className="push" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save plan
          </button>
        </div>
      </form>
    </Modal>
  );
}
