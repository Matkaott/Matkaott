# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Matka OTT is a subscription streaming service for India: a viewer site, a staff panel and a background worker. Payments, SMS, uploads and playback are currently simulated and most simulations only work with `MATKA_ENV=development`. `README.md` documents the API and simulation flows. `.docs/README.md` holds the product plan, confirmed decisions and open launch questions; `.docs/02-architecture-data-api.md` describes the target design, not all of it built.

## Commands

Node.js 24 and pnpm 10.20.0, run from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev          # needs MATKA_ENV; viewer at http://localhost:3000, staff at /admin
pnpm lint         # Biome, apps and packages only
pnpm typecheck
pnpm build
pnpm test         # builds first; no database or credentials needed
```

Both apps refuse to start unless `MATKA_ENV` is `development`, `staging` or `production`. In PowerShell: `$env:MATKA_ENV = "development"`.

Tests are plain `node:test` files (`*.test.mjs`) listed by name in each package's scripts, so **add a new test file to the relevant `test`, `test:db` or `test:browser` script** or it will not run. Web tests that start a server use the production build, so run `pnpm build` after changing source.

Run one file or one test, from `apps/web`:

```sh
node --env-file=../../config/.env.development.example --test playback.test.mjs
node --env-file=../../config/.env.development.example --test --test-name-pattern="competing devices" playback.test.mjs
node --conditions=react-server --test api.test.mjs   # needed for tests importing server-only modules
```

Database and browser tests need PostgreSQL 18, plus both `DATABASE_URL` (role `matka_app`) and `MIGRATION_DATABASE_URL` (role `matka_migrate`) for a disposable database, because fixtures remain in it. See "PostgreSQL and Prisma" in `README.md` for provisioning.

```sh
pnpm --filter @matka/database migrate
pnpm --filter @matka/database --filter @matka/worker --filter @matka/web test:db
pnpm --filter @matka/web test:browser   # Chromium via playwright-core
```

CI (`.github/workflows/ci.yml`) also runs `pnpm audit --audit-level high`, startup checks for every profile, and the database and browser suites.

## Architecture

pnpm workspaces with Turborepo:

- `apps/web`: one Next.js App Router app for viewers, staff and the `/api/v1` API.
- `apps/worker`: polls the PostgreSQL job table. Without `DATABASE_URL` it logs a startup event and exits.
- `packages/contracts`: Zod schemas and types shared by client and server (`@matka/contracts/v1`), plus the `MATKA_ENV` startup check.
- `packages/bunny`: server-only Bunny Stream client and signatures. Off until `MATKA_BUNNY_*` is set.
- `packages/database`: Prisma client (`db`), `enqueue`, and homepage draft/publish logic and title publication rules (`@matka/database/title`) shared by web and worker.
- `prototype/`: a separate npm project (Vite), outside the workspace. Follow `prototype/AGENTS.md` when changing it.

The apps import the packages' compiled `dist/` output, so rebuild and restart `pnpm dev` after editing a package. The Prisma client is generated into `packages/database/src/generated` (ignored by git) during the build.

### API routes

Route handlers in `apps/web/app/api/v1` are thin. Logic lives in sibling `server-only` modules such as `commerce.ts`, `admission.ts`, `playback/service.ts` and `admin/staff.ts`. Conventions:

- Parse input with strict Zod objects and return errors through `apiError` (`errors.ts`). New error codes go in both `errorResponse` in the contracts package and the status map there.
- Send `Cache-Control: no-store` on responses.
- Load the database lazily with `await import("@matka/database")` inside handlers. The module validates `DATABASE_URL` on import, and builds and smoke tests run without one.

### Identity

Viewers and staff are entirely separate identities with separate `__Host-` cookies. Only SHA-256 token digests are stored.

- Viewers sign in by OTP (`viewer.ts`, `admission.ts`), with at most two active device sessions.
- Staff use password plus TOTP. Staff routes call `authorize(request, permission, action)` from `admin/staff.ts`, which returns either a `Response` to pass straight back or the database handle and permissions. Changing roles or grants bumps `authzVersion` and invalidates sessions.
- Staff actions write `StaffAuditRecord` rows. Keep request payloads, tokens, contact details and titles out of them.

### Data rules

- The runtime role has narrow, often column-level grants. A new table or newly writable column needs a `GRANT ... TO matka_app` in its migration, or it fails only at runtime. `MIGRATION_DATABASE_URL` is for migrations and fixtures, never a deployed process.
- The Prisma schema is split by domain across `packages/database/prisma/*.prisma`. Migrations contain hand-written SQL (grants, triggers, checks, functions).
- Money is integer minor units (`amountMinor`) and dates are stored in UTC; staff scheduling is shown in IST.
- Plan versions are immutable, and edits append a version. Paid access is derived from `AccessGrant` rows by `paidThrough` in `commerce.ts`. Orders and payment events are idempotent.
- Races are serialized with PostgreSQL advisory locks. OTP admission and playback share a lock keyed on phone number, and state is rechecked after the lock is acquired.
- One playback lease exists per account. Its generation and rotating token reject stale devices.
- Title eligibility (published, available in India, U rating, current IN rights, ready non-trailer asset) is defined once in `packages/database/src/title.ts` and applied by `availability.ts`. Reuse it.
- Homepage saves create a new `HomeVersion` revision. A save or publish against an old revision returns `STALE_REVISION`.

### Background jobs

`Job` is a transactional outbox. Call `enqueue(tx, topic, key, payload)` in the same transaction as the business change, with a stable key for deduplication. Worker handlers go through `runNext` in `apps/worker/src/jobs.ts` and must do all writes with the supplied transaction, within Prisma's five-second limit. Failures retry after 30 seconds, up to five attempts. `home.publish` and `title.publish` have handlers today. The worker also reconciles titles and videos while idle (`apps/worker/src/title.ts`, `video.ts`). Every provider report about a video goes through `reportVideo` in `packages/database/src/asset.ts`.

## Gotchas

- Turborepo passes only the variables listed in `turbo.json` to tasks. `MATKA_MOCK_SMS` and `MATKA_TEST_BUNNY_SECRET` are not listed for `dev`, so to use them run `pnpm --filter @matka/web dev` directly after a build, or add them there.
- Relative imports use `.js` extensions in `packages/database/src` and `.ts` in `apps/worker/src`, which runs directly under Node in development.
