import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseUrl } from "./dist/connection.js";

test("reject missing, swapped and overridden credentials without disclosing them", () => {
  const app = "postgresql://matka_app:marker@localhost/matka";
  const migration = "postgresql://matka_migrate:marker@localhost/matka";
  for (const url of [undefined, migration, `${app}?user=matka_migrate`]) {
    assert.throws(() => databaseUrl(url, "matka_app"), /^Error: Expected a PostgreSQL URL for matka_app with a password and database name$/);
  }
  assert.throws(() => databaseUrl(app, "matka_migrate"), /Expected a PostgreSQL URL for matka_migrate/);
});
