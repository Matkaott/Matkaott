# Matka OTT web, admin and mobile plan

[Original Page](https://chatgpt.com/space/page_db1051a4eb1c81919858785f89e3bcc7)

## Local design review

[Phase 1 evidence, proposed decisions and outstanding approvals](phase-1.md)

[Plan management](manage-plans.jpg) · [Edit offer](edit-plan.jpg) · [Phone admin](manage-mobile.jpg) · [Series details](series.jpg) · [Account and devices](my-account.jpg)

[Pricing on desktop](plans-desktop.jpg) · [Mobile plans](plans.jpg) · [End of plans](plans-end.jpg) · [Billing](billing.jpg)

[Prototype guide](../prototype/README.md) · [Desktop sign-in](landing.jpg) · [Phone sign-in](mobile.jpg) · [Pricing](plans.jpg) · [Mobile home](phone-home.jpg) · [Desktop home](subscriber.jpg) · [Admin](admin.jpg)

Launch Matka OTT in India with a mobile-first subscription website and a staff panel for publishing, billing and support. Build the Android and iOS apps later on the same backend. Subscribers can switch devices, manage access and control how viewing history affects recommendations.

**First milestone.** Prove that an authorized editor can publish one eligible episode and a paying test account can stream it. Check that a repeated payment notification grants access only once and a second device must ask before taking over playback.

# Detailed plan

- [01 · Viewer and admin design](01-viewer-admin-design.md)

- [02 · Architecture, data and API contracts](02-architecture-data-api.md)

- [03 · Billing, streaming and viewer privacy](03-billing-streaming-privacy.md)

- [04 · Milestones, operating costs and launch checks](04-delivery-costs-launch.md)

- [Backup and recovery](recovery.md)

**Planning estimate.** Allow 16–24 weeks for the web release with two full-time engineers and shared design, QA and operational support. This estimate assumes timely provider access. The mobile release, content production and external approval delays are separate.

**Review before launch.** Payment selection is deferred. The checkbox is a self-declaration and its legal adequacy remains open. Validate catalogue eligibility, content rights, watermark behaviour, age controls, pricing and the prepaid cap before taking live payments. See the launch checklist for owners and acceptance tests.

# In scope

- Design the viewer website and an admin panel.

## Admin panel

- **Appearance.** Each administrator can switch between light and dark themes. Save the choice per administrator. The subscriber homepage preview keeps the viewer palette in either mode.

- **Staff permissions.** The Super Admin assigns permissions through roles. Staff with publishing rights can publish directly or submit a draft for review. Editors without publishing rights can submit drafts for an authorized reviewer to publish.

- **Subscriber management.** Grant separate permissions to view, edit, suspend or reactivate accounts, remove devices, terminate sessions, add internal notes and manage complaints.

- **Subscription and payment controls.** Authorized staff can assign, extend, upgrade or cancel plans, grant complimentary access, view transactions and initiate refunds. Grant each action independently.

- **Audit trail.** Record who acted, which account was affected, what changed, when, why and whether the action succeeded. Keep viewing history out of these logs.

- **Individual viewing analytics.** The Super Admin can grant designated staff permission to inspect a subscriber’s viewing activity and history, subject to privacy requirements. Managing an account alone does not grant access to its viewing history.

[Admin content library in light and dark themes](admin-study.html)

## Subscriber homepage

- **Subscriber homepage builder.** Authorized staff can create, reorder, hide and schedule sections. For each section, staff choose whether to select titles manually or populate it automatically.

- **Eight responsive layouts at launch.** Staff can choose a hero carousel, portrait posters, landscape cards, a ranked Top 10, large featured cards, category tiles, circular cast cards or a promotional banner. Each layout adapts to mobile, tablet and desktop screens.

- **Homepage sources.** Support manual picks, New Releases, Trending Now, Top 10, Continue Watching, Recently Added Episodes, By Genre, By Cast, Coming Soon, Because You Watched and My List.

- **AI recommendations.** Offer personalized ranking alongside these sources. Use viewing behavior, similarity between titles and engagement signals to rank suggestions for each subscriber.

- **First visit.** After payment, take subscribers straight to the homepage without a preference questionnaire. Show editorial picks and new releases from day one. Include trending titles when there is enough viewing activity to rank them. Personalize suggestions automatically as the subscriber watches.

- **Homepage publishing.** Staff can preview a complete draft without affecting subscribers, publish all changes together immediately or on a schedule, and restore a previously published version.

## Profile and privacy

- **One profile per account.** Both devices share watch history, Continue Watching, My List and personalized recommendations. Subscribers go directly to the homepage without a profile picker.

- **Privacy controls.** Subscribers can remove individual history entries, clear all watch history, hide titles from Continue Watching, pause personalization, reset recommendation preferences and optionally protect their profile with a PIN.

- **Clearing history.** For one title or all history, let subscribers choose between hiding the selected activity from visible history while retaining it for recommendations, or clearing it from history and removing its influence on personal recommendations. Explain both outcomes before confirmation. Apply the choice across both devices.

- **Analytics after clearing history.** Remove cleared viewing activity from all subscriber-level staff reports and exports, even for staff with individual analytics access. Keep only anonymous aggregate statistics. If the subscriber chooses to keep personalization, keep those signals separate from staff analytics.

## Catalogue and launch market

- **Catalogue.** Offer mature entertainment for adults (18+), including bold dramas and romance. Exclude explicit pornography.

- **Launch formats.** Organize web series into seasons and episodes. Publish movies and short films as standalone titles. Link each trailer to the title it promotes.

- **India first.** Launch in India with INR pricing. Support international expansion by storing country codes with phone numbers and currencies with prices and payments. Enable other markets later.

## Viewer design and signup

- **Viewer palette.** Use Amber & Charcoal on the viewer website and future mobile apps. Pair amber `#FFC052` with charcoal `#181410`. Use dark lettering on amber buttons.

- **Landing page.** Centre the login card over a darkened collage of cinematic promotional posters. Keep the headline, mobile number field and Watch Now button together on the card.

[Amber & Charcoal · Centred sign-in card](viewer-study.html)

- **OTP first.** Show a headline, mobile number field and “Watch Now” button. Verify the one-time code before showing plans. Only subscribers can watch full titles.

- **Pricing page.** After OTP verification, show plans and selected general-audience trailers. Keep trailers off the public landing page.

- **18+ declaration before checkout.** The only planned age step is an initially unchecked box labelled “I confirm that I am 18 years old or older.” After plan selection, keep payment disabled until the viewer checks the box. Treat the response as a self-declaration. After successful payment, open the subscriber homepage.

## Plans and playback

- **Payment options.** Let viewers choose a one-time prepaid pack or a recurring subscription at launch.

- **Duration-based plans.** Plans vary by price and duration. Every subscriber gets the same catalogue, video quality options and simultaneous stream limit across both payment models.

- **Plan management.** Authorized staff can create any number of duration-based plans in the admin panel. They set prices, durations and payment options per plan, schedule promotional offers, and edit, reorder or archive plans without a code change.

- **Pricing editor.** Authorized staff manage the plan name, INR list price, discount percentage, selling price, validity in days, allowed billing methods, Hot Plan badge and display order. Recalculate the discount or selling price when the other changes. Publish to the plan cards, sticky summary and billing step together. Hide savings on full-price plans.

- **Prepaid extensions.** Add each purchased pack to the subscriber’s remaining paid time. Administrators set the maximum total remaining validity. A purchase that reaches the limit exactly is allowed.

- **Proposed checkout behaviour.** If the full pack would exceed the limit, show the next eligible purchase date and any shorter packs that fit. Check before charging or cancelling an existing renewal. Lowering the limit preserves all previously purchased time.

- **Recurring price changes.** For each price change, authorized admins can keep existing subscribers on their agreed rate or invite them to accept the new rate. Keep a version of the terms each subscriber accepted. Charge the new rate only after the subscriber approves it and any required payment authorization succeeds.

- **Unaccepted price changes.** For each migration, the administrator chooses whether subscribers who have not accepted by renewal day renew at their existing rate or stop renewing when their paid period ends. Tell affected subscribers in advance which outcome applies and when. Silence never authorizes the new price.

- **Streaming only.** Viewing requires an internet connection on web, Android and iOS. Offline playback and subscriber downloads are permanently out of scope.

- **Playback protection.** Use signed playback URLs with expiring tokens, web domain restrictions and dynamic watermarking. Exclude enterprise DRM from the launch plan.

- **Device limits.** Each account can stay signed in on two devices and play one stream at a time across the website and future mobile apps. The limit applies to every plan.

- **Device replacement.** After OTP verification on a third device, show the two signed-in devices. The subscriber chooses which one to sign out before the new device gets access. Cancelling leaves both existing sessions intact.

- **Switching playback.** When a second device requests playback, ask before interrupting the first. “Watch Here” stops the first stream and starts the requested video on the second device. “Cancel” leaves the first stream running. Both devices stay signed in.

## Switching payment models

- **Auto-renew to prepaid.** Once the viewer confirms the switch, Matka handles cancellation of future renewals. Add the purchased pack to the end of the paid period so the viewer keeps all remaining days.

- **Prepaid to auto-renew.** The viewer authorizes renewal while prepaid access is active. Recurring billing starts automatically when the prepaid period ends. For example, with 20 days left, the first recurring payment is due in 20 days.

# Architecture

**Web first, mobile later.** Launch the viewer website and admin panel with Next.js. Build one React Native app for Android and iOS later. Keep the apps and shared backend in one monorepo. Share business rules while tailoring each interface to its platform.

**Proposed implementation.** Start with a TypeScript API in Next.js. The server handles subscriptions, device limits and stream transfers for all clients. Use Bunny Stream with a browser player and [Bunny’s React Native SDK](https://bunny.net/docs/stream/react-native-sdk) on mobile.

**Database.** The shared backend uses PostgreSQL with Prisma. Keep accounts, plans, purchases and access periods linked so staff can trace a payment to the access it granted. Receiving the same payment confirmation twice must extend access only once.

# Open launch requirements

- **Age assurance.** Confirm with Indian counsel whether the checkbox alone meets the [reliable age verification requirement for A-rated viewing](https://mib.gov.in/sites/default/files/2026-05/it-rules-2021-2.pdf#page=31) before releasing A-rated titles. Compliance remains unresolved. Revisit the design if the declaration is insufficient.

- **Content ratings.** Plan for parental locks for U/A 13+ and above, plus ratings and descriptions at the start of each programme. Proposed publishing check: require staff to enter the rating and description before release.

- Which initial prices, durations and prepaid validity cap should staff configure before launch? No numerical limit has been chosen.

- Validate the planned protections against distribution agreements. Test a short, opaque session code as the watermark on web and mobile, including fullscreen. [Bunny’s standard encoded watermark](https://bunny.net/faq/) is shared across viewers. Support for viewer-specific marks still needs verification.

# Deferred

**Payment gateway selection.** The owner will choose a provider later. Before integrating live payments, confirm merchant approval for the catalogue and test prepaid purchases, recurring mandates, delayed first charges, price changes, cancellations and payment notifications. No provider is assumed.

**Proposed approach while selection is pending.** Keep subscription rules in Matka’s backend and isolate gateway-specific calls behind one interface. Test the billing flows with simulated payment events. Start with one approved provider.
