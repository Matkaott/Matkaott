# 03 · Billing, streaming and viewer privacy

[Back to project plan](README.md) · [Original Page](https://chatgpt.com/space/page_8c55bbb573048191a50ac39551f4da68)

These workflows translate the agreed policies into proposed implementation and acceptance tests. Payment provider selection is deferred. Verify provider behaviour in a sandbox before enabling payments.

# Payment and access

1. Lock the account’s purchase state briefly. Validate the published offer, declaration, amount, currency, existing renewal and stacking cap. Reserve one purchase intent. Return the existing result on a repeat tap.

2. Create a payment attempt and hand off to the selected provider. Show Pending while the backend verifies payment. Treat a browser redirect as a status hint only.

3. Authenticate provider messages. Match order, amount, currency and merchant. Deduplicate both event ID and financial transaction ID. In one database transaction, record settlement, issue the access grant once and enqueue receipt delivery. Reconcile missing, out-of-order and contradictory events against provider records.

4. Display paid-through time, renewal status and receipt. Give support a queue for incomplete switches, duplicate payments, disputes and failed refunds. Never replay a debit to repair a missing access grant.

## Cases to test

- **Stacking.** With 20 days left, a 30-day pack yields 50 days. At a 50-day cap accept it. At a 49-day cap refuse before charging, with a shorter eligible offer or next eligible date. Recheck reservations on concurrent orders. Preserve purchased time when the cap falls.

- **Live offer edits.** Track selection by plan ID across reordering. Refresh the quote and require fresh confirmation if terms change during checkout. If the selected plan is archived, return to selection. Reject stale admin drafts. Preserve purchased terms. Verify no-discount, decimal prices, one-day packs, automatic renewal restrictions, mobile layouts and cross-tab updates.

- **Auto-renew to prepaid.** Confirm the change and show the new date. Validate capacity before any external change. Reserve the purchase, coordinate cancellation and payment through a recoverable sequence, then append the grant. If a charge already succeeded, preserve the value and reconcile any renewal in flight. Never silently restore a cancelled mandate or claim success while cancellation is unconfirmed.

- **Prepaid to auto-renew.** Authorize now and schedule the first regular charge at paid-through time. If another extension changes that date, reschedule only with provider support and required authorization. Otherwise block the conflicting extension before charging. A failed mandate leaves prepaid days intact.

- **Price migration.** Freeze the affected subscriber list and terms. Notify each subscriber in advance of the amount, deadline and fallback. Apply a revised price only after acceptance and successful authorization. At cutoff, keep the existing rate or end renewal at paid expiry according to the recorded policy. Test missed notices and failed authorization.

- **Cancellation and refunds.** Proposed default is cancellation at paid expiry. Show pending refund status until confirmed. Link refunds to original payments and reverse only the appropriate grant under the approved refund policy. Define partial refunds, disputes, retry windows and any grace period before live billing. Do not remove unrelated purchases.

- **Complimentary access.** Use an attributed grant with a reason and expiry. Keep it distinct from revenue. Warn staff if it conflicts with a scheduled charge. Require explicit resolution before affecting a renewal.

# Streaming and device enforcement

- **Upload.** Staff create metadata first. The backend authorizes a [resumable direct upload](https://bunny.net/docs/stream/tus-resumable-uploads) for a particular asset. Validate [Bunny webhook signatures](https://bunny.net/docs/stream/webhooks) on the original request body. Reconcile against provider status on failure. Encoding completion cannot publish a draft. Check all required renditions, preview, rights, rating and watermark before publishing.

- **Playback.** Separate public promotional artwork, post-OTP trailers and subscriber streams. Verify session, title availability, subscription, age policy and lease before issuing playback credentials. Use [CDN token authentication](https://bunny.net/docs/stream/security) for direct manifests and segments. An embed token protects a separate surface. Disable or protect fallback URLs and test web domain restrictions independently of native app requests.

- **Transfer.** Cancel leaves the original stream alone. Watch Here atomically replaces the lease, sends the old player a stop signal and refuses old token refreshes. Both devices remain signed in. Test offline tabs, stale heartbeats, resumed phones and concurrent confirmations. Already buffered media and issued tokens can outlive revocation. Measure that overlap and agree a tolerance before launch.

- **Watermark.** Try a subtly moving session reference away from captions, controls and faces. Avoid displaying phone numbers. Verify fullscreen, picture-in-picture, casting if offered and native playback. The [standard encoded mark](https://bunny.net/faq/) alone cannot distinguish sessions. A client overlay can be removed. Test provider-side options and withhold unsupported modes pending a decision. Enterprise DRM and offline playback are outside launch scope.

# Recommendations and privacy

Use editorial and new-release candidates from the first visit. Add recent popularity only with meaningful traffic. Retrieve similar titles with metadata embeddings, using PostgreSQL vector search if supported. Rank candidates with viewing completion, engagement, recency, cast and genre affinity. Introduce collaborative signals when sufficiently populated. Train and evaluate a learned ranker against a simple baseline before promotion. Keep manual sections pinned and remove inaccessible titles before serving results.

Use an offline, time-ordered evaluation and a controlled online comparison. Measure meaningful watch starts, completion, catalogue diversity, skips and privacy complaints. Revert to editorial ordering on missing data, slow inference or regression. Do not claim proven personalization lift before collecting evidence.

- **Clear visible history.** Remove history and resume surfaces on both devices and all individual staff views. Keep only separately permitted ranking signals for personal recommendations. Preserve explicit My List entries.

- **Clear history and personalization.** Also remove the selected personal signals, invalidate cached recommendations and rebuild from remaining eligible inputs. Prevent replay from analytics jobs, exports and backup restores. Keep only anonymous aggregates in reporting. Suppress small or identifying cohorts and review retention for raw events, model training and exports.

- **Staff controls.** Separate analytics access from support permissions. Require staff MFA, least privilege, reasoned access and action logs. Mask personal data. Exclude OTPs, signed URLs and title-level activity from general logs. Limit OTP requests, attempts and resend frequency. Test role revocation, PIN recovery and both history choices across devices.

- **Launch review.** Agree data retention, notices, complaint handling, subscriber rights, deletion procedures and incident ownership with counsel. Resolve the tension between any watermark traceability records and the promise to remove identifiable cleared history before release.
