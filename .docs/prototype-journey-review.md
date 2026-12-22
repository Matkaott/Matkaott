# Prototype journey review

[Issue #9](https://github.com/Matkaott/Matkaott/issues/9) tracks prototype journey review. The observations below are engineering checks against prototype revision `9f47b8e`, using Chromium, a fresh browser profile and a 390 × 844 CSS-pixel viewport. Start at [the local preview](http://127.0.0.1:5187/).

| Journey | Steps to reproduce | Observed result |
| --- | --- | --- |
| First payment | Open `#plans`, continue to Billing, inspect Demo pay, check the age declaration, then pay. | Demo pay was initially disabled. After confirmation the viewer went directly to Home. The prototype has no pending or failed outcome to select, so returning after a pending charge and retrying could not be exercised. |
| Device removal | On Home open Account, remove the other device, choose Keep device, repeat and confirm Remove. | Cancel left the device available. Confirmation explained the sign-out and reduced the count to “1 of 2 devices”. Third-device admission and replacement at sign-in still need a prototype entry point. |
| Stream transfer | On Home open Details, enable simulated playback on another device and press Play. Cancel, press Play again and choose Watch Here. | Cancel returned to Details with the other stream still selected. Watch Here opened the player. |
| Editor publication | Open `#admin` → Homepage. Move New releases down one row, preview, publish, open View site and refresh. Return to the editor, choose **Restore previous**, publish the restored draft and view the site again. | Trending now appeared before New releases after refresh. The second publication restored New releases to its original position. This exercises restore and republish in the local homepage editor. Versioned production rollback remains unverified. Asset upload through scheduled title publication is still untested and lacks an end-to-end flow in this prototype. |
| Mobile accessibility spot check | At the stated viewport inspect the document width on Billing and Homepage editor preview. Open title Details, inspect the dialog's accessible name and press Escape. | Both pages fit the 390 px document width. Escape dismissed Details. Its dialog has a visible title but no accessible name linking the title to the dialog. Screen-reader and touch use still need participant observation. |

## Participant session

### Engineering check of the current checkout

In the local browser, Continue from Plans opened Confirm your plan. Demo pay was disabled with the declaration unchecked. Selecting Pending and checking the declaration enabled Demo pay. No payment was submitted in this check. The automated suite covers pending attempts and retries. This check does not establish participant completion or screen reader usability.

The table above records the original review. In the updated prototype, test payment recovery from Billing by selecting **Pending** and submitting Demo pay. Refresh or sign out and verify the same fictional number again. Choose **Mark failed**, then **Retry payment**, select **Success**, and confirm the declaration. Check the plan and total on the receipt before continuing to Home. In a separate run, choose **Confirm payment** on a pending attempt. The browser checks also exercised changing the plan price in Studio while payment was pending and resolving the attempt from a second tab.

At the verification-code step, select **Third device (test limit)**. Try cancelling, then repeat and select the streaming device. After confirmation, check the retained device and the new iPad in Account.

In Studio, open **Content library → Ek Pal**, choose a local video or **Use demo asset**, then start the upload. **Simulate interrupted upload** lets an editor test retry. Once processing finishes, schedule a future release or choose **Schedule in 10 seconds**. Search for Ek Pal in another viewer tab before and after the deadline. Choose **Restore previous** in Studio to return to the earlier publication state. The title Details and stream-transfer dialogs now expose their headings as accessible names.

Ask a viewer to buy a plan, resume after an uncertain payment, then watch on a different device while another stream is active. Ask an editor to change the homepage order, check what viewers see, and restore the previous order. Let participants choose their next action before offering help.

For each attempt record the participant's role, device or assistive technology, last step reached, whether they completed it unaided, wrong turns and any feedback they expected. Mark unavailable prototype steps separately.

The project owner confirmed that feedback was positive and the current prototype UI is approved to proceed. Individual participant measurements were not supplied. Final artwork licensing and copy approval remain separate decisions.
