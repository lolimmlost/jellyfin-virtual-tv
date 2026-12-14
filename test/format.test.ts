import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatDuration,
  formatGain,
  formatParsedFilters,
  parseKeywords,
  summarizeFilters,
} from "../src/client/format.ts";

test("formatGain: zero has no sign or decimals", () => {
  assert.equal(formatGain(0), "0 dB");
});

test("formatGain: positive values get a plus sign and one decimal", () => {
  assert.equal(formatGain(3), "+3.0 dB");
  assert.equal(formatGain(0.5), "+0.5 dB");
});

test("formatGain: negative values keep their minus sign", () => {
  assert.equal(formatGain(-6), "-6.0 dB");
  assert.equal(formatGain(-2.5), "-2.5 dB");
});

test("formatGain: rounds to one decimal place", () => {
  assert.equal(formatGain(2.44), "+2.4 dB");
  assert.equal(formatGain(2.46), "+2.5 dB");
  assert.equal(formatGain(-1.96), "-2.0 dB");
});

test("formatDuration: minutes, hours, and hours with minutes", () => {
  const ticksPerMinute = 60 * 10_000_000;
  assert.equal(formatDuration(42 * ticksPerMinute), "42m");
  assert.equal(formatDuration(120 * ticksPerMinute), "2h");
  assert.equal(formatDuration(95 * ticksPerMinute), "1h 35m");
});

test("summarizeFilters: empty filter reads as no filters", () => {
  assert.equal(summarizeFilters({}), "no filters");
});

test("summarizeFilters: first two genres, item types, title", () => {
  assert.equal(
    summarizeFilters({ genres: ["Horror", "Comedy", "Drama"], itemTypes: ["Movie", "Episode"], titleMatch: "Scream" }),
    'Horror, Comedy · Movie/Episode · "Scream"',
  );
});

test("formatParsedFilters: lists every part in order", () => {
  assert.equal(
    formatParsedFilters({
      genres: ["Horror"],
      tags: ["slasher"],
      excludeGenres: ["Animation"],
      excludeTags: ["anime"],
      itemTypes: ["Movie", "Episode"],
      titleMatch: "Scream",
    }),
    'Horror · tags: slasher · no Animation · no anime · Movies, Shows · "Scream"',
  );
  assert.equal(formatParsedFilters({}), "");
});

test("parseKeywords: genres, exclusions, item types and leftover title words", () => {
  const { name, filters } = parseKeywords("horror movies scream no anime", ["Horror", "Comedy"], ["anime"]);
  assert.deepEqual(filters, {
    genres: ["Horror"],
    excludeTags: ["anime"],
    itemTypes: ["Movie"],
    titleMatch: "scream",
  });
  assert.equal(name, "Horror Scream");
});

test("parseKeywords: multi-word genres match before single words", () => {
  const { name, filters } = parseKeywords("science fiction shows", ["Science Fiction", "Science"], []);
  assert.deepEqual(filters, { genres: ["Science Fiction"], itemTypes: ["Episode"] });
  assert.equal(name, "Science Fiction");
});

test("parseKeywords: nothing recognised falls back to a default name", () => {
  assert.deepEqual(parseKeywords("   ", [], []), { name: "New Channel", filters: {} });
});
