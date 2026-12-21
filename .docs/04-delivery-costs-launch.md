# 04 · Milestones, operating costs and launch checks

[Back to project plan](README.md) · [Original Page](https://chatgpt.com/space/page_b13bf3b9dfc48191aca198e42646ad1f)

Plan the India web launch around a working subscriber journey. Mobile apps follow the web release. These are planning estimates, not contractual dates. Re-estimate after the first milestone with measured traffic assumptions, team availability and provider responses.

# Proposed delivery sequence

Assume two full-time engineers with shared design, QA, operations and product support. Allow roughly 16–24 engineering weeks elapsed if milestones run sequentially. This excludes approval waits, content production, legal remediation and the mobile release. Review scope and schedule at each exit.

1. **Feasibility and design · 1–2 weeks.** Product and engineering test representative licensed media, watermark visibility, signed playback, device transfer and weak-network behaviour. Review the viewer and staff prototypes. Start merchant, SMS, distribution and legal checks immediately. Exit with a tested playback approach, agreed design and named owners for external blockers.

2. **Working subscriber journey · 3–4 weeks.** Establish environments, migrations, staff permissions and basic library upload. Connect OTP test accounts, one plan, declaration, simulated checkout, verified test event and one protected episode. Exit when a new viewer can watch, a non-subscriber cannot, and a duplicate notification cannot extend access twice.

3. **Catalogue and publishing · 3–4 weeks.** Deliver all title formats, responsive browsing, search, cast and genre discovery, all eight homepage layouts, manual and automatic sources, scheduling, review and version restoration. Exit when an editor can release a series without a developer, restore a layout without reviving a withdrawn title and preview every viewport.

4. **Billing and subscriber operations · 3–5 weeks.** Complete prepaid and recurring flows, switching, cap checks, price migration, refunds, device replacement, staff permissions and reconciliation. Use simulation until provider approval. Exit requires provider sandbox evidence for both renewal outcomes, notification retries, payment failures and support recovery. Re-estimate if the provider lacks a required capability.

5. **Privacy, analytics and AI · 3–5 weeks.** Build measurement and privacy controls into earlier milestones. Complete model-based similarity and ranking, anonymous reporting, permissioned analytics, history controls, PIN, watchlist and progress. Exit with baseline comparisons, working cold-start and fallback, cross-device deletion tests and evidence that cleared history cannot reappear in staff reports. Live model performance depends on real usage.

6. **Launch readiness · 3–4 weeks.** Run an approved closed pilot with eligible test media. Test actual payment and cancellation with provider authorization, complete accessibility and mobile checks, load-test opening-night traffic and recover from a backup. Release gradually after all launch conditions pass. Assign support coverage and an incident owner.

7. **Mobile follow-up.** Reuse the API and shared contracts. Prototype iOS and Android playback, token refresh, watermarking, account restoration, interruptions and device transfer on real devices. Confirm store content and payment eligibility before committing to store dates. Estimate separately after the prototype.

# Operating budget

[Bunny Stream pricing](https://bunny.net/docs/stream/pricing) lists Standard Asia and Oceania delivery at USD 0.030 per GB and the first Volume band at USD 0.005 per GB. Default Frankfurt storage is USD 0.01 per stored GB monthly. Standard encoding is included. Recheck rates before purchasing. Benchmark both networks with representative Indian mobile connections.

**Example workload.** Assume 10 viewing hours per active viewer each month, a delivered average of 2 Mbps and 1,000 GB of total encoded storage in one region. Hours × Mbps × 0.45 gives decimal GB before overhead. One viewer uses about 9 GB per month. Storage adds USD 10 per month to each example.

| Active viewers | Delivery per month | Standard plus storage | Volume plus storage |
| --- | --- | --- | --- |
| 1,000 | 9,000 GB | $280 | $55 |
| 5,000 | 45,000 GB | $1,360 | $235 |
| 10,000 | 90,000 GB | $2,710 | $460 |

These are streaming estimates only. At 5,000 viewers, a rise from 2 to 3 Mbps adds 22,500 GB monthly. Include previews, retries, image traffic, replicated storage, premium features and taxes in the final quote. Measure actual bytes by device and setting during the pilot.

**Whole service.** For an illustrative pilot, reserve USD 150–500 monthly for web, worker, database, backups, image delivery, monitoring and basic model jobs. This is an internal planning allowance, with no vendor quote or capacity guarantee. At 1,000 example viewers that gives USD 430–780 on Standard or USD 205–555 on Volume before variable extras.

Add SMS attempts × contracted rate, gateway fees on payments and refunds, model inference beyond the allowance, verification if needed, support, staff, rights, legal work, taxes and currency conversion. Compare cost per paid viewer with net receipts. Set spend alerts before enabling public trials.

# Release checklist and ownership

- **Product and counsel.** The selected checkbox captures a declaration. Confirm whether it meets the [Indian rules for A-rated viewing](https://mib.gov.in/sites/default/files/2026-05/it-rules-2021-2.pdf#page=31) before releasing restricted content. Resolve parental controls, ratings, descriptors, content rights, privacy, grievance process, cancellation terms and refund policy. Hold affected titles if requirements remain unmet.

- **Business operations.** Confirm catalogue eligibility under [Bunny’s acceptable use policy](https://bunny.net/acceptable-use/) and obtain merchant acceptance. Verify the watermark and protection level against rights agreements. Confirm sender registration, headers and templates with the SMS provider under [TRAI guidance](https://www.trai.gov.in/advice-to-senders). Configure INR prices, durations, cap and notices before enrolment.

- **Engineering and QA.** Use isolated development, staging and production environments. Check types, tests, migrations, secret handling, dependency scans, accessibility and key browser journeys before deployment. Test mobile Safari and Chrome, desktop browsers, low bandwidth, expired tokens and reconnects. Run at twice the agreed peak forecast. Propose p95 playback start within four seconds on the agreed test connection and zero duplicate grants in retry tests.

- **Operations.** Monitor OTP completion, payment reconciliation, charge failures, paid users denied playback, startup time, buffering, job age, watermark failures, anonymous analytics thresholds and spend. Alert immediately on duplicate grants, leaked viewing records or unauthorized access. Record incident contacts and rehearse disabling checkout, revoking playback and switching off ranking independently.

- **Recovery.** Use reversible application deployments, compatible database migrations, encrypted backups and tested restoration. Target a 15-minute data recovery point and four-hour service recovery pending hosting validation. Replay verified events after recovery, reconcile access and reapply privacy deletions before reopening traffic.

- **Mobile product owner.** Review [Apple’s app guidelines](https://developer.apple.com/app-store/review/guidelines/) and [Google Play content rules](https://support.google.com/googleplay/android-developer/answer/9878810?hl=en) against actual titles and promotional assets. An 18+ label cannot guarantee acceptance. Keep the mobile website usable if native distribution is delayed.
