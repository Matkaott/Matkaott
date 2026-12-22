import assert from "node:assert/strict";
import { test } from "node:test";
import { errorResponse, pageQuery, plansResponse } from "@matka/contracts/v1";
import { apiError } from "./app/api/v1/errors.ts";

test("retry guidance agrees with HTTP and never permits a zero delay", async () => {
  for (const [code, status] of [["RATE_LIMITED", 429], ["UNAVAILABLE", 503]]) {
    const error = { code, retryAfterSeconds: 30 };
    const response = apiError(error);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("retry-after"), "30");
    assert.deepEqual(await response.json(), { error });
    assert.equal(errorResponse.safeParse({ error: { code, retryAfterSeconds: 0 } }).success, false);
  }
});

test("plan pages exclude private fields and use integer minor currency units", () => {
  const page = { ...pageQuery.parse({}), nextOffset: 20 };
  assert.deepEqual(page, { limit: 20, offset: 0, nextOffset: 20 });
  const item = { offerVersion: "v1", amountMinor: 9900, currency: "INR", eligible: true };
  const valid = (offer) => plansResponse.safeParse({ items: [offer], page }).success;
  assert.equal(valid(item), true);
  assert.equal(valid({ ...item, signingKey: "private" }), false);
  assert.equal(valid({ ...item, amountMinor: 9.5 }), false);
});
