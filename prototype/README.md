# Matka OTT design prototype

Open [Plans in Studio](http://127.0.0.1:5187/#admin/plans) and use View pricing to compare changes in a second tab. Save an offer, move the Hot Plan badge, reorder cards or archive a plan. Leave at least one live offer. The plan catalogue and mock account preferences persist in this browser only. The preview does not process live renewals, schedule promotions or change subscriber contracts.

From Home, open Details on a series and select a season. Enable the simulated second stream to try the transfer prompt. Open Account to remove a sample device or clear the example history. PIN and privacy controls illustrate UI states only.

Run `npm ci` and `npm run dev -- --host 127.0.0.1 --port 5187` in this folder to restart the local preview. The standalone React and Vite prototype is separate from the planned Next.js application.

- [Start](http://127.0.0.1:5187/) with ten fictional digits and code 123456. Select a sample plan, confirm the declaration and simulate checkout.
- [Subscriber home](http://127.0.0.1:5187/#home) includes search, filters, My List, title details and a still-image player with simulated controls.
- [Admin](http://127.0.0.1:5187/#admin) includes theme switching, sample records, publication states and a three-section homepage editor. Reorder sections, publish, then use View site. Restore previous loads the earlier order into the draft.

Demo payment attempts, device lists, publication schedules and homepage order persist in this browser. The [journey review](../.docs/prototype-journey-review.md) includes recovery and rollback walkthroughs. No backend, genuine authentication, age verification, charges, live video, AI ranking or external publishing is connected. Artwork and catalogue data are illustrative.

[Approved plan](../.docs/README.md)
