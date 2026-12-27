import assert from "node:assert/strict";
import { test } from "node:test";
import { bunnyDelivery, bunnyLibrary, signStream, signUpload } from "@matka/bunny";

const video = "eb1c4f77-0cda-46be-b47d-1118ad7c2ffe";

// Expected values were made with openssl from the formulas in Bunny's documentation.
test("signatures match Bunny's documented formulas", () => {
  const library = { id: "759", key: "api-key", url: "https://video.bunnycdn.com" };
  assert.deepEqual(signUpload(library, video, 1790000000), {
    endpoint: "https://video.bunnycdn.com/tusupload", libraryId: "759", videoId: video, expires: 1790000000,
    signature: "b26760b704eb722ecf104ea1bdd81a7859471fee0b5a302475bee693c0e8b188",
  });
  const url = signStream({ host: "vz-test.b-cdn.net", key: "test-key" }, video, new Date(1790000000999));
  assert.equal(url, "https://vz-test.b-cdn.net/bcdn_token=HS256-GdMRVd-KhgVw6S_yedY9WLQou0RrgaIZ_N6fdqCvNuw" +
    `&token_countries=IN&token_path=%2F${video}%2F&expires=1790000000/${video}/playlist.m3u8`);
});

test("provider features stay off until fully configured, and only development can be redirected", (t) => {
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  for (const name of Object.keys(process.env)) if (name.startsWith("MATKA_")) delete process.env[name];
  assert.equal(bunnyLibrary(), null);
  assert.equal(bunnyDelivery(), null);
  Object.assign(process.env, { MATKA_BUNNY_LIBRARY_ID: "759", MATKA_BUNNY_CDN_HOST: "vz-test.b-cdn.net" });
  assert.equal(bunnyLibrary(), null);
  assert.equal(bunnyDelivery(), null);
  Object.assign(process.env, { MATKA_BUNNY_API_KEY: "api-key", MATKA_TEST_BUNNY_API_URL: "http://127.0.0.1:1" });
  process.env.MATKA_ENV = "production";
  assert.equal(bunnyLibrary().url, "https://video.bunnycdn.com");
  process.env.MATKA_ENV = "development";
  assert.equal(bunnyLibrary().url, "http://127.0.0.1:1");
  process.env.MATKA_BUNNY_LIBRARY_ID = "759/../1";
  assert.equal(bunnyLibrary(), null);
});
