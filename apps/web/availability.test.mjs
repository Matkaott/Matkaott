import { test } from "node:test";
import assert from "node:assert/strict";
import { continuousFrom } from "./app/api/v1/admin/plans/availability.ts";
test("price coverage ignores historical gaps, accepts touching windows and rejects a last expiry", () => {
  const offer = (a, b) => ({ publishedAt: new Date(a), retiredAt: b ? new Date(b) : null });
  const now = new Date(10);
  assert.equal(continuousFrom([], now), false);
  assert.equal(continuousFrom([offer(1, 5), offer(9, 20), offer(20)], now), true);
  assert.equal(continuousFrom([offer(1, 20), offer(21)], now), false);
  assert.equal(continuousFrom([offer(1, 20), offer(11, 25)], now), false);
  assert.equal(continuousFrom([offer(1), offer(5, 18), offer(40)], now), true);
  assert.equal(continuousFrom([offer(1, 20), offer(22, 20), offer(24)], now), false);
});
