import { useMemo, useSyncExternalStore } from "react";
const key = "matka:plans:1";
const initial = JSON.stringify(
  [
    { id: "monthly", name: "Monthly", original: 299, price: 199, days: 30 },
    {
      id: "quarterly",
      name: "Quarterly",
      original: 699,
      price: 499,
      days: 90,
      hot: true,
    },
    { id: "yearly", name: "Yearly", original: 1999, price: 1299, days: 365 },
  ].map((p) => ({ mode: "Both", hot: false, archived: false, ...p })),
);
const snapshot = () => localStorage.getItem(key) ?? initial;
function subscribe(refresh) {
  window.addEventListener("storage", refresh);
  window.addEventListener(key, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(key, refresh);
  };
}
export function usePlans() {
  const raw = useSyncExternalStore(subscribe, snapshot);
  const plans = useMemo(() => JSON.parse(raw), [raw]);
  function update(next) {
    if (snapshot() !== raw)
      throw new Error(
        "Plans changed in another tab. Reopen the editor and try again.",
      );
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(key));
  }
  return { plans, update };
}
export function place(plans, item, index) {
  const rest = plans
    .filter((p) => p.id !== item.id)
    .map((p) => (item.hot ? { ...p, hot: false } : p));
  rest.splice(index, 0, item);
  return rest;
}
export const discount = ({ price, original }) =>
  original > 0 ? Math.round(((original - price) * 10000) / original) / 100 : 0;
export const duration = (days) => (days === 1 ? "1 day" : days + " days");
export const planTitle = (name) =>
  /\bplan$/i.test(name) ? name : name + " Plan";
