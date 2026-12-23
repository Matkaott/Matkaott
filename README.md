# Matka OTT

Use Node.js 24 and pnpm 10.20.0 at the repository root.

```sh
pnpm install --frozen-lockfile
export MATKA_ENV=development
pnpm dev
```

Open http://localhost:3000 for the viewer. The same Next.js App Router app
denies GET /admin with an uncached 403 pending staff authentication and
authorization. No staff data or actions are available.

The worker emits one JSON startup event and exits. Development watch mode
restarts it on source changes. No production job topics are registered yet.
Both apps consume the event contract and shared TypeScript settings in
packages/. Restart pnpm dev after editing shared packages.

## Verify

```sh
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm --filter @matka/worker start
pnpm --filter @matka/web start
```

The smoke test starts the production server on an ephemeral loopback port
and checks viewer and staff responses. Worker startup should print
`{"service":"worker","event":"started","environment":"development"}`. No credentials are required.

The [design prototype](prototype/README.md) remains a separate npm project.

## Environment isolation

Set MATKA_ENV in the shell before dev or start. In PowerShell use
`$env:MATKA_ENV = "development"`. Both processes reject missing or unknown
values at startup. Keep NODE_ENV under framework control. Build once without
credentials and supply the environment at runtime.

| Profile | MATKA_ENV | Credentials |
| --- | --- | --- |
| Local | development | Local test services only |
| Staging | staging | Separate sandbox accounts and database |
| Production | production | Live accounts and database only |

The files in config/ contain public examples only. To exercise a profile
after building, start a fresh shell with MATKA_ENV unset and run
`node --env-file=config/.env.staging.example apps/worker/dist/index.js`.
Existing process variables override Node env files.

The OTP endpoint and job processor use DATABASE_URL. Keep local values in ignored
.env.local files and inject deployed credentials from the target's secret
store at runtime. Never put secrets in examples, NEXT_PUBLIC_* variables,
startup events, build inputs or shared repository variables. Rotate any
exposed value immediately. A profile label alone cannot isolate resources.

A repository administrator must create GitHub environments named development,
staging and production, set each environment variable MATKA_ENV to its name,
and restrict staging and production deployments to main. Use environment-scoped
secrets only in trusted deployment jobs. Hosted databases and deployment
jobs are pending. CI has read-only contents access and targets no environment.

## CI

Pull requests and pushes to main run the workspace checks above through
pnpm test, plus `pnpm audit --audit-level high` and web and worker startup checks
for all profiles and missing configuration. CI rejects tracked local env
and key filenames. This guard does not inspect arbitrary file contents.

## PostgreSQL and Prisma

Use PostgreSQL 18 and psql on a dedicated local cluster. The bootstrap
creates two cluster-wide login roles once. Run it as a database administrator
against a fresh database. Use different random hex passwords for each role.
The following Bash example assumes local admin access through psql.

```sh
export PGHOST=127.0.0.1 PGPORT=55423 PGUSER=postgres
createdb matka
app=$(openssl rand -hex 24)
migration=$(openssl rand -hex 24)
APP_PASSWORD="$app" MIGRATION_PASSWORD="$migration" \
  psql -X -d matka -v ON_ERROR_STOP=1 -f packages/database/provision.sql
pnpm exec turbo build --filter=@matka/database
MIGRATION_DATABASE_URL="postgresql://matka_migrate:$migration@$PGHOST:$PGPORT/matka" \
  pnpm --filter @matka/database migrate
DATABASE_URL="postgresql://matka_app:$app@$PGHOST:$PGPORT/matka" \
  pnpm --filter @matka/database test:db
```

Save the credentials separately in a private local store before closing the
shell. Only the migration command needs the direct MIGRATION_DATABASE_URL.
Repeat it to verify no migrations remain. The runtime gets only DATABASE_URL.
Use percent-encoded passwords in URLs. Only the sslmode query option is accepted.
Import `db` from `@matka/database` in Node server code. Each process shares a
Prisma client with a maximum of five connections and a five-second connection
timeout. Budget connections across all replicas before hosting.

Each account has one shared profile, backfilled for existing rows and created
on insert. The application can update preferences but cannot remove or
reassign profiles. Phone numbers are unique in E.164 form when present.
Legacy accounts without a number cannot be found by phone. The application
cannot create tables or read Prisma migration history.
Run test:db on an isolated test database only. CI provisions a disposable
PostgreSQL container, applies migrations twice and checks these permissions.
The job migration also upgrades databases with just the initial Account table.

## API v1

Import the Zod schemas and inferred types from `@matka/contracts/v1` in
clients and servers. Keep credentials and authorization decisions on the
server. Route handlers use the server-only `apiError` helper. These responses
use `Cache-Control: no-store`.

- `POST /api/v1/otp/challenges` accepts `{"phone":"9876543210"}` (India by
  default, or include an international + prefix). For isolated local testing
  set MATKA_ENV=development, DATABASE_URL and a six-digit MATKA_MOCK_OTP
  in the environment before starting the server. This simulates delivery
  with a preset code. No SMS is sent. Other profiles return 503.
  A 201 response includes challengeId and retryAfterSeconds. Challenges
  expire in five minutes. A resend supersedes the previous challenge.
  Allow 30 seconds between requests and three per number per rolling
  15 minutes. Run `pnpm --filter @matka/web test:db` after building with
  a migrated disposable database available at test time. Verification
  and session issuance are tracked in #28. Test challenges remain in the
  disposable database until it is discarded.
- `GET /api/v1/plans?limit=20&offset=0` returns `items` and a `page` with
  limit, offset and nextOffset. Pass nextOffset as offset until it is null.
  Defaults are 20 and 0. Supply each parameter once using unsigned decimal
  integers, with a limit of 1–100. The list is empty pending offer publishing.
- `POST /api/v1/admin/uploads` denies all grants until staff authorization
  is available. Caller-supplied roles have no authority.

Handled errors use `{"error":{"code":"INVALID_REQUEST"}}`. Correct invalid
requests (400), obtain permission for FORBIDDEN (403), and surface
INTERNAL_ERROR (500) without exposing diagnostics. For RATE_LIMITED (429)
and UNAVAILABLE (503), wait at least `error.retryAfterSeconds` seconds,
also sent as Retry-After. Retry only safe or idempotent operations.
The delay convention does not itself implement rate limiting.

Run `pnpm exec turbo test --filter=@matka/web` to build and check API
responses, permissions, retry headers and the server-only import boundary.

## Transactional jobs

The PostgreSQL Job table doubles as the outbox. In the same Prisma transaction
as the business change, call `await enqueue(tx, topic, key, payload)` from
`@matka/database`. Use a stable key for each event. The first insert wins.
A duplicate returns false and leaves the original payload intact, even after
completion. Producers must separately guard their own business writes.

A worker handler calls `runNext(topic, handle)` from `apps/worker/src/jobs.ts`
once per claim. It skips locked rows and returns idle when none are due.
Use the supplied transaction for all handler writes. A successful handler
commits its effects and completion together. A thrown error rolls back the
handler's writes, then schedules a retry after 30 seconds. Five failed attempts
leave the row incomplete with attempts = 5 for inspection. Completed rows
retain their keys for deduplication.

Keep handlers short enough for Prisma's five-second transaction timeout.
A crash or aborted transaction releases the claim without recording an attempt.
External effects require the same idempotency key at the destination.
The startup command only checks configuration until a domain handler exists.

Run `pnpm build`, then set DATABASE_URL for an isolated migrated database
and run `pnpm --filter @matka/worker test:db`. Tests use unique topics and
leave job records in that database. CI discards the container after testing.
