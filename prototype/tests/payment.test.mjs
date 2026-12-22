import test from "node:test";
import assert from "node:assert/strict";
import {
  beginPaymentByKey,
  deriveAccountKey,
  getPaymentByKey,
  resolvePendingByKey,
} from "../src/payment.js";

function storage() {
  const records = new Map();
  return {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value),
  };
}

const offer = {
  id: "quarterly",
  name: "Quarterly",
  price: 499,
  days: 90,
  mode: "Both",
};

test("a pending attempt survives repeated checkout and resolves only once", async () => {
  const store = storage();
  const key = await deriveAccountKey("1111111111");
  const first = await beginPaymentByKey(key, offer, false, "pending", 0, store);
  assert.deepEqual(
    await beginPaymentByKey(key, offer, false, "confirmed", 0, store),
    first,
  );
  const receipt = await resolvePendingByKey(key, "confirmed", 1, store);
  assert.equal(receipt.attempt, 1);
  assert.equal(receipt.status, "confirmed");
  assert.deepEqual(await resolvePendingByKey(key, "failed", 1, store), receipt);
  assert.deepEqual(
    await beginPaymentByKey(key, offer, false, "confirmed", 0, store),
    receipt,
  );
  assert.equal(
    getPaymentByKey(await deriveAccountKey("2222222222"), store),
    null,
  );
});

test("retry uses the original terms and ignores a stale resolution from the earlier attempt", async () => {
  const store = storage();
  await beginPaymentByKey("example", offer, true, "failed", 0, store);
  const retry = await beginPaymentByKey(
    "example",
    { ...offer, price: 799 },
    false,
    "pending",
    1,
    store,
  );
  assert.equal(retry.attempt, 2);
  assert.deepEqual(retry.offer, offer);
  assert.equal(retry.auto, true);
  assert.deepEqual(
    await resolvePendingByKey("example", "failed", 1, store),
    retry,
  );
  assert.equal(
    (await resolvePendingByKey("example", "failed", 2, store)).status,
    "failed",
  );
});
