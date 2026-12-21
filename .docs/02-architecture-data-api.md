# 02 · Architecture, data and API contracts

[Back to project plan](README.md) · [Original Page](https://chatgpt.com/space/page_0ce6726b8bd4819182c84f7847f2e765)

Next.js for viewer and staff web, a shared backend in one monorepo, React Native later, PostgreSQL and Prisma are confirmed. The implementation details below are recommendations.

# System boundaries

Viewer web and admin web → shared application services in TypeScript → PostgreSQL via Prisma. Future React Native clients call the same versioned API. The backend authorizes playback. Bunny delivers video directly to the device. A worker processes jobs and verified provider events.

- **Repository.** Use pnpm workspaces and Turborepo. Start with one Next.js App Router deployment with separate viewer and staff routes, a worker process and a future Expo app. Share validated contracts, API client, domain rules, analytics definitions and design tokens. Keep database code and credentials in server-only packages. Separate browser and mobile player components.

- **Web stack.** Use TypeScript, Tailwind CSS, accessible components such as shadcn/ui for staff tools and Zod at request boundaries. Use Next.js Route Handlers under /api/v1. Server-rendered pages may call the same application services directly. Keep business logic outside HTTP handlers. Split off a dedicated API service only when scaling or deployment independence justifies it.

- **Infrastructure.** Start with managed Node hosting, a worker and managed PostgreSQL in the same suitable region near Indian viewers. Use pooled connections, automated backups and separate migration credentials. Store poster originals and generated crops in object storage with CDN delivery. Start with a PostgreSQL job table and transactional outbox. Add Redis only after measuring contention or shared cache needs.

- **Mobile.** Build one React Native application for both platforms with Expo development builds and [Bunny’s native SDK](https://bunny.net/docs/stream/react-native-sdk). Separate Swift and Kotlin apps would duplicate most product work. Reserve platform-specific modules for verified gaps. Keep staff tools web-only. Support old API clients during app updates.

# Data ownership and constraints

Use stable internal IDs, UTC timestamps and explicit market timezones for display and scheduling. Use integer minor currency units with ISO currency codes. Preserve the accepted plan terms and receipt independently of later edits. Enforce referential integrity through migrations.

- **Identity.** Account → one viewer profile, many login challenges and device sessions. Store a normalized country-coded phone number under access controls. Model the self-declaration with timestamp and copy version. Keep separate staff identities, roles, permission grants and audit records.

- **Catalogue.** Title → seasons → episodes for series. Link standalone titles and episodes to video assets. Represent trailers separately with a parent title and preview approval. Store provider library and video IDs, upload state, captions, artwork, rating, availability windows, cast and genre links. Uniquely constrain season and episode numbering within their parents.

- **Merchandising.** Homepage → immutable published versions → ordered sections → source rules or curated items. Keep schedule, author, revision and publication history. Recheck availability while rendering. Viewer watchlist and progress are unique per profile and playable item.

- **Commerce.** Plan → immutable plan versions → offers. Order → payment attempts → provider events and refunds. Subscription references its accepted version, authorized renewal schedule and migration state. Access grants record start, end, reason and source transaction. Derive paid-through time from valid grants. Keep settlement, mandate and viewing access separate.

- **Playback.** Maintain one active playback lease per account with a device ID, generation, expiry and heartbeat. Serialize device admission and lease replacement per account. Two simultaneous requests must never create two valid current leases.

- **Recommendations.** Separate visible history, personal ranking signals and anonymous counters. Keep expiring event data separate from staff audit logs. Use a deletion generation to prevent delayed jobs restoring cleared data. Maintain model versions and ranking evaluations.

# Representative API contracts

All paths below follow /api/v1. Check identity, permission and resource ownership at the server. Use consistent error codes, pagination and retry guidance. Never return signing credentials.

- **Sign-in.** POST /otp/challenges returns a challenge reference and retry time. POST /otp/verify returns the next permitted step. At the device limit, issue a narrowly scoped replacement challenge. POST /devices/replace revokes the chosen session and admits the new one atomically.

- **Browse.** GET /plans returns market offers and eligibility. GET /home returns the published version and permitted sections. GET /titles/{id} returns metadata and allowed actions. Keep private responses out of shared caches.

- **Purchases.** POST /orders accepts an offer version and request key. Recalculate totals and eligibility on the server. GET /orders/{id} returns pending, paid, failed or refunded status. POST /subscriptions/switch and /subscriptions/cancel record confirmed intent. Use separate endpoints for provider callbacks.

- **Watch.** POST /playback/sessions checks access and returns a short-lived playback grant or a conflict with a safe device label. POST /playback/transfer requires the observed lease generation and confirmation. A stale confirmation gets a fresh conflict. Heartbeat, progress and stop operations apply only to the current lease.

- **Privacy.** POST /history/clear accepts a title or all titles and the selected removal mode. Return a completion state while background cleanup proceeds. Immediately exclude affected activity from personalized staff reports.

- **Staff.** POST /admin/uploads issues a scoped upload authorization. POST /admin/home/versions/{id}/publish takes a revision and optional schedule. Separate permission checks protect grants, refunds, role changes and analytics exports.

# Evidence required

Test migrations from an empty database and the preceding release. Exercise duplicate callbacks, simultaneous device requests, stale publish revisions and revoked users. Prove the same account and lease rules through browser and API tests. Measure peak database connections, job backlog and response times before adding infrastructure.
