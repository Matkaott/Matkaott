import assert from "node:assert/strict";
import { fixtureDb } from "../../packages/database/fixtures.mjs";

assert.equal(process.env.MATKA_ENV, "development");
try {
  await fixtureDb.title.upsert({
    where: { id: "17d81900-3082-45ed-a862-01718d221700" },
    update: {},
    create: {
      id: "17d81900-3082-45ed-a862-01718d221700",
      name: "Between Horizons",
      format: "SERIES",
      state: "PUBLISHED",
      rating: "U",
      descriptors: ["Animated landscapes", "Gentle tones"],
      indiaAvailable: true,
      rights: { create: { territory: "IN", startsAt: new Date() } },
      seasons: {
        create: {
          number: 1,
          episodes: {
            create: ["First light", "Nightfall"].map((name, i) => ({
              number: i + 1,
              name,
              assets: {
                create: {
                  providerLibraryId: "matka-demo",
                  providerVideoId: String(i + 1),
                  durationSeconds: 30,
                  state: "READY",
                },
              },
            })),
          },
        },
      },
    },
  });
  // A trailer for the same series, so the plans screen and title details have one to play.
  const titleId = "17d81900-3082-45ed-a862-01718d221700";
  const assetId = "17d81900-3082-45ed-a862-01718d221710";
  await fixtureDb.playableAsset.upsert({
    where: { id: assetId },
    update: {},
    create: { id: assetId, titleId, providerLibraryId: "matka-demo", providerVideoId: "trailer", state: "READY" },
  });
  await fixtureDb.trailer.upsert({
    where: { assetId },
    update: {},
    create: { titleId, assetId, approvedForPreview: true },
  });
} catch (error) {
  // Test files seed in parallel. Losing that race leaves the series in place, which is all we need.
  if (error.code !== "P2002") throw error;
} finally {
  await fixtureDb.$disconnect();
}
