import test from "node:test";
import assert from "node:assert/strict";
import { catalogue, findTitles, resolveSection } from "./app/sample-catalogue.ts";

test("sample search combines cast, title or genre with the requested format", () => {
  assert.ok(findTitles("  RAAT ", "Series").some((t) => t.name === "Raat Rani"));
  assert.deepEqual(findTitles("Raat Rani", "Film"), []);
  assert.ok(findTitles(catalogue[0].cast[0], "All").includes(catalogue[0]));
  assert.ok(findTitles(catalogue[0].genre, "All").includes(catalogue[0]));
});
test("preview honors manual order, limits, half-open windows and viewer state", () => {
  const section = {
    source: "Manual",
    name: "Picks",
    filter: "3,1,3,999",
    visible: true,
    limit: 2,
    startsAt: "2026-01-01T00:00:00Z",
    endsAt: "2026-01-02T00:00:00Z",
  };
  const now = Date.parse(section.startsAt);
  assert.deepEqual(
    resolveSection(section, now, []).map((t) => t.id),
    [3, 1],
  );
  assert.deepEqual(resolveSection(section, Date.parse(section.endsAt), []), []);
  assert.deepEqual(resolveSection({ ...section, visible: false }, now, []), []);
  assert.deepEqual(resolveSection({ ...section, source: "My list" }, now, []), []);
  assert.deepEqual(
    resolveSection({ ...section, source: "My list" }, now, [2]).map((t) => t.id),
    [2],
  );
});

test("curated catalogue IDs only resolve against currently available titles", () => {
  const film = { ...catalogue[0], id: "17d81900-3082-45ed-a862-01718d221700" };
  const section = { source: "Manual", filter: film.id, visible: true, limit: 5 };
  assert.deepEqual(resolveSection(section, Date.now(), [], false, [film]), [film]);
  assert.deepEqual(resolveSection(section, Date.now(), [], false, catalogue), []);
});
