import assert from "node:assert/strict";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fixtureDb as db } from "../../packages/database/fixtures.mjs";
import { webServer } from "./test-server.mjs";

const hour = 3600000;
const at = (offset) => new Date(Date.now() + offset);

test("signed-in viewers browse and search the titles they may watch", async (t) => {
  const base = await webServer(t);
  const token = randomBytes(32).toString("base64url");
  const account = await db.account.create({
    data: {
      phone: `+91${randomInt(9000000000, 9999999999)}`,
      sessions: {
        create: {
          tokenDigest: createHash("sha256").update(token).digest("hex"), deviceLabel: "Chrome", expiresAt: at(hour),
        },
      },
    },
  });
  const cookie = `__Host-matka=${token}`;
  const get = (query, headers = { cookie }) =>
    fetch(`${base}/api/v1/titles?${new URLSearchParams(query)}`, { headers });
  const search = async (query) => {
    const response = await get(query);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  };
  const names = async (query) => (await search(query)).items.map((title) => title.name);

  // A unique word keeps this test apart from other records in a shared database.
  const word = `zq${randomUUID().slice(0, 8)}`;
  const actor = `Mira ${word}`;
  const add = async (name, data = {}) => {
    const title = await db.title.create({
      data: {
        name, format: "MOVIE", state: "PUBLISHED", rating: "U", indiaAvailable: true,
        rights: { create: { territory: "IN", startsAt: at(-hour) } },
        assets: { create: { state: "READY" } },
        ...data,
      },
    });
    t.after(() => db.title.delete({ where: { id: title.id } }));
    return title;
  };

  await t.test("matches title, genre and cast, with name matches first", async () => {
    await add(`Alpha by cast ${word.slice(0, 4)}`, { credits: { cast: `Arjun Rao, ${actor}` }, synopsis: "A caller." });
    await add("Beta by genre", { genres: ["Drama", `Noir ${word}`], format: "SHORT_FILM" });
    await add(`Gamma ${word}`);
    await add(`${word} opens the name`, { format: "SERIES" });
    assert.deepEqual(await names({ q: ` ${word.toUpperCase()} ` }), [
      `${word} opens the name`, `Gamma ${word}`, `Alpha by cast ${word.slice(0, 4)}`, "Beta by genre",
    ]);
    assert.deepEqual(await names({ q: word, format: "Series" }), [`${word} opens the name`]);
    assert.deepEqual(await names({ q: word, format: "Short film" }), ["Beta by genre"]);
    assert.deepEqual(await names({ cast: actor.toLowerCase() }), [`Alpha by cast ${word.slice(0, 4)}`]);
    assert.deepEqual(await names({ genre: `noir ${word}` }), ["Beta by genre"]);
    // Dedicated filters match whole names. Search matches parts of them.
    assert.deepEqual(await names({ cast: word }), []);
    assert.deepEqual(await names({ genre: word }), []);
    assert.deepEqual(await names({ q: word, genre: `Noir ${word}`, format: "Film" }), []);
    const [card] = (await search({ cast: actor })).items;
    assert.deepEqual({ ...card, id: null }, {
      id: null, name: `Alpha by cast ${word.slice(0, 4)}`, format: "Film", genre: "",
      cast: ["Arjun Rao", actor], story: "A caller.", artwork: null,
    });
  });

  await t.test("treats search text literally", async () => {
    await add(`100% ${word}_x`);
    assert.deepEqual(await names({ q: `% ${word}_` }), [`100% ${word}_x`]);
    assert.deepEqual(await names({ q: `${word}%x` }), []);
    assert.deepEqual(await names({ q: "' OR 1=1 --" }), []);
  });

  await t.test("leaves out every title that is not available in India now", async () => {
    const hidden = `hid${word}`;
    const rights = (data) => ({ rights: { create: data } });
    await add(`${hidden} available`);
    await add(`${hidden} draft`, { state: "DRAFT" });
    await add(`${hidden} withdrawn`, { state: "WITHDRAWN" });
    await add(`${hidden} not in India`, { indiaAvailable: false });
    await add(`${hidden} adult`, { rating: "A" });
    await add(`${hidden} expired`, rights({ territory: "IN", startsAt: at(-2 * hour), endsAt: at(-hour) }));
    await add(`${hidden} upcoming`, rights({ territory: "IN", startsAt: at(hour) }));
    await add(`${hidden} elsewhere`, rights({ territory: "US", startsAt: at(-hour) }));
    await add(`${hidden} encoding`, { assets: { create: { state: "PROCESSING" } } });
    const result = await search({ q: hidden });
    assert.deepEqual(result.items.map((title) => title.name), [`${hidden} available`]);
    // Hidden titles must not show through the page information either.
    assert.deepEqual((await search({ q: hidden, limit: 1 })).page, { limit: 1, offset: 0, nextOffset: null });
  });

  await t.test("pages through results without gaps or repeats", async () => {
    const paged = `page${word}`;
    for (const n of [3, 1, 5, 2, 4]) await add(`${paged} ${n}`);
    const seen = [];
    let offset = 0;
    while (offset !== null) {
      const { items, page } = await search({ q: paged, limit: 2, offset });
      assert.deepEqual([page.limit, page.offset], [2, offset]);
      seen.push(...items.map((title) => title.name));
      offset = page.nextOffset;
    }
    assert.deepEqual(seen, [1, 2, 3, 4, 5].map((n) => `${paged} ${n}`));
    assert.deepEqual(await search({ q: paged, limit: 2, offset: 50 }), {
      items: [], page: { limit: 2, offset: 50, nextOffset: null },
    });
    assert.ok((await search({})).items.length > 0);
  });

  await t.test("rejects bad filters and signed-out or suspended viewers", async () => {
    for (const query of ["limit=0", "limit=101", "offset=-1", "format=MOVIE", "q=a&q=b", "state=DRAFT", `q=${"a".repeat(101)}`]) {
      const response = await get(query);
      assert.equal(response.status, 400, query);
      assert.deepEqual(await response.json(), { error: { code: "INVALID_REQUEST" } });
    }
    const denied = async (headers) => {
      const response = await get({ q: word }, headers);
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: { code: "FORBIDDEN" } });
    };
    await denied({});
    await db.account.update({ where: { id: account.id }, data: { suspendedAt: new Date() } });
    await denied({ cookie });
  });
});
