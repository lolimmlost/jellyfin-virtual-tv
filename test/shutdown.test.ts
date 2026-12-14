import { test } from "node:test";
import assert from "node:assert/strict";
import { createShutdownRegistry } from "../src/server/shutdown.ts";

const quiet = () => {};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("hooks run in reverse registration order", async () => {
  const r = createShutdownRegistry({ log: quiet });
  const order: string[] = [];
  r.onShutdown("db", () => { order.push("db"); });
  r.onShutdown("streams", async () => { await sleep(5); order.push("streams"); });
  r.onShutdown("timer", () => { order.push("timer"); });

  const summary = await r.shutdown("SIGTERM");

  assert.deepEqual(order, ["timer", "streams", "db"]);
  assert.deepEqual(summary.hooks.map((h) => h.name), ["timer", "streams", "db"]);
  assert.ok(summary.hooks.every((h) => h.status === "ok"));
  assert.equal(summary.timedOut, false);
  assert.equal(summary.reason, "SIGTERM");
});

test("shutdown is idempotent: a second call awaits the first run", async () => {
  const r = createShutdownRegistry({ log: quiet });
  let calls = 0;
  r.onShutdown("slow", async () => { calls++; await sleep(20); });

  assert.equal(r.isShuttingDown(), false);
  const first = r.shutdown("SIGTERM");
  assert.equal(r.isShuttingDown(), true);
  const second = r.shutdown("SIGINT");

  assert.equal(first, second);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  assert.equal(a.reason, "SIGTERM");
  assert.equal(calls, 1);
  await r.shutdown("again");
  assert.equal(calls, 1);
});

test("a throwing hook doesn't stop the others", async () => {
  const r = createShutdownRegistry({ log: quiet });
  const ran: string[] = [];
  r.onShutdown("last", () => { ran.push("last"); });
  r.onShutdown("rejects", async () => { throw new Error("async boom"); });
  r.onShutdown("throws", () => { throw new Error("sync boom"); });
  r.onShutdown("first", () => { ran.push("first"); });

  const summary = await r.shutdown("test");

  assert.deepEqual(ran, ["first", "last"]);
  const byName = Object.fromEntries(summary.hooks.map((h) => [h.name, h]));
  assert.equal(byName.throws.status, "error");
  assert.equal(byName.throws.error, "sync boom");
  assert.equal(byName.rejects.status, "error");
  assert.equal(byName.rejects.error, "async boom");
  assert.equal(byName.first.status, "ok");
  assert.equal(byName.last.status, "ok");
});

test("a slow hook is cut off by its own timeout and the next hook still runs", async () => {
  const r = createShutdownRegistry({ log: quiet, deadlineMs: 1000 });
  let lastRan = false;
  r.onShutdown("last", () => { lastRan = true; });
  r.onShutdown("hangs", () => new Promise<void>(() => {}), { timeoutMs: 30 });

  const summary = await r.shutdown("test");

  assert.equal(lastRan, true);
  assert.equal(summary.hooks[0].name, "hangs");
  assert.equal(summary.hooks[0].status, "timeout");
  assert.equal(summary.hooks[1].status, "ok");
  assert.equal(summary.timedOut, true);
  assert.ok(summary.durationMs < 500, `took ${summary.durationMs}ms`);
});

test("the overall deadline resolves with a timeout noted, and later sync hooks still run", async () => {
  const r = createShutdownRegistry({ log: quiet, deadlineMs: 50, defaultHookTimeoutMs: 10_000 });
  let dbClosed = false;
  let asyncAfterDeadlineAwaited = false;
  r.onShutdown("db", () => { dbClosed = true; });
  r.onShutdown("async-after", async () => { await sleep(200); asyncAfterDeadlineAwaited = true; });
  r.onShutdown("hangs", () => new Promise<void>(() => {}));

  const start = Date.now();
  const summary = await r.shutdown("test");
  const elapsed = Date.now() - start;

  assert.ok(elapsed < 150, `took ${elapsed}ms`);
  assert.equal(summary.timedOut, true);
  assert.deepEqual(summary.hooks.map((h) => [h.name, h.status]), [
    ["hangs", "timeout"],
    ["async-after", "timeout"],
    ["db", "ok"],
  ]);
  assert.equal(dbClosed, true);
  assert.equal(asyncAfterDeadlineAwaited, false);
});
