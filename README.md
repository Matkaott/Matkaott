# Matka OTT

Use Node.js 24 and pnpm 10.20.0 at the repository root.

```sh
pnpm install --frozen-lockfile
export MATKA_ENV=development
pnpm dev
```

Open http://localhost:3000 for the viewer. The same Next.js App Router app
protects /admin with a separate staff session and server-side permissions.
See [staff authentication and roles](.docs/staff-auth.md).

Without DATABASE_URL the worker emits one JSON startup event and exits. With DATABASE_URL it polls the homepage and title publication queues. Development watch mode
restarts it on source changes.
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

After `pnpm build`, set DATABASE_URL and MIGRATION_DATABASE_URL for the
same disposable database and run the integration suites together.

```sh
pnpm --filter @matka/database --filter @matka/worker --filter @matka/web test:db
```

The web tests use the migration role only to prepare and inspect fixtures.
The application runs as matka_app. Never supply the migration URL to a deployed
web or worker process. Test records remain until the database is discarded.

To back up, restore or rehearse recovery, follow [Backup and recovery](.docs/recovery.md).

## API v1

### Simulated playback and encoding

These routes require MATKA_ENV=development. After migrating and building, run
`pnpm --filter @matka/web test:db` for HTTP tests against disposable PostgreSQL
and `pnpm --filter @matka/web test:browser` for the Chromium device and checkout journeys.

POST JSON to `/api/v1/playback/sessions` with `assetId` and the viewer cookie.
The simulation requires a current access grant, an age-v1 declaration, a ready
non-trailer asset, a published U-rated title available in India and current IN rights.
A 201 returns an opaque token, generation and expiry. Send generation and token to
`/api/v1/playback/heartbeat` before expiry and use the rotated token for subsequent
heartbeats or `/api/v1/playback/stop`. The lease lasts at most 60 seconds and
cannot outlive access, rights or the device session. A 409 on start identifies
the active device. After confirmation, send its generation, the requested assetId
and `confirmed: true` to `/api/v1/playback/transfer`. A stale generation cannot take over.

POST simulated encoding events to `/api/v1/bunny/callbacks` with the fields Bunny
sends: `VideoLibraryId`, `VideoGuid`, `EventId`, numeric `Status` and `Timestamp`.
Sign the exact body with HMAC-SHA256 using MATKA_TEST_BUNNY_SECRET and send the
lowercase hex digest in X-BunnyStream-Signature, with
X-BunnyStream-Signature-Version `v1` and X-BunnyStream-Signature-Algorithm
`hmac-sha256`. The test sets its own secret. See [Video status](#video-status).

With the disposable migration URL set, run `pnpm --filter @matka/web seed:playback`
once. The browser test seeds this fixture automatically. Sign in and finish a
simulated payment with an age declaration. Home shows **Between Horizons**, a
two-episode U-rated series using original synthetic WebM clips. Open a second
tab to test **Watch here**. The original player stops on its next lease check
(every eight seconds during normal operation) or when the grant expires.

POST the current generation and token to `/api/v1/playback/progress` with whole
`seconds`. The server derives the profile and asset from the session and lease.
A new grant includes `resumeSeconds`, `durationSeconds` (null until the provider
reports it) and `delivery`: `CLIP` for a built-in demo clip or `STREAM` for
[signed streaming](#signed-streaming). For a clip, POST the same credentials to
`/api/v1/playback/media` with numeric `quality` of 180 or 360 for a demo clip.
The player buffers the full 30-second clip. Auto retries at 180p if 360p takes
over 1.5 seconds. Previously buffered bytes cannot be revoked. The overlay
is a visible session reference and can be removed by the client.

### My List and Continue Watching

Both are kept on the account, so both devices see the same titles. `GET`, `POST`
and `DELETE /api/v1/watchlist` read and change My List.

`GET /api/v1/continue-watching` returns part-watched titles, latest first, with
the percentage watched and, for a series, the episode to watch next. An item
counts as finished at 95 per cent. A finished episode hands over to the next
unfinished one, and a title with nothing left is left out. Reading needs paid access, and only
titles the viewer may still watch are listed. `DELETE` with `titleId` hides a
title until it is watched again. The saved position is kept, and a player
repeating the same position does not count as watching.

Positions come from the demo clips and from signed streams, both in development
only.

### Video uploads

Set `MATKA_BUNNY_LIBRARY_ID` and `MATKA_BUNNY_API_KEY` for one Bunny Stream
library and the staff panel replaces the simulated upload with a real one. Use a
separate private library for each environment. Without both values nothing is
sent to Bunny.

In the Library, choose **Add video** or **Add trailer**, then pick a file. The
server creates a Bunny video named after the asset ID, links it to the asset and
signs an upload for that video only. The browser sends the file straight to
Bunny with [resumable uploads](https://bunny.net/docs/stream/tus-resumable-uploads)
and never sees the API key. The file goes in 8 MB pieces, because Bunny keeps only
completed ones. Lost connections retry by themselves, from the last completed piece. To continue
after a pause or reload, choose the same file again. A permission lasts one hour,
and Bunny discards a part-sent upload once the permission that began it has expired. An
upload that takes longer than that starts from the beginning, so a film needs a connection
that can send it within the hour. A failed video is replaced by
a new one, and the failed one stays in Bunny for inspection.

Uploading to a live or scheduled title also needs `publish.write`, because its
video becomes available once processed. An approved title returns to draft.

`apps/web/uploads.test.mjs` and `apps/web/upload-journey.test.mjs` run against a
local stand-in for Bunny in `fake-bunny.mjs`. A synthetic clip has been uploaded to
a real library by hand. A cleared title is still to be tried
([issue 13](https://github.com/Matkaott/Matkaott/issues/13)).

### Video status

Set `MATKA_BUNNY_READ_ONLY_KEY` to the library's read-only API key and point the
library's webhook at `https://<host>/api/v1/bunny/callbacks`. Every callback is
checked against its signature before it is read. Each event counts once. One that
happened before the last applied event changes nothing, so late retries are safe.
A ready video stays ready unless Bunny reports it deleted. Then the asset is marked
failed, leaves the catalogue and accepts a new upload.

With `MATKA_BUNNY_LIBRARY_ID` and `MATKA_BUNNY_API_KEY` set, the worker also asks
Bunny about its videos every five minutes, so a lost callback cannot leave one
stuck. It fetches the running time once a video is ready. Neither route publishes
a title.

Bunny accepts a new file for a finished video while an upload permission for it is
still valid, and keeps the same video ID. The worker compares the SHA-256 hash Bunny
reports (`originalHash`) with the one it first saw. If the file changed, a title that
was approved, scheduled or published returns to review and leaves the catalogue, for a
series as a whole. A replaced trailer loses only its preview approval. The title's
history records `video_replaced`. A callback about a finished video prompts this check
within seconds. Without callbacks it can take five minutes, or longer with more than
about 600 videos. It cannot work if Bunny reports no hash for the original file.

Both follow [Bunny's webhook format](https://bunny.net/docs/stream/webhooks) and are
tested with a local stand-in. Real signed callbacks for one upload, from its start to
ready, also passed a manual test. Real failure and deletion callbacks have not.

### Signed streaming

Set `MATKA_BUNNY_CDN_HOST` (the library's pull zone, such as `vz-….b-cdn.net`) and
`MATKA_BUNNY_CDN_KEY` (its token authentication key) alongside
`MATKA_BUNNY_LIBRARY_ID`. Switch on token authentication for that pull zone, or
unsigned links will work too.

In the Stream library itself, switch on embed view token authentication and switch
off direct play. Otherwise Bunny's own embed and play pages hand out working signed
links to anyone who knows the library and video IDs, without our sign-in or payment
checks. Check both settings again for every new library.

POST the current generation and token to `/api/v1/playback/stream` for the asset's
adaptive stream. It repeats every playback check, then returns `url` and
`expiresAt`. The link covers one video's folder, works only from India and ends
with the lease, 60 seconds at most. Ask again after each heartbeat. Video already
buffered, and a link already issued, last until that time even after a takeover.

This works in development only. Live use waits for the age policy
([issue 11](https://github.com/Matkaott/Matkaott/issues/11)) and a test on a cleared
title ([issue 13](https://github.com/Matkaott/Matkaott/issues/13)). Until then only
`U` titles pass.

The player streams every title that is not a demo clip, using the light build of
[hls.js](https://github.com/video-dev/hls.js) (Apache-2.0), which loads only when a
stream starts (about 120 KB compressed). It asks for a new link after each heartbeat and
puts the newest token on every playlist and segment request, so a film plays on past any one
link. Safari's built-in HLS cannot do that, so iPhones need iOS 17.1 or later. It
loads at most about 30 seconds ahead. If the delivery network refuses a request, the
player stops, says so and offers a retry. Streams have no captions yet.

`apps/web/stream-journey.test.mjs` plays a synthetic clip in Chromium through a
stand-in pull zone (`fake-stream.mjs`) that checks each link's signature and expiry.
The same kind of clip has also been played from a real Bunny library by hand, past the expiry
of its first link. A cleared title is still to be tried
([issue 13](https://github.com/Matkaott/Matkaott/issues/13)).

### Artwork storage

Artwork files stay in PostgreSQL until a Bunny storage zone is set, so local work needs
no account. Use a separate zone for each environment.

| Variable | Value |
| --- | --- |
| `MATKA_BUNNY_STORAGE_ZONE` | Storage zone name |
| `MATKA_BUNNY_STORAGE_KEY` | The zone's password, not the account API key |
| `MATKA_BUNNY_STORAGE_HOST` | The zone's hostname, such as `sg.storage.bunnycdn.com`. Defaults to `storage.bunnycdn.com` |
| `MATKA_BUNNY_IMAGE_HOST` | Hostname of a pull zone in front of the storage zone |
| `MATKA_BUNNY_IMAGE_KEY` | That pull zone's token authentication key |

Give the web app and the worker the storage values. Only the web app needs the image values.
**Switch on token authentication for the pull zone before connecting it.** The zone also holds
originals, which unsigned links would expose.

With storage set, an upload sends the original and its four crops to
`/artwork/{artworkId}/{kind}` and is saved only once Bunny has confirmed each file's checksum. The
worker moves older artwork across, one every five seconds, and empties its database copy only after
the same confirmation. After a failure it waits five minutes. There is no way back to the database, so
keep the storage values set from then on.

Viewers ask for the same `/api/v1/artwork` address as before. After the usual checks it redirects
to a signed link for that crop, which works for 30 to 60 minutes. A link already issued lasts until then,
even if the title is withdrawn. Without the image values the server passes crops on itself. Staff always
read through the server, originals included. An upload that fails part way can leave unused files in the zone.

`apps/web/artwork-storage.test.mjs` and `apps/worker/artwork.test.mjs` use a local stand-in for the
[storage API](https://bunny.net/docs/storage/http) in `fake-storage.mjs`. A real zone is still to be tried
([issue 53](https://github.com/Matkaott/Matkaott/issues/53)).

### Similar titles

`GET /api/v1/titles/{id}/similar` returns up to 20 titles like the given one, closest first, for
signed-in viewers. It lists only titles they may watch now, and is empty when nothing is alike enough. No
screen uses it yet. The "Because you watched" row also needs viewing history.

The worker turns each released title's synopsis, name and genres into 384 numbers with a language model,
and repeats it after every change. The model runs inside the worker, so no title text leaves it. Drafts
are not read. It is off until the worker has the model files (135 MB). Download them once
per machine or image build:

```sh
export MATKA_MODEL_DIR=/path/to/model
pnpm --filter @matka/worker model
```

Then start the worker with the same `MATKA_MODEL_DIR`. Allow it about 600 MB of memory: it peaked at
590 MB while loading the model and settled near 300 MB on a laptop. The model is
[paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2)
(Apache-2.0) in [a compressed build](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2).
Files are pinned by revision and checksum. To change the model or its input text, change `embeddingModel` in
`packages/database/src/similar.ts` too, and the worker redoes every title.

With `MATKA_MODEL_DIR` set, `pnpm --filter @matka/worker test:model` checks the real model on 32
invented English and Hindi titles. CI does not run it.

A lookup compares every available title, which took about 40 ms for 500 titles and 400 ms for 5,000 on a
laptop. Past a few thousand titles, add an index with [pgvector](https://github.com/pgvector/pgvector),
which plain PostgreSQL 18 does not include.

### Release check

`apps/web/release.test.mjs` (in `test:db`) walks a series, a film, a short film and their trailers through a scheduled release, a scheduled homepage, a rollback and a withdrawal, checking every place a viewer could meet them. `apps/web/home-journey.test.mjs` (in `test:browser`) draws all eight homepage layouts at 320, 390, 768 and 1366 pixels. A release announced as coming soon shows its artwork before it can be watched.

Still open before launch: approved artwork, signed video delivery, and a check on Safari and real phones.

### Trailers

A viewer signed in by OTP can watch a trailer without a plan or age declaration.
`GET /api/v1/titles/{id}/trailer` returns the clip, and `GET /api/v1/trailers`
names the most recently changed one for the plans screen. Both need an approved,
ready trailer on a title that passes the usual availability rule. Video loads
only when the viewer asks for it.

Only simulated `matka-demo` trailer assets can be delivered, in development, and
every one plays the same demo clip. Signed delivery is still outstanding.

Live use of signed adaptive streaming, watermark approval and
age and territory policy approval remain outstanding.

### Viewer and staff APIs

Import the Zod schemas and inferred types from `@matka/contracts/v1` in
clients and servers. Keep credentials and authorization decisions on the
server. Route handlers use the server-only `apiError` helper. These responses
use `Cache-Control: no-store`.

- `POST /api/v1/otp/challenges` accepts `{"phone":"9876543210"}` (India by
  default, or include an international + prefix). For isolated local testing
  set MATKA_ENV=development, DATABASE_URL and a six-digit MATKA_MOCK_OTP
  in the environment before starting the server. This simulates delivery
  with a preset code. No SMS is sent. Other profiles return 503.
  A live sender still needs an approved provider, sender and template
  ([issue 15](https://github.com/Matkaott/Matkaott/issues/15)) and belongs in
  `apps/web/app/api/v1/otp/sms.ts`.
  A 201 response includes challengeId and retryAfterSeconds. Challenges
  expire in five minutes. A resend supersedes the previous challenge.
  Allow 30 seconds between requests and three per number per rolling
  15 minutes.
- `POST /api/v1/otp/verify` takes the challengeId and six-digit code as JSON.
  After five wrong guesses, expiry, supersession or consumption, verification
  fails. Mock verification is development-only. Success returns next = plans
  or home and rotates the 30-day secure, HTTP-only viewer cookie.
  A returning browser with an active cookie rotates only its own session,
  including at the two-device limit. For a third browser the response contains next = replace,
  safe device labels, sign-in times and a five-minute replacement cookie.
  Cancel by discarding the prompt. No existing session changes until
  `POST /api/v1/devices/replace` accepts a listed deviceId with that cookie.
  The replacement cookie grants no access to subscriber APIs.
- `GET /api/v1/plans?limit=20&offset=0` returns `items` and a `page` with
  limit, offset and nextOffset. Pass nextOffset as offset until it is null.
  Defaults are 20 and 0. Supply each parameter once using unsigned decimal
  integers, with a limit of 1–100. Only signed-in viewers can see prices.
- `POST /api/v1/admin/uploads` with `{"assetId":"…"}` needs the media.upload
  permission. It returns 503 until Bunny is configured, then a one-hour signature
  for that asset's video. See [Video uploads](#video-uploads). Caller-supplied
  roles have no authority.

Handled errors use `{"error":{"code":"INVALID_REQUEST"}}`. Correct invalid
requests (400), obtain permission for FORBIDDEN (403), and surface
INTERNAL_ERROR (500) without exposing diagnostics. For RATE_LIMITED (429)
and UNAVAILABLE (503), wait at least `error.retryAfterSeconds` seconds,
also sent as Retry-After. Retry only safe or idempotent operations.
The delay convention does not itself implement rate limiting.

Run `pnpm exec turbo test --filter=@matka/web` to build and check API
responses, permissions, retry headers and the server-only import boundary.

## Development checkout

Use fictional data in an isolated development database. The integration
test in [commerce.test.mjs](apps/web/commerce.test.mjs) creates a plan,
version and INR offer. The runtime can read those terms but cannot edit them.
The simulation uses the proposed 395-day prepaid cap unless overridden by
MATKA_MAX_PREPAID_DAYS. A pack is refused before any charge when the days
left, rounded up, plus its duration exceed the cap. `GET /api/v1/plans` then
gives `eligibleFrom`, the time it fits, or null when waiting will not help.
Lowering the cap never shortens access already bought. No prices, commercial policies or declarations
are approved for live use by this configuration.

1. Send the viewer session cookie with requests. Pass the offerVersion from
   `GET /api/v1/plans` as offerId to `POST /api/v1/quotes`. Quotes last ten minutes.
2. After explicit confirmation of “I confirm that I am 18 years old or older.”
   send `{"copyVersion":"age-v1","declared":true}` to `POST /api/v1/age-declarations`.
   This records the test declaration only.
3. Send offerId, quoteId, ageDeclarationId and a stable requestKey to
   `POST /api/v1/orders`. Replay the same request after an uncertain result.
   Use `GET /api/v1/orders/{orderId}` to check the status.
4. Set MATKA_TEST_PAYMENT_SECRET to a private test value on the development
   server and test sender only. Send it in X-Test-Payment-Secret to
   `POST /api/v1/payments/simulated/notify` with JSON fields orderId, attemptId,
   eventId, amountMinor, currency and success. The browser never receives
   this secret. Repeated success events cannot add paid time twice. A success that
   arrives after a failure for the same order still counts. A later failure is refused.

The simulator records initial recurring subscriptions. It performs no real
charges, mandate changes or renewals. The receipt job stays queued.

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
With DATABASE_URL configured, the worker processes the `home.publish` and `title.publish` topics.

Run `pnpm build`, then set DATABASE_URL for an isolated migrated database
and run `pnpm --filter @matka/worker test:db`. Tests use unique topics and
leave job records in that database. CI discards the container after testing.

## Development workspace

Open `/admin` with a provisioned staff identity and MFA. It opens the Overview, which shows each account only the figures and tasks its permissions cover; revenue and payments need `commerce.read` (Finance and Super Admin). Publishers can inspect the library. Editing requires `catalogue.write`; include `catalogue.read` for the library tab. Support starts with masked lookup and session revocation. Only Super Admin has subscriber editing, suspension, complimentary grants and extensions by default. Assign these permissions individually through Staff access as needed. Role changes invalidate affected sessions.

Open `/` and sign in with the configured local OTP to review pricing. After placing an order, use the simulated notification described above from a separate test sender. The pending page polls for server confirmation. Send success false to test retry, or true to see the receipt. Prototype artwork is served only with `MATKA_ENV=development`. Saving a homepage revision leaves the live version unchanged. Artwork crops stay in the database pending CDN configuration.

### Browsing and searching titles

`GET /api/v1/titles` needs a viewer session. It returns only titles viewers may watch now, using the same availability rule as the homepage and playback. All filters are optional and combine:

- `q` matches part of a title, genre or cast name. Title matches come first.
- `genre` and `cast` match one whole genre or cast name, ignoring case.
- `format` is `Series`, `Film` or `Short film`.
- `limit` (1 to 100, default 20) and `offset` select a page. `page.nextOffset` is null on the last page.

Unknown, repeated or invalid parameters return `INVALID_REQUEST`.

### Publishing titles

Open a title in the Library to see its Publication panel. A title can be approved or published only when all of these hold:

- Processed video that is not a trailer. A series needs one for every episode.
- An India rights window that is open now.
- The rating `U`, at least one content descriptor and **Available in India**.

Any other rating stays blocked until the age policy is agreed ([issue 11](https://github.com/Matkaott/Matkaott/issues/11)). Editors with `catalogue.write` choose **Submit for review**. Staff with `publish.write` approve, publish, schedule, return or withdraw the title, and may publish a draft directly. The same steps are `POST /api/v1/admin/library/{titleId}/{submit|approve|publish|return|schedule|withdraw}` with the current `revision` and an optional `note`. An outdated revision returns `STALE_REVISION` and an incomplete title returns `NOT_READY` with the missing items.

Every edit and step adds a revision showing who made it. Editing an approved title returns it to draft. Editing a published title also needs `publish.write`, goes live at once, and returns the title to draft if it no longer meets a requirement. The exception is video: a new episode can be added to a live series, and it becomes available when its video is ready. Notes appear in the title history and stay out of the audit log. Approving a trailer for preview is a separate step and adds no title revision.

**Schedule release** takes `publishAt`, an ISO time with an offset (the panel uses India time). The title must meet every requirement as of that time, so rights may start at the release. Editing a scheduled title needs `publish.write`. Editing or returning it cancels the schedule, and scheduling again replaces it. When the release is due the worker rechecks the requirements and the scheduler's `publish.write` permission, and returns the title to draft if either fails. **Withdraw** takes a live title off sale.

While idle the worker also withdraws live titles whose India rights have all ended, and returns a scheduled title to draft once its release job has used all five attempts.

Removing or ending rights by editing a live title returns it to draft, the same as any lost requirement; **Withdraw** is the explicit revocation. Trailer approval flags survive withdrawal and expiry, so trailer playback ([issue 70](https://github.com/Matkaott/Matkaott/issues/70)) must also check that the title is eligible.

### Discovery preview

In development, open Home after simulated payment. The sample catalogue uses the twelve prototype posters. Open a card to inspect its details. Search shows matching catalogue titles first, then matching samples under **Sample titles**. Catalogue titles added to My List are saved to the account. Sample titles are saved on screen only and reset on reload. The twelve preview posters remain separate from the seeded subscriber screening.

`GET /api/v1/home` fills catalogue rows with title IDs in `items`, cut to the row's limit. New releases are ordered by first publication, and Recently added episodes lists series by their newest watchable episode. By genre and By cast match one whole name, ignoring case; an empty filter lists every title. Coming soon lists scheduled releases and published titles whose India rights start later, returned separately in `upcoming` so they appear nowhere else. Hidden, out-of-date and empty rows are left out of the response. My list and Continue watching rows are sent without items, and each viewer's device fills them from their own account. Trending now, Top 10 and Because you watched rows have no catalogue source yet, so they are sent only in development, which fills them with samples. The staff preview resolves every row in the browser from samples and watchable titles, so its order can differ from the live rows and Coming soon is empty there.

Title cards carry `artwork` (ID and description) from the latest upload, or null. Signed-in viewers load a crop from `GET /api/v1/artwork/{artworkId}/{kind}`, where kind is `poster`, `landscape`, `hero_mobile` or `square`. It serves only titles they may watch now or that a live Coming soon row announces. Images come from the database, uncached, until [artwork storage](#artwork-storage) is set up.

In the staff Homepage editor, choose Preview draft to test unsaved rows at a local time, phone width or with a returning sample viewer. Manual rows pick watchable titles from a list, in poster order; development also offers sample titles 1–12. Rankings and viewer activity are examples. With `homepage.publish`, choose **Publish saved revision** after saving. Refresh the development subscriber homepage to see the published rows. A concurrent save or publication invalidates the old revision. For a scheduled release, set **Planned release** in India time (IST, UTC+05:30), save, then choose **Schedule saved revision**. Saving a new revision or restoring a prior one supersedes that schedule. To roll back, choose **Restore revision** in the history, review the unscheduled draft and publish it. Only previously published revisions can be restored. History shows the editor and revision note. Preview time checks rights windows and section dates in IST against the current catalogue state.

After building, run `pnpm --filter @matka/worker start` with the same runtime DATABASE_URL and MATKA_ENV as the web process. The worker checks for due jobs every five seconds while idle. It checks the publisher’s current permissions and the revision before switching the live version. Jobs survive restarts and use the queue retry policy.

Manual rows also accept comma-separated catalogue UUIDs. The signed-in home API rechecks current India rights, published state, India availability, the U rating and a ready non-trailer asset on every request, including after a restore. Historical layouts retain their original selection rules. The development viewer refreshes on focus. Numeric sample IDs and prototype artwork are for development only.

Without a configured video library, development editors with `media.upload` can select a local video on a pending title, episode or trailer asset. Start the simulated upload, pause or simulate failure, then resume or retry. After reloading the same tab, reselect the same file to restore its checkpoint. Preview plays the local file after simulated encoding. No media is uploaded, and the simulation never marks a catalogue asset ready.

### Subscriber browser regression

Use the isolated test database and both database URLs from the database tests above.
Run these commands after migrations with the development defaults.

```sh
pnpm build
pnpm --filter @matka/web exec playwright-core install --only-shell chromium
pnpm --filter @matka/web test:browser
```

The Chromium test creates disposable subscriber and offer data and sends simulated
payment notifications locally. It checks independent device sign-ins, offline renewal, takeover and stale confirmation. A staff test uses the bundled WebM to exercise retry and preview. Dates before payment are estimates in India time.
For manual OTP failure testing in development, set MATKA_MOCK_SMS to `reject`,
`error` or `timeout` (five seconds). A code that was not sent cannot be used. Unset the flag and wait for the 30-second
cooldown before retrying the same number.
