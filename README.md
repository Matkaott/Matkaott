# Matka OTT

Use Node.js 24 and pnpm 10.20.0 at the repository root.

```sh
pnpm install --frozen-lockfile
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
`{"service":"worker","event":"started"}`. No credentials are required.

The [design prototype](prototype/README.md) remains a separate npm project.
