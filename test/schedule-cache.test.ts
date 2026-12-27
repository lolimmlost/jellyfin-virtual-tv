import { test } from "node:test";
import assert from "node:assert/strict";
import { createScheduleCache, EMPTY_RETRY_MS, SCHEDULE_TTL_MS } from "../src/server/schedule-cache.ts";
import type { Channel, ScheduleSlot } from "../src/shared/types.ts";

const channel = { id: "c1", name: "One" } as Channel;
const slot = (title: string) => [{ title }] as ScheduleSlot[];

function setup(results: ScheduleSlot[][]) {
  const clock = { t: 1_000 };
  let calls = 0;
  const cache = createScheduleCache(async () => results[Math.min(calls++, results.length - 1)], () => clock.t);
  return { cache, clock, calls: () => calls };
}

test("caches a schedule until its TTL", async () => {
  const { cache, clock, calls } = setup([slot("a"), slot("b")]);
  assert.equal((await cache.get(channel))[0].title, "a");
  clock.t += SCHEDULE_TTL_MS - 1;
  assert.equal((await cache.get(channel))[0].title, "a");
  assert.equal(calls(), 1);
  clock.t += 1;
  assert.equal((await cache.get(channel))[0].title, "b");
});

test("concurrent requests share one lookup", async () => {
  const { cache, calls } = setup([slot("a")]);
  await Promise.all([cache.get(channel), cache.get(channel), cache.refresh(channel)]);
  assert.equal(calls(), 1);
});

test("an empty result is retried after 30s, not cached for an hour", async () => {
  const { cache, clock, calls } = setup([[], slot("a")]);
  assert.deepEqual(await cache.get(channel), []);
  await cache.get(channel);
  assert.equal(calls(), 1);
  clock.t += EMPTY_RETRY_MS;
  assert.equal((await cache.get(channel))[0].title, "a");
});

test("a failed refresh keeps the last good schedule and retries soon", async () => {
  const { cache, clock } = setup([slot("a"), [], slot("b")]);
  await cache.get(channel);
  clock.t += SCHEDULE_TTL_MS;
  assert.equal((await cache.get(channel))[0].title, "a");
  clock.t += EMPTY_RETRY_MS;
  assert.equal((await cache.get(channel))[0].title, "b");
});

test("invalidating mid-lookup drops the old filters' result", async () => {
  const pending: ((s: ScheduleSlot[]) => void)[] = [];
  const cache = createScheduleCache(() => new Promise((resolve) => pending.push(resolve)));
  const before = cache.get(channel);
  cache.invalidate(channel.id);
  const after = cache.get(channel);
  pending[1](slot("new"));
  await after;
  pending[0](slot("old"));
  await before;
  assert.equal((await cache.get(channel))[0].title, "new");
});

test("a lookup that throws is not remembered", async () => {
  let calls = 0;
  const cache = createScheduleCache(async () => {
    if (calls++ === 0) throw new Error("boom");
    return slot("a");
  });
  await assert.rejects(cache.get(channel), /boom/);
  assert.equal((await cache.get(channel))[0].title, "a");
});
