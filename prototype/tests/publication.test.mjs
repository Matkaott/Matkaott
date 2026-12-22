import test from "node:test";
import assert from "node:assert/strict";
import { effectiveStatus } from "../src/publication.js";

test("upload readiness and failure survive rerender or reload at each transition", () => {
  const upload = { status: "Uploading", startedAt: 10000 };
  assert.equal(effectiveStatus(upload, 10001), "Uploading");
  assert.equal(effectiveStatus(upload, 11200), "Processing");
  assert.equal(effectiveStatus(upload, 12000), "Ready to publish");
  assert.equal(
    effectiveStatus({ ...upload, failUpload: true }, 12000),
    "Upload failed",
  );
});
test("scheduled visibility starts at the due time; a legacy undated schedule stays hidden", () => {
  const release = { status: "Scheduled", scheduledAt: 10000 };
  assert.equal(effectiveStatus(release, 9999), "Scheduled");
  assert.equal(effectiveStatus(release, 10000), "Published");
  assert.equal(effectiveStatus({ status: "Scheduled" }, 10000), "Scheduled");
});
