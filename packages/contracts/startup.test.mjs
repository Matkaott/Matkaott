import assert from "node:assert/strict";
import { test } from "node:test";
import { startupEvent } from "@matka/contracts";
import { phoneNumber } from "@matka/contracts/v1";

test("phone input defaults to India and normalizes explicit international numbers", () => {
  assert.equal(phoneNumber.parse("98765 43210"), "+919876543210");
  assert.equal(phoneNumber.parse("+91-98765-43210"), "+919876543210");
  assert.equal(phoneNumber.parse("+44 20 7946 0018"), "+442079460018");
  for (const input of ["call +91 9876543210", "+000", "12345", "9876543210 ext 4", null]) {
    assert.equal(phoneNumber.safeParse(input).success, false);
  }
});

test("startup rejects missing or unknown environments without logging the value", () => {
  for (const value of [undefined, "", "prod", "secret-value"]) {
    assert.throws(() => startupEvent("worker", value), {
      message: "Set MATKA_ENV to development, staging or production",
    });
  }
});

test("startup records only the selected environment and service", () => {
  for (const environment of ["development", "staging", "production"]) {
    assert.deepEqual(startupEvent("web", environment), {
      service: "web", event: "started", environment,
    });
  }
});
