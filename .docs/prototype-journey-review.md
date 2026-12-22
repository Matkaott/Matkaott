# Prototype journey review

[Issue #9](https://github.com/Matkaott/Matkaott/issues/9) remains open for sessions with representative viewers and editors. The observations below are engineering checks against prototype revision `9f47b8e`, using Chromium, a fresh browser profile and a 390 × 844 CSS-pixel viewport. Start at [the local preview](http://127.0.0.1:5187/).

| Journey | Steps to reproduce | Observed result |
| --- | --- | --- |
| First payment | Open `#plans`, continue to Billing, inspect Demo pay, check the age declaration, then pay. | Demo pay was initially disabled. After confirmation the viewer went directly to Home. The prototype has no pending or failed outcome to select, so returning after a pending charge and retrying could not be exercised. |
| Device removal | On Home open Account, remove the other device, choose Keep device, repeat and confirm Remove. | Cancel left the device available. Confirmation explained the sign-out and reduced the count to “1 of 2 devices”. Third-device admission and replacement at sign-in still need a prototype entry point. |
| Stream transfer | On Home open Details, enable simulated playback on another device and press Play. Cancel, press Play again and choose Watch Here. | Cancel returned to Details with the other stream still selected. Watch Here opened the player. |
| Editor publication | Open `#admin` → Homepage. Move New releases down one row, preview, publish, open View site and refresh. Return to the editor, choose **Restore previous**, publish the restored draft and view the site again. | Trending now appeared before New releases after refresh. The second publication restored New releases to its original position. This exercises restore and republish in the local homepage editor. Versioned production rollback remains unverified. Asset upload through scheduled title publication is still untested and lacks an end-to-end flow in this prototype. |
| Mobile accessibility spot check | At the stated viewport inspect the document width on Billing and Homepage editor preview. Open title Details, inspect the dialog's accessible name and press Escape. | Both pages fit the 390 px document width. Escape dismissed Details. Its dialog has a visible title but no accessible name linking the title to the dialog. Screen-reader and touch use still need participant observation. |

## Participant session

Ask a viewer to buy a plan, resume after an uncertain payment, then watch on a different device while another stream is active. Ask an editor to change the homepage order, check what viewers see, and restore the previous order. Let participants choose their next action before offering help.

For each attempt record the participant's role, device or assistive technology, last step reached, whether they completed it unaided, wrong turns and any feedback they expected. Mark unavailable prototype steps separately. Participant results and artwork or copy approval are outstanding.
