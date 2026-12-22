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

No service currently requires a secret. Keep future local values in ignored
.env.local files and inject deployed credentials from the target's secret
store at runtime. Never put secrets in examples, NEXT_PUBLIC_* variables,
startup events, build inputs or shared repository variables. Rotate any
exposed value immediately. A profile label alone cannot isolate resources.

A repository administrator must create GitHub environments named development,
staging and production, set each environment variable MATKA_ENV to its name,
and restrict staging and production deployments to main. Use environment-scoped
secrets only in trusted deployment jobs. Hosting, databases and deployment
jobs are pending. CI has read-only contents access and targets no environment.

## CI

Pull requests and pushes to main run the workspace checks above through
pnpm test, plus `pnpm audit --audit-level high` and web and worker startup checks
for all profiles and missing configuration. CI rejects tracked local env
and key filenames. This guard does not inspect arbitrary file contents.
