import { test } from "node:test";
import assert from "node:assert/strict";
import { createStreamStats } from "../src/server/runtime-stats.ts";

test("a stream we stopped (viewer disconnect) is not a failure", () => {
  const stats = createStreamStats();
  const id = stats.trackStreamStart("ch1");
  // ffmpeg exits 255 after our SIGTERM.
  stats.trackStreamEnd(id, 255, { stoppedByUs: true });
  const s = stats.getStreamStats();
  assert.equal(s.totalStarts, 1);
  assert.equal(s.totalFailures, 0);
  assert.equal(s.active, 0);
});

test("a non-zero exit we didn't cause is a failure", () => {
  const stats = createStreamStats();
  const id = stats.trackStreamStart("ch1");
  stats.trackStreamEnd(id, 1, { stoppedByUs: false });
  const s = stats.getStreamStats();
  assert.equal(s.totalFailures, 1);
  assert.equal(s.active, 0);
});

test("a clean exit is not a failure", () => {
  const stats = createStreamStats();
  const id = stats.trackStreamStart("ch1");
  stats.trackStreamEnd(id, 0, { stoppedByUs: false });
  assert.equal(stats.getStreamStats().totalFailures, 0);
});

test("a signal exit (null code) is not a failure", () => {
  const stats = createStreamStats();
  const id = stats.trackStreamStart("ch1");
  stats.trackStreamEnd(id, null, { stoppedByUs: false });
  assert.equal(stats.getStreamStats().totalFailures, 0);
});

test("active count tracks start and end", () => {
  const stats = createStreamStats();
  const a = stats.trackStreamStart("ch1");
  const b = stats.trackStreamStart("ch2");
  assert.equal(stats.getStreamStats().active, 2);
  stats.trackStreamEnd(a, 255, { stoppedByUs: true });
  assert.equal(stats.getStreamStats().active, 1);
  stats.trackStreamEnd(b, 0, { stoppedByUs: false });
  assert.equal(stats.getStreamStats().active, 0);
});

test("instances don't share state", () => {
  const one = createStreamStats();
  const two = createStreamStats();
  one.trackStreamEnd(one.trackStreamStart("ch1"), 1, { stoppedByUs: false });
  one.trackError("boom");
  const s = two.getStreamStats();
  assert.equal(s.totalStarts, 0);
  assert.equal(s.totalFailures, 0);
  assert.equal(s.lastError, null);
});

test("trackError sets lastError", () => {
  const stats = createStreamStats();
  stats.trackError("ffmpeg exited 1");
  const s = stats.getStreamStats();
  assert.equal(s.lastError, "ffmpeg exited 1");
  assert.equal(s.recentFailures, 1);
});
