import assert from "node:assert/strict";
import { test } from "node:test";
import { startupEvent } from "@matka/contracts";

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
