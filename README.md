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
restarts it on source changes. Job processing awaits the database and queue.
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

The web and worker scaffolds do not connect to PostgreSQL yet. Keep local values in ignored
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

The initial Account table holds a UUID and UTC creation time. Identity fields
and other domain tables belong to later tickets. The application can read and
write accounts. It cannot create tables or read Prisma migration history.
Run test:db on an isolated test database only. CI provisions a disposable
PostgreSQL container, applies migrations twice and checks these permissions.
The first migration has no preceding release to upgrade.

## API v1

Import the Zod schemas and inferred types from `@matka/contracts/v1` in
clients and servers. Keep credentials and authorization decisions on the
server. Route handlers use the server-only `apiError` helper. These responses
use `Cache-Control: no-store`.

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
