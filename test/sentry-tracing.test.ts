import { test } from "node:test";
import assert from "node:assert/strict";
import { EnvError, loadEnv } from "../src/server/env.ts";
import { scrubSpan } from "../src/shared/sentry-scrub.ts";
import {
  defaultTracesSampleRate,
  isUntracedRequest,
  pathOf,
  type TracesSamplingInput,
  tracesSamplerFor,
} from "../src/shared/sentry-tracing.ts";

// SENTRY_DSN must be unset before instrument.ts runs its init on import.
delete process.env.SENTRY_DSN;
const instrument = await import("../src/server/instrument.ts");

const DSN = "https://public@o0.ingest.sentry.io/0";
const SECRET = "abc123secretkey";

// What the SDK passes for an incoming request: in the default span-streaming
// mode the root span is named after the method and carries url.path.
function ctx(path: string, extra: Partial<TracesSamplingInput> = {}): TracesSamplingInput {
  return { name: "GET", attributes: { "url.path": path }, inheritOrSampleWith: (rate) => rate, ...extra };
}

test("default rate is 0.1 in production and 1 elsewhere", () => {
  assert.equal(defaultTracesSampleRate("production"), 0.1);
  assert.equal(defaultTracesSampleRate("development"), 1);
  assert.equal(defaultTracesSampleRate("test"), 1);
  assert.equal(defaultTracesSampleRate(undefined), 1);
});

test("serverSentryOptions sets the rate from NODE_ENV, or SENTRY_TRACES_SAMPLE_RATE when set", () => {
  assert.equal(instrument.serverSentryOptions(DSN, { NODE_ENV: "production" }).tracesSampleRate, 0.1);
  assert.equal(instrument.serverSentryOptions(DSN, { NODE_ENV: "development" }).tracesSampleRate, 1);
  assert.equal(instrument.serverSentryOptions(DSN, {}).tracesSampleRate, 1);
  const override = { NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0.25 };
  assert.equal(instrument.serverSentryOptions(DSN, override).tracesSampleRate, 0.25);
  assert.equal(instrument.serverSentryOptions(DSN, { NODE_ENV: "development", SENTRY_TRACES_SAMPLE_RATE: 0 }).tracesSampleRate, 0);

  const sampler = instrument.serverSentryOptions(DSN, { NODE_ENV: "production" }).tracesSampler;
  assert.ok(sampler, "a tracesSampler is set");
  assert.equal(sampler(ctx("/api/channels") as Parameters<typeof sampler>[0]), 0.1);
  assert.equal(sampler(ctx("/iptv/stream/abc") as Parameters<typeof sampler>[0]), 0);
});

test("server-info carries the same rate the server uses, only with a DSN", () => {
  assert.deepEqual(instrument.sentryServerInfo({ SENTRY_DSN: DSN, NODE_ENV: "production" }), {
    sentryDsn: DSN,
    sentryEnvironment: "production",
    sentryTracesSampleRate: 0.1,
  });
  assert.equal(
    instrument.sentryServerInfo({ SENTRY_DSN: DSN, NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0.5 })
      .sentryTracesSampleRate,
    0.5,
  );
  assert.deepEqual(instrument.sentryServerInfo({ NODE_ENV: "production" }), {});
});

test("SENTRY_TRACES_SAMPLE_RATE must be a number from 0 to 1", () => {
  assert.equal(loadEnv({}).env.SENTRY_TRACES_SAMPLE_RATE, undefined);
  assert.equal(loadEnv({ SENTRY_TRACES_SAMPLE_RATE: "" }).env.SENTRY_TRACES_SAMPLE_RATE, undefined);
  assert.equal(loadEnv({ SENTRY_TRACES_SAMPLE_RATE: "0.25" }).env.SENTRY_TRACES_SAMPLE_RATE, 0.25);
  assert.equal(loadEnv({ SENTRY_TRACES_SAMPLE_RATE: " 1 " }).env.SENTRY_TRACES_SAMPLE_RATE, 1);
  assert.equal(loadEnv({ SENTRY_TRACES_SAMPLE_RATE: "0" }).env.SENTRY_TRACES_SAMPLE_RATE, 0);
  assert.equal(loadEnv({ SENTRY_TRACES_SAMPLE_RATE: ".5" }).env.SENTRY_TRACES_SAMPLE_RATE, 0.5);
  for (const bad of ["1.5", "-0.1", "abc", "10%", "0x1", "1e-1"]) {
    assert.throws(
      () => loadEnv({ SENTRY_TRACES_SAMPLE_RATE: bad }),
      (err: unknown) => err instanceof EnvError && /SENTRY_TRACES_SAMPLE_RATE/.test(err.message),
      bad,
    );
  }
});

test("pathOf strips methods, origins, queries and fragments", () => {
  assert.equal(pathOf("/iptv/stream/abc?x=1"), "/iptv/stream/abc");
  assert.equal(pathOf("GET /health"), "/health");
  assert.equal(pathOf("http://localhost:3000/iptv/hls/1/seg0.ts#t"), "/iptv/hls/1/seg0.ts");
  assert.equal(pathOf("https://tv.example.com"), "/");
  assert.equal(pathOf("GET"), "GET");
});

test("streams, HLS and health checks are never traced; everything else is", () => {
  for (const path of [
    "/iptv/stream/abc",
    "/iptv/stream/abc?api_key=x",
    "/iptv/hls/abc/stream.m3u8",
    "/iptv/hls/abc/segment-00012.ts",
    "/health",
    "/health/detailed",
    "http://localhost:5173/iptv/hls/abc/stream.m3u8",
  ]) {
    assert.equal(isUntracedRequest(path), true, path);
  }
  for (const path of ["/api/channels", "/iptv/channels.m3u", "/iptv/epg.xml", "/iptv/now/abc", "/", "/healthy", "/iptv/streams"]) {
    assert.equal(isUntracedRequest(path), false, path);
  }
});

test("the sampler returns 0 for untraced requests however the SDK names them", () => {
  const sample = tracesSamplerFor(0.1);
  assert.equal(sample(ctx("/iptv/stream/abc")), 0);
  assert.equal(sample(ctx("/iptv/hls/abc/stream.m3u8")), 0);
  assert.equal(sample(ctx("/iptv/hls/abc/segment-1.ts")), 0);
  assert.equal(sample(ctx("/health")), 0);
  // Static trace lifecycle names the root span "GET /path" and has no url.path.
  assert.equal(sample({ name: "GET /iptv/stream/abc", inheritOrSampleWith: () => 1 }), 0);
  // Only the normalized request has the URL.
  assert.equal(
    sample({ name: "GET", normalizedRequest: { url: "http://tv:3000/iptv/stream/abc" }, inheritOrSampleWith: () => 1 }),
    0,
  );
  // A sampled parent (e.g. a traced browser page) doesn't override the rule.
  assert.equal(sample(ctx("/iptv/stream/abc", { inheritOrSampleWith: () => 1 })), 0);
});

test("the sampler uses the parent decision, then the rate, for traced requests", () => {
  const sample = tracesSamplerFor(0.1);
  assert.equal(sample(ctx("/api/channels")), 0.1);
  assert.equal(sample(ctx("/api/channels", { inheritOrSampleWith: () => 1 })), 1);
  assert.equal(sample({ name: "pageload /", inheritOrSampleWith: (rate) => rate }), 0.1);
});

test("scrubSpan removes the API key from span names and attribute values", () => {
  const url = `http://jellyfin:8096/Items?api_key=${SECRET}&Recursive=true`;
  const span = scrubSpan({
    name: `GET ${url}`,
    attributes: {
      "url.full": url,
      "url.query": `?api_key=${SECRET}`,
      "http.request.header.authorization": `MediaBrowser Token="${SECRET}"`,
      "http.request.header.x-emby-token": SECRET,
      "sentry.op": "http.client",
      "http.response.status_code": 200,
      wrapped: { value: url, type: "string" },
    },
  });
  assert.ok(!JSON.stringify(span).includes(SECRET), JSON.stringify(span));
  assert.equal(span.name, "GET http://jellyfin:8096/Items?api_key=***&Recursive=true");
  assert.equal(span.attributes["http.request.header.authorization"], "***");
  assert.equal(span.attributes["sentry.op"], "http.client");
  assert.equal(span.attributes["http.response.status_code"], 200);
});

test("the server's beforeSendSpan is the scrubber", () => {
  const { beforeSendSpan } = instrument.serverSentryOptions(DSN, { NODE_ENV: "production" });
  assert.ok(beforeSendSpan);
  const out = beforeSendSpan({
    trace_id: "0".repeat(32),
    span_id: "0".repeat(16),
    name: `GET /Videos/1/stream?api_key=${SECRET}`,
    start_timestamp: 0,
    status: "ok",
    is_segment: false,
    attributes: { "url.full": `http://jellyfin:8096/Videos/1/stream?api_key=${SECRET}` },
  });
  assert.ok(!JSON.stringify(out).includes(SECRET));
});
