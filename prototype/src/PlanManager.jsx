import React, { useState, useEffect, useRef } from "react";
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Pencil,
  Archive,
  RotateCcw,
  Flame,
  ExternalLink,
  X,
  Check,
} from "lucide-react";
import { usePlans, place, discount, duration, planTitle } from "./plans";
import "./manager.css";

function Editor({ source, base, plans, save, close }) {
  const ref = useRef(null);
  const [form, set] = useState(source);
  const [position, order] = useState(
    source.id
      ? base.indexOf(source) + 1
      : base.filter((p) => !p.archived).length + 1,
  );
  const [rate, setRate] = useState(discount(source));
  const [error, warn] = useState("");
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  const change = (fields) => set((old) => ({ ...old, ...fields }));
  function priceChange(price) {
    change({ price });
    setRate(discount({ ...form, price }));
  }
  function applyRate(original, percent) {
    setRate(percent);
    change({
      original,
      price:
        Math.round(
          (Math.round(original * 100) * (10000 - Math.round(percent * 100))) /
            10000,
        ) / 100,
    });
  }
  const valid = +form.price > 0 && +form.price <= +form.original;
  const previous = base.find((p) => p.hot && p.id !== form.id);
  function submit(e) {
    e.preventDefault();
    const name = form.name.trim();
    if (plans !== base)
      return warn(
        "Another tab updated the catalogue. Cancel and reopen this form.",
      );
    if (
      !name ||
      base.some(
        (p) =>
          p.id !== form.id &&
          planTitle(p.name).toLowerCase() === planTitle(name).toLowerCase(),
      )
    )
      return warn("Enter a unique plan name.");
    if (!valid || discount(form) >= 100)
      return warn(
        "The selling price must be positive and cannot exceed the list price.",
      );
    const item = {
      ...form,
      name,
      id: form.id || crypto.randomUUID(),
      price: +form.price,
      original: +form.original,
      days: +form.days,
    };
    try {
      save(place(base, item, +position - 1), name + " saved");
      close();
    } catch (e) {
      warn(e.message);
    }
  }
  return (
    <dialog ref={ref} onCancel={close} className="planDialog">
      <form onSubmit={submit}>
        <div className="line">
          <h2>{source.id ? "Edit plan" : "New plan"}</h2>
          <button
            type="button"
            className="end"
            aria-label="Close editor"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <label>
          Plan name
          <input
            autoFocus
            required
            maxLength={32}
            placeholder="e.g. Weekend"
            value={form.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <div className="planFields">
          <label>
            List price (₹)
            <input
              required
              type="number"
              min="0.01"
              max="999999"
              step="0.01"
              value={form.original}
              onChange={(e) => applyRate(e.target.value, rate)}
            />
          </label>
          <label>
            Discount (%)
            <input
              required
              type="number"
              min="0"
              max="99.99"
              step="0.01"
              value={rate}
              onChange={(e) => applyRate(form.original, e.target.value)}
            />
          </label>
          <label>
            Selling price (₹)
            <input
              required
              type="number"
              min="0.01"
              max={form.original}
              step="0.01"
              value={form.price}
              onChange={(e) => priceChange(e.target.value)}
            />
          </label>
          <label>
            Validity (days)
            <input
              required
              type="number"
              min="1"
              max="36500"
              value={form.days}
              onChange={(e) => change({ days: e.target.value })}
            />
          </label>
          <label>
            Billing
            <select
              value={form.mode}
              onChange={(e) => change({ mode: e.target.value })}
            >
              {["Both", "Prepaid", "Auto-renew"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label>
            Display order
            <input
              type="number"
              required
              min="1"
              max={base.filter((p) => !p.archived).length + (source.id ? 0 : 1)}
              value={position}
              onChange={(e) => order(e.target.value)}
            />
          </label>
        </div>
        <small>
          Change the discount or selling price to recalculate the other. Prices
          round to the nearest paise.
        </small>
        <label className="badgeToggle">
          <input
            type="checkbox"
            checked={form.hot}
            onChange={(e) => change({ hot: e.target.checked })}
          />
          <Flame size={17} /> Hot Plan
        </label>
        {previous && form.hot && (
          <small>Saving moves the badge from {previous.name}.</small>
        )}
        <div className="priceProof">
          <b>{planTitle(form.name || "New")}</b>
          <strong>
            ₹{valid ? +form.price : "—"} / {duration(form.days)}
          </strong>
        </div>
        {error && <span role="alert">{error}</span>}
        <div className="line">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary end">
            <Check size={17} />
            Save plan
          </button>
        </div>
      </form>
    </dialog>
  );
}

export default function PlanManager() {
  const { plans, update } = usePlans();
  const [editor, edit] = useState(null),
    [message, notify] = useState("");
  const open = (item) => {
    notify("");
    edit({ source: item, base: plans });
  };
  const save = (next, text) => {
    update(next);
    notify(text);
  };
  function action(next, text) {
    try {
      save(next, text);
    } catch (e) {
      notify(e.message);
    }
  }
  const active = plans.filter((p) => !p.archived),
    archived = plans.filter((p) => p.archived);
  return (
    <section className="manager">
      <div className="managerHead">
        <span>
          {active.length} live · {archived.length} archived
        </span>
        <a href="#plans" target="_blank" rel="noreferrer">
          <ExternalLink size={16} />
          View pricing
        </a>
        <button
          className="primary"
          onClick={() =>
            open({
              name: "",
              days: 30,
              price: "",
              original: "",
              mode: "Both",
              hot: false,
              archived: false,
            })
          }
        >
          <Plus size={18} />
          New plan
        </button>
      </div>
      <div className="planRows">
        {active.map((item, i) => {
          const { id, name, original, price, days, mode, hot } = item;
          return (
            <div className="planRow" key={id}>
              <div className="sortButtons">
                <button
                  aria-label={"Move " + name + " up"}
                  disabled={!i}
                  onClick={() =>
                    action(place(plans, item, i - 1), "Display order updated")
                  }
                >
                  <ArrowUp />
                </button>
                <button
                  aria-label={"Move " + name + " down"}
                  disabled={i === active.length - 1}
                  onClick={() =>
                    action(place(plans, item, i + 1), "Display order updated")
                  }
                >
                  <ArrowDown />
                </button>
              </div>
              <div>
                <b>{name}</b>
                {hot && (
                  <span className="hotTag">
                    <Flame size={13} />
                    Hot Plan
                  </span>
                )}
                <small>
                  {duration(days)} ·{" "}
                  {mode === "Both" ? "Prepaid & auto-renew" : mode}
                </small>
              </div>
              <div>
                <b>₹{price}</b>
                {original > price && (
                  <small>
                    <s>₹{original}</s> · {discount(item)}% off
                  </small>
                )}
              </div>
              <div className="rowActions">
                <button aria-label={"Edit " + name} onClick={() => open(item)}>
                  <Pencil />
                  Edit
                </button>
                <button
                  aria-label={"Archive " + name}
                  title={
                    active.length === 1
                      ? "Keep at least one live plan"
                      : "Archive"
                  }
                  disabled={active.length === 1}
                  onClick={() =>
                    action(
                      place(
                        plans,
                        { ...item, archived: true, hot: false },
                        plans.length,
                      ),
                      name + " archived",
                    )
                  }
                >
                  <Archive />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div role="status">{message}</div>
      {archived.length > 0 && (
        <>
          <h3>Archived</h3>
          {archived.map((item) => (
            <div className="line archived" key={item.id}>
              {item.name} · ₹{item.price}
              <button
                className="end"
                onClick={() =>
                  action(
                    place(plans, { ...item, archived: false }, active.length),
                    item.name + " restored",
                  )
                }
              >
                <RotateCcw size={15} />
                Restore
              </button>
            </div>
          ))}
        </>
      )}
      <p>
        Changes apply to new purchases in this browser. Existing subscriptions
        keep their accepted terms.
      </p>
      {editor && (
        <Editor
          {...editor}
          plans={plans}
          save={save}
          close={() => edit(null)}
        />
      )}
    </section>
  );
}
