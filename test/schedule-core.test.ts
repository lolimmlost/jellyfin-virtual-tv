import { test } from "node:test";
import assert from "node:assert/strict";
import { generateSlots, findCurrentSlot, TICKS_PER_MS } from "../src/shared/schedule-core.ts";
import type { Channel, JellyfinItem } from "../src/shared/types.ts";

const TZ = "America/Los_Angeles";
const NOW = Date.parse("2026-12-13T20:00:00Z");
const MIN = 60_000;

function item(id: string, minutes: number): JellyfinItem {
  return { Id: id, Name: id, Type: "Episode", Path: `/media/${id}.mkv`, RunTimeTicks: minutes * MIN * TICKS_PER_MS };
}

function channel(shuffleMode: Channel["shuffleMode"]): Channel {
  return {
    id: "ch-test", name: "Test", number: 1, filters: {}, shuffleMode,
    streamMode: "transcode", audioLanguage: "eng", audioGainDb: 0, audioNormalize: false,
  };
}

const items = [item("a", 22), item("b", 30), item("c", 45), item("d", 22), item("e", 90)];

test("same inputs produce the same schedule (EPG and stream must agree)", () => {
  const one = generateSlots(channel("random"), items, { tz: TZ, nowMs: NOW });
  const two = generateSlots(channel("random"), [...items], { tz: TZ, nowMs: NOW });
  assert.ok(one.length > 0);
  assert.deepEqual(one, two);
});

test("slots are contiguous and cover the 48h horizon", () => {
  const slots = generateSlots(channel("random"), items, { tz: TZ, nowMs: NOW });
  for (let i = 1; i < slots.length; i++) {
    assert.equal(slots[i].startTime, slots[i - 1].endTime, `gap before slot ${i}`);
  }
  const spanMs = Date.parse(slots.at(-1)!.endTime) - Date.parse(slots[0].startTime);
  assert.ok(spanMs >= 48 * 60 * MIN, `span ${spanMs / MIN} min`);
  assert.ok(Date.parse(slots[0].startTime) <= NOW, "schedule starts before now");
});

test("sequential mode keeps library order", () => {
  const slots = generateSlots(channel("sequential"), items, { tz: TZ, nowMs: NOW });
  const ids = items.map((i) => i.Id);
  const first = ids.indexOf(slots[0].itemId);
  slots.slice(0, 12).forEach((s, k) => assert.equal(s.itemId, ids[(first + k) % ids.length]));
});

test("items shorter than 30s are skipped; no items means no slots", () => {
  const slots = generateSlots(channel("sequential"), [item("a", 22), item("tiny", 0.25)], { tz: TZ, nowMs: NOW });
  assert.ok(slots.every((s) => s.itemId === "a"));
  assert.deepEqual(generateSlots(channel("random"), [], { tz: TZ, nowMs: NOW }), []);
});

test("findCurrentSlot returns the playing slot and the offset into it", () => {
  const slots = generateSlots(channel("random"), items, { tz: TZ, nowMs: NOW });
  const hit = findCurrentSlot(slots, NOW);
  assert.ok(hit);
  assert.ok(hit.slot.startTime <= new Date(NOW).toISOString() && hit.slot.endTime > new Date(NOW).toISOString());
  assert.equal(hit.offsetSeconds, Math.floor((NOW - Date.parse(hit.slot.startTime)) / 1000));
  assert.equal(findCurrentSlot(slots, Date.parse("2020-01-01T00:00:00Z")), null);
});
