# 01 · Viewer and admin design

[Back to project plan](README.md) · [Original Page](https://chatgpt.com/space/page_6f6a765cd1648191b64f56541afa580a)

The confirmed direction is a mobile-first viewer experience in Amber & Charcoal and a separate staff workspace with light and dark themes. The screen details below are proposed design specifications for review. The main brief contains the visual studies.

# Viewer journey

1. **Landing and OTP.** Centre one card over darkened, approved promotional posters. Use a responsive crop and a solid fallback so the phone field remains legible. Show the +91 prefix, a labelled mobile field and Watch Now. Replace the form in place with a paste-friendly code input, masked destination, edit-number link and resend timer. Keep prices, video previews and browsing behind verification.

2. **Route after sign-in.** Resolve any third-device conflict first. Show recognizable device names, last activity and the currently streaming device. Explain the effect of removal. Active subscribers go home after any PIN check. New or expired users see plans. A pending payment goes to its status screen so a refresh cannot trigger a second purchase.

3. **Plans.** Put an optional, user-initiated general-audience trailer above Prepaid and Auto-renew choices. Use stacked plan cards on phones and a grid on larger screens. State total INR price, duration, savings basis, renewal terms and the next charge date when applicable. Keep the selected total and Continue action in view. Show over-cap options as unavailable with a reason.

4. **Checkout.** Summarize the offer, paid-through date, next charge and cancellation terms. Leave the required 18+ declaration unchecked. Disable payment until accepted. Show pending, confirmed, failed and retry states. Display the receipt and open Home after confirmation. Skip preference setup.

5. **Home.** Start with a single featured title and Play and My List actions. For returning subscribers, place Continue Watching near the top. Use editorial picks and releases for new viewers. Hide empty sections. Use the same published layout across devices, adapting card size and navigation.

6. **Discovery.** On mobile use Home, Search, My List and Account in the bottom bar. Use a horizontal header on desktop. Search by title, genre and cast. Offer series, film and short-film filters, relevant empty states and a way to clear filters. Link cast cards to available titles.

7. **Title and player.** Show rating, content advice, duration, language, cast, trailer, Play or Resume and list control. For series, add a season selector and ordered episodes with progress. Show classification and descriptors before playback. Include adaptive quality, captions where supplied, speed, seek, fullscreen, next episode and resume. Provide recovery for weak networks, expired access and unfinished processing. No download control.

8. **Account.** Group plan status, receipts, renewal changes, devices, PIN, history, privacy, help and cancellation. Explain both history choices before confirmation. Show which devices will be affected. When switching playback, offer Watch Here and Cancel without exposing the title on the other device.

# Visual system

Use #181410 for the viewer canvas, #FFC052 for selected controls and calls to action, dark button text, warm white headings and muted secondary copy. Keep the strongest accent for the main action. Use text or icons alongside status colours. Start with a legible sans serif and test Indian-script fallback before adding languages.

Use 2:3 posters, 16:9 landscape cards, separate mobile hero crops and circular cast portraits. Require crop previews and image descriptions. Keep headline and metadata outside the artwork where possible. Avoid autoplay with sound. Support keyboard navigation, visible focus, reduced motion, text resizing and screen-reader labels. Test narrow phones, tablets, desktop, landscape and slow data connections.

# Admin workspace

Use a collapsible sidebar, searchable work lists, persistent filters and a clear page-level action. Keep tables readable in either theme. On small screens show priority columns and open details in a separate view. Use explicit confirmations and reasons for financially significant changes.

- **Overview.** Separate active paid and complimentary accounts, renewal failures, payments, refunds, video readiness and playback failures. Include reporting period, currency, timezone and freshness. Link each metric to the permitted detail view.

- **Library.** Create a series, season, episode, movie, short or linked trailer. Enter credits, genres, synopsis, artwork, languages, captions, rating, descriptors, rights window and India availability. Upload directly to Bunny, show progress and retry, then preview. Keep processing state separate from editorial approval. Require explicit general-audience approval before a trailer appears on the pricing page.

- **Publishing.** Draft → review if needed → ready → scheduled or published → withdrawn. Permit direct publishing by authorized staff. Block release if media, rights or required metadata are missing. Keep a revision note and show the last editor.

- **Homepage.** Configure the eight agreed layouts and compatible sources. Drag or use keyboard controls to reorder. Set filters, item count, visibility and dates. Preview by viewport, time and sample subscriber state. Publish a whole version. Guard against stale edits. Rollback restores the layout while respecting current rights, availability and viewer controls.

- **Subscribers.** Search with masked identifiers and show only authorized tabs. Separate device assistance, access grants, financial operations, complaints and individual activity. Recheck permissions on every action and export. Show before and after dates for validity changes. Log the reason without storing cleared titles.

- **Commerce.** Manage plan versions, discounts, stacking limits, notice timing and migration policy. Preview affected subscriber counts, consent status and renewal outcome before applying. Track payments, refunds, failed notifications and discrepancies.

- **Plan editor and preview.** Show active plans in viewer order. Support new, edit, move, archive and restore. Apply the Hot Plan badge to at most one live offer and show which badge will move before saving. Use the badge as the default unless the viewer selected a plan. Keep at least one plan available. Show a live price calculation and open the viewer page in a second tab.

- **Access and settings.** Manage staff roles, permissions, session revocation and audit review. Propose starter roles for content, publisher, support, finance and Super Admin. Roles are editable. Explicitly grant access to individual analytics separately.

# Design review before coding

Review three end-to-end prototypes with representative users. Test first payment and return after a pending charge, third-device replacement and stream transfer, and upload through scheduled publication and rollback. Measure completion, wrong turns and missing feedback. Approve final copy, logo, licensed artwork and small-screen behaviour before production styling.
