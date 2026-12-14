import assert from "node:assert/strict";
import type { Server } from "node:http";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import express from "express";
import { DEFAULTS, EnvError, loadEnv } from "../src/server/env.ts";
import {
  API_RATE_LIMIT,
  createApiRateLimiter,
  createPreviewRateLimiter,
  createStreamLimiter,
  PREVIEW_RATE_LIMIT,
  sendStreamLimitReached,
} from "../src/server/limits.ts";

const servers: Server[] = [];
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.once("listening", () => resolve()),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

// ── Stream limiter ───────────────────────────────────────────────────────

test("acquires up to max, then returns null", () => {
  const limiter = createStreamLimiter(2);
  const a = limiter.tryAcquire();
  const b = limiter.tryAcquire();
  assert.ok(a);
  assert.ok(b);
  assert.equal(limiter.active, 2);
  assert.equal(limiter.tryAcquire(), null);
  assert.equal(limiter.active, 2);
});

test("a released slot can be taken again", () => {
  const limiter = createStreamLimiter(1);
  const release = limiter.tryAcquire();
  assert.ok(release);
  assert.equal(limiter.tryAcquire(), null);
  release();
  assert.equal(limiter.active, 0);
  assert.ok(limiter.tryAcquire());
});

test("releasing twice counts once", () => {
  const limiter = createStreamLimiter(2);
  const a = limiter.tryAcquire();
  const b = limiter.tryAcquire();
  assert.ok(a);
  assert.ok(b);
  a();
  a();
  assert.equal(limiter.active, 1);
  // b still holds its slot, so only one more fits.
  assert.ok(limiter.tryAcquire());
  assert.equal(limiter.tryAcquire(), null);
});

test("max 0 is unlimited", () => {
  const limiter = createStreamLimiter(0);
  for (let i = 0; i < 1000; i++) assert.ok(limiter.tryAcquire());
  assert.equal(limiter.active, 1000);
});

test("rejects a negative or fractional max", () => {
  assert.throws(() => createStreamLimiter(-1), RangeError);
  assert.throws(() => createStreamLimiter(1.5), RangeError);
});

const jellyfin = {
  JELLYFIN_URL: "http://jellyfin:8096",
  JELLYFIN_API_KEY: "key",
};

test("MAX_CONCURRENT_STREAMS defaults to 0 and accepts whole numbers", () => {
  assert.equal(DEFAULTS.MAX_CONCURRENT_STREAMS, 0);
  assert.equal(loadEnv(jellyfin).env.MAX_CONCURRENT_STREAMS, 0);
  assert.equal(
    loadEnv({ ...jellyfin, MAX_CONCURRENT_STREAMS: "" }).env
      .MAX_CONCURRENT_STREAMS,
    0,
  );
  assert.equal(
    loadEnv({ ...jellyfin, MAX_CONCURRENT_STREAMS: "0" }).env
      .MAX_CONCURRENT_STREAMS,
    0,
  );
  assert.equal(
    loadEnv({ ...jellyfin, MAX_CONCURRENT_STREAMS: "4" }).env
      .MAX_CONCURRENT_STREAMS,
    4,
  );
});

test("MAX_CONCURRENT_STREAMS rejects anything else at startup", () => {
  for (const bad of ["-1", "1.5", "two", "4x", "1e3"]) {
    assert.throws(
      () => loadEnv({ ...jellyfin, MAX_CONCURRENT_STREAMS: bad }),
      (err: unknown) =>
        err instanceof EnvError &&
        err.issues.some((i) => i.startsWith("MAX_CONCURRENT_STREAMS:")),
      bad,
    );
  }
});

// Same acquire/release-on-close shape as /iptv/stream, on a tiny app, with
// MAX_CONCURRENT_STREAMS=1.
test("with a cap of 1, a second stream gets 503 + Retry-After until the first disconnects", async () => {
  const limiter = createStreamLimiter(1);
  const app = express();
  app.get("/stream", (req, res) => {
    const release = limiter.tryAcquire();
    if (!release) {
      sendStreamLimitReached(res, limiter.max);
      return;
    }
    req.on("close", release);
    res.setHeader("Content-Type", "video/mp2t");
    res.write("x");
  });
  const base = await listen(app);

  // First stream: hold the connection open until we abort it.
  const firstClosed = new Promise<unknown>((resolve) => {
    const req = http.get(`${base}/stream`, (res) => {
      res.once("data", () => {
        // Connected and streaming. Now check that a second is refused.
        void (async () => {
          const second = await fetch(`${base}/stream`);
          assert.equal(second.status, 503);
          assert.equal(second.headers.get("retry-after"), "30");
          const body = await second.json();
          assert.equal(body.code, "stream_limit");
          assert.equal(body.details.max, 1);
          req.destroy();
        })().then(
          () => resolve(undefined),
          (err) => {
            req.destroy();
            resolve(err);
          },
        );
      });
    });
    req.on("error", () => {});
  });
  const secondError = await firstClosed;
  if (secondError) throw secondError;

  // The server sees the close asynchronously; wait for the slot to free.
  for (let i = 0; i < 50 && limiter.active > 0; i++)
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(limiter.active, 0);

  const third = await new Promise<number>((resolve, reject) => {
    const req = http.get(`${base}/stream`, (res) => {
      resolve(res.statusCode ?? 0);
      req.destroy();
    });
    req.on("error", reject);
  });
  assert.equal(third, 200);
});

// ── /api rate limits ─────────────────────────────────────────────────────

function apiApp(): express.Express {
  const app = express();
  app.post("/api/channels/preview", createPreviewRateLimiter());
  app.use("/api", createApiRateLimiter());
  app.get("/api/ping", (_req, res) => {
    res.json({ ok: true });
  });
  app.post("/api/channels/preview", (_req, res) => {
    res.json({ count: 0 });
  });
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  return app;
}

test("the 301st /api request in a minute gets 429 with rate-limit headers", async () => {
  const base = await listen(apiApp());
  assert.equal(API_RATE_LIMIT.limit, 300);
  for (let i = 0; i < API_RATE_LIMIT.limit; i++) {
    const r = await fetch(`${base}/api/ping`);
    assert.equal(r.status, 200, `request ${i + 1}`);
    await r.arrayBuffer();
  }
  const blocked = await fetch(`${base}/api/ping`);
  assert.equal(blocked.status, 429);
  assert.match(blocked.headers.get("ratelimit-policy") ?? "", /^300;w=60$/);
  assert.match(
    blocked.headers.get("ratelimit") ?? "",
    /limit=300, remaining=0/,
  );
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(
    blocked.headers.get("x-ratelimit-limit"),
    null,
    "no legacy headers",
  );
  const body = await blocked.json();
  assert.equal(body.code, "rate_limited");

  // /health is outside /api and isn't limited.
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
});

test("POST /api/channels/preview is limited to 30 a minute", async () => {
  const base = await listen(apiApp());
  assert.equal(PREVIEW_RATE_LIMIT.limit, 30);
  const post = () => fetch(`${base}/api/channels/preview`, { method: "POST" });
  for (let i = 0; i < PREVIEW_RATE_LIMIT.limit; i++) {
    const r = await post();
    assert.equal(r.status, 200, `preview ${i + 1}`);
    await r.arrayBuffer();
  }
  const blocked = await post();
  assert.equal(blocked.status, 429);
  assert.match(blocked.headers.get("ratelimit-policy") ?? "", /^30;w=60$/);
  await blocked.arrayBuffer();

  // Other /api routes still work for this client.
  const other = await fetch(`${base}/api/ping`);
  assert.equal(other.status, 200);
});
