import test from "node:test";
import assert from "node:assert/strict";
import { place, discount, planTitle, duration } from "../src/plans.js";

const plans = [
  { id: "a", hot: true },
  { id: "b", hot: false },
];
test("reordering preserves identities and the badge", () => {
  const next = place(plans, plans[1], 0);
  assert.deepEqual(next, [plans[1], plans[0]]);
});
test("new featured plan takes the badge without modifying the original list", () => {
  const next = place(plans, { id: "c", hot: true }, 1);
  assert.deepEqual(
    next.map((p) => p.id),
    ["a", "c", "b"],
  );
  assert.deepEqual(
    next.filter((p) => p.hot).map((p) => p.id),
    ["c"],
  );
  assert.equal(plans[0].hot, true);
});
test("discounts follow effective prices and labels handle a one-day plan", () => {
  assert.equal(discount({ original: 699, price: 499 }), 28.61);
  assert.equal(discount({ original: 499, price: 499 }), 0);
  assert.equal(planTitle("Weekend Plan"), "Weekend Plan");
  assert.equal(duration(1), "1 day");
});
