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
} finally {
  await fixtureDb.$disconnect();
}
