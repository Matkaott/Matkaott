export const DEMO_SESSION_KEY = "matka:demo-session:1";
export const DIRECT_DEMO_ACCOUNT_KEY = "demo_direct_preview";
export const PAYMENT_STATUS = Object.freeze({
  pending: "pending",
  failed: "failed",
  confirmed: "confirmed",
});

export const normalizePhone = (phone) =>
  String(phone || "")
    .replace(/\D/g, "")
    .slice(-10);

export async function deriveAccountKey(phone) {
  const bytes = new TextEncoder().encode(normalizePhone(phone));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return (
    "demo_" +
    Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("")
  );
}

const storageKey = (account) => "matka:payment:" + account;

export function getPaymentByKey(account, storage = globalThis.localStorage) {
  if (!account) return null;
  try {
    const record = JSON.parse(storage.getItem(storageKey(account)));
    return record?.offer && Object.hasOwn(PAYMENT_STATUS, record.status)
      ? record
      : null;
  } catch {
    return null;
  }
}

// Every tab checks the last observed attempt inside the same account lock.
async function changePayment(account, storage, change) {
  const key = storageKey(account);
  const update = () => {
    const current = getPaymentByKey(account, storage);
    const next = change(current);
    if (next !== current) storage.setItem(key, JSON.stringify(next));
    return next;
  };
  return globalThis.navigator?.locks
    ? navigator.locks.request(key, update)
    : update();
}

export function beginPaymentByKey(
  account,
  offer,
  auto,
  outcome,
  expectedAttempt,
  storage = globalThis.localStorage,
) {
  return changePayment(account, storage, (current) => {
    if (
      (current?.attempt || 0) !== expectedAttempt ||
      current?.status === "pending"
    )
      return current;
    const retry = current?.status === "failed";
    const now = Date.now();
    return {
      status: outcome,
      attempt: expectedAttempt + 1,
      offer: retry ? current.offer : { ...offer },
      auto: retry ? current.auto : auto,
      createdAt: retry ? current.createdAt : now,
      updatedAt: now,
    };
  });
}

export function resolvePendingByKey(
  account,
  outcome,
  expectedAttempt,
  storage = globalThis.localStorage,
) {
  return changePayment(account, storage, (current) => {
    if (current?.status !== "pending" || current.attempt !== expectedAttempt)
      return current;
    if (outcome !== "confirmed" && outcome !== "failed") return current;
    return { ...current, status: outcome, updatedAt: Date.now() };
  });
}
