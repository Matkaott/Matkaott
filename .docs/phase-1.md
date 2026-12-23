# Phase 1 evidence and decisions

[Issue #2](https://github.com/Matkaott/Matkaott/issues/2) remains open. Issues #3–9 are closed, including [owner approval of the prototype](prototype-journey-review.md). Of the [three exit conditions](04-delivery-costs-launch.md), design is agreed. Protected playback lacks live evidence and the project owner still needs to name individuals for the roles below. All proposed values are for review only.

## Product and counsel

**#10 · Artwork and copy.** The logo is inline SVG with a MATKA OTT wordmark. In App.jsx the decorative login wall is hidden from assistive technology and shelf buttons supply title names for CSS posters. The 6 × 2 poster sprite uses 1:2 boxes. The hero uses cover at 50% x / 25% y, so edges may disappear. Before approval, attach the logo and image licences, compare each final crop at 390 × 844 and 1280 × 720, check faces and text, and verify that spoken titles match the art. Retain “I confirm that I am 18 years old or older.” as declaration copy only. Replace the demo Help, Privacy and Terms text with approved notices before release.

**#11 · India gate.** The [Ministry rules, classification and access controls](https://mib.gov.in/sites/default/files/2026-05/it-rules-2021-2.pdf#page=31) specify parental locks for U/A 13+ and higher and reliable age verification for A. Hold unrated titles and affected streams until counsel confirms applicability, descriptors, lock design and verification evidence. A checked box alone gives engineering no verified age. Test direct playback requests with missing or expired assurance and a locked profile. Expect no token.

**#18 · Proposed privacy process.** Allow authenticated access, correction, deletion and both [history clearing options](03-billing-streaming-privacy.md). Expire raw viewing events after 30 days or earlier on applicable deletion. Invalidate caches and apply deletions before restoring backups. Keep billing records separate pending a statutory retention schedule. Discard the preview reference on close with no identity lookup. If a licence requires traceability, hold that title until counsel approves purpose, retention, disclosure, restricted lookup and erasure handling. Publish a grievance contact, issue a private case number, verify identity before disclosure, route rights complaints to counsel and urgent safety reports immediately to the duty lead. Record response, appeal route and closure. Counsel must set deadlines and approve contact details before launch.

## Rights and engineering

**#12 · Catalogue hold.** Raat Rani and The Last Train are demo labels. Neither establishes distribution rights. For each real sample collect signed grant, territory, window, trailer and artwork rights, protection obligations and written [Bunny eligibility](https://bunny.net/acceptable-use/). Default to no allowed regions until documented. Never upload an uncleared sample.

**#13 · Live test pending #12.** On a private test library, record asset alias, network, client and status codes without signed URLs. Verify an entitled viewer can load the master, child playlist and first and later segments. Repeat each request unsigned, expired and from a disallowed web origin. Require denial without media bytes. Check direct MP4 and original downloads are disabled or equally protected. Revoke the lease during playback and time buffered overlap and refresh denial. Throttle to 1 Mbps, interrupt for 10 seconds and record recovery, quality changes and stalls. Repeat on Indian mobile networks for both delivery tiers. No approved asset or test credentials were available here.

**#14 · Local overlay result.** Open the prototype at #home, select Play now, enable CC and seek to 1 and 16 seconds. Repeat in document fullscreen at 390 × 844, 844 × 390 and 1280 × 720. Chromium passed all 12 combinations. The reference moved horizontally, stayed stable within playback and changed across fresh players. The header, mark, two-line sample and footer occupied separate vertical bands. Recheck with this browser console assertion at each position.

```js
const boxes = [...document.querySelectorAll(".player header, .water, .preview-caption, .player footer")]
  .map(element => element.getBoundingClientRect())
console.assert(boxes.length === 4 && boxes.every((box, i) => !i || boxes[i-1].bottom <= box.top))
```

The mock uses a random display label which can collide. It provides no forensic proof. DOM removal, cropping, face overlap and loss in native fullscreen, PiP or casting remain risks. Withhold those modes where a mark is required. Rights owners must approve deterrence alone or require stronger protection after testing real footage and caption tracks.

## Business operations and finance

**#15 · OTP candidate.** Evaluate [MSG91 template support](https://msg91.com/en/help/resellers/how-to-configure-customized-sms-templates-for-your-clients) against [TRAI sender steps](https://www.trai.gov.in/advice-to-senders/). Register the principal entity, header and service template through the operator, confirm telemarketer chain and consent requirements, then map approved IDs and exact text in the provider account. Draft “Your Matka OTT sign-in code is {code}. Do not share it.” Confirm placeholder syntax before submission. Require delivery receipts across carriers, rejected-template handling, retry costs and a quote. No registration or send confirmed.

**#16 · Gateway on hold.** [Razorpay terms](https://razorpay.com/terms/) flag adult goods and certain mature-content services. Obtain written underwriting for representative titles before selection. [Test payments and subscriptions](https://razorpay.com/docs/payments/payments/test-card-details/) are a capability lead only. No merchant sandbox access confirmed. Require Indian prepaid capture, mandate creation, failed renewal, cancellation, refund and duplicate webhook evidence in test mode before owner sign-off. Keep simulation active.

**#17 · Proposed pilot.** Match [demo plans](../prototype/src/plans.js) at ₹199 / 30 days, ₹499 / 90 days (featured), ₹1,299 / 365 days, prepaid or recurring. Propose a 395-day remaining cap so an annual pack fits with 30 days left. Reject 31 + 365 before payment. Stop renewal on cancellation, preserve paid time, allow zero grace after expiry and send renewal reminders seven days ahead plus immediate failure and cancellation receipts. Require explicit price acceptance. Refund confirmed duplicates in full, review disputes and partial refunds manually, and reverse only the affected grant upon confirmation. Owner and counsel must approve terms and notice timing.

**#19 · Pilot sensitivity.** Using the [planning rates and hosting allowance](04-delivery-costs-launch.md#operating-budget), 1,000 viewers × 10 hours × 2 Mbps × 0.45 = 9,000 GB. With 1,000 GB stored and $150–500 hosting, budget $430–780 Standard or $205–555 Volume monthly. At 3 Mbps these become $565–915 and $227.50–577.50. Separately assume 2,000 OTP requests plus 20% retries at a hypothetical ₹0.20 each, or ₹480. Alert operations at 75% and finance at 90% of the approved monthly budget per currency. Replace assumptions with billed bytes, storage, retry counts, contracted rates and taxes after #13. Compare startup delay and stall time alongside cost before choosing a tier.
