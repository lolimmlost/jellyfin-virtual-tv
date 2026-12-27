import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { scrubBreadcrumb, scrubEvent, scrubText } from "../src/shared/sentry-scrub.ts";
import { EnvError, loadEnv } from "../src/server/env.ts";
import { errorMiddleware, notFound } from "../src/server/errors.ts";

const SECRET = "abc123secretkey";
const URL_WITH_KEY = `http://jellyfin:8096/Videos/1/stream?api_key=${SECRET}&Static=true`;

// SENTRY_DSN must be unset before instrument.ts runs its init on import.
delete process.env.SENTRY_DSN;
const instrument = await import("../src/server/instrument.ts");

const servers: Server[] = [];
after(() => {
  for (const s of servers) s.close();
});

test("scrubText removes api_key and MediaBrowser tokens", () => {
  assert.equal(scrubText(`GET ${URL_WITH_KEY}`), "GET http://jellyfin:8096/Videos/1/stream?api_key=***&Static=true");
  assert.equal(scrubText(`MediaBrowser Token="${SECRET}"`), 'MediaBrowser Token="***"');
});

test("scrubEvent cleans the message, exception values, request URL and breadcrumbs", () => {
  const event = scrubEvent({
    message: `ffmpeg failed on ${URL_WITH_KEY}`,
    logentry: { message: `open ${URL_WITH_KEY}`, params: [URL_WITH_KEY] },
    exception: { values: [{ value: `Input ${URL_WITH_KEY} not found` }, { value: "plain" }] },
    request: { url: URL_WITH_KEY, query_string: { api_key: SECRET, Static: "true" } },
    breadcrumbs: [
      { message: `fetch ${URL_WITH_KEY}`, data: { url: URL_WITH_KEY, nested: { api_key: SECRET } } },
    ],
  });
  assert.ok(!JSON.stringify(event).includes(SECRET), JSON.stringify(event));
  assert.equal(event.exception?.values?.[1]?.value, "plain");
  assert.deepEqual(event.request?.query_string, { api_key: "***", Static: "true" });
});

test("scrubBreadcrumb cleans message and data", () => {
  const crumb = scrubBreadcrumb({ message: URL_WITH_KEY, data: { url: URL_WITH_KEY, headers: [URL_WITH_KEY] } });
  assert.ok(!JSON.stringify(crumb).includes(SECRET));
});

test("SENTRY_DSN is optional in the env schema and must be a URL", () => {
  assert.equal(loadEnv({}).env.SENTRY_DSN, undefined);
  assert.equal(loadEnv({ SENTRY_DSN: "" }).env.SENTRY_DSN, undefined);
  const dsn = "https://public@o0.ingest.sentry.io/0";
  assert.equal(loadEnv({ SENTRY_DSN: ` ${dsn} ` }).env.SENTRY_DSN, dsn);
  assert.throws(() => loadEnv({ SENTRY_DSN: "not a dsn" }), (err: unknown) => {
    assert.ok(err instanceof EnvError);
    assert.match(err.message, /SENTRY_DSN/);
    assert.ok(!err.message.includes("not a dsn"), "the DSN value is never echoed");
    return true;
  });
});

test("without SENTRY_DSN, nothing starts and server-info has no DSN", async () => {
  const Sentry = await import("@sentry/node");
  assert.equal(instrument.sentryDsn({}), undefined);
  assert.equal(await instrument.initServerSentry({}), false);
  assert.equal(instrument.serverSentryEnabled(), false);
  assert.equal(Sentry.isInitialized(), false);
  assert.deepEqual(instrument.sentryServerInfo({}), {});
});

test("with a dummy DSN, a thrown route error sends one scrubbed event and a 404 sends none", async () => {
  const Sentry = await import("@sentry/node");
  const envelopes: string[] = [];
  const started = await instrument.initServerSentry(
    { SENTRY_DSN: "https://public@o0.ingest.sentry.io/0", NODE_ENV: "test", SOURCE_COMMIT: "deadbeefcafe" },
    {
      transport: (options) =>
        Sentry.createTransport(options, async (request) => {
          envelopes.push(typeof request.body === "string" ? request.body : new TextDecoder().decode(request.body));
          return { statusCode: 200 };
        }),
    },
  );
  assert.equal(started, true);
  assert.equal(instrument.serverSentryEnabled(), true);
  assert.deepEqual(instrument.sentryServerInfo({ SENTRY_DSN: "https://public@o0.ingest.sentry.io/0", NODE_ENV: "test" }), {
    sentryDsn: "https://public@o0.ingest.sentry.io/0",
    sentryEnvironment: "test",
    sentryTracesSampleRate: 1,
  });

  const app = express();
  app.get("/boom", () => {
    throw new Error(`stream failed: ${URL_WITH_KEY}`);
  });
  app.get("/missing", () => {
    throw notFound("No such channel");
  });
  instrument.addSentryErrorHandler(app);
  app.use(errorMiddleware);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/boom?api_key=${SECRET}`);
  assert.equal(res.status, 500);
  assert.equal(((await res.json()) as { code: string }).code, "internal");
  assert.equal((await fetch(`${base}/missing`)).status, 404);
  await Sentry.flush(2000);

  const events = envelopes
    .flatMap((e) => e.split("\n"))
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter((obj) => obj.exception);
  assert.equal(events.length, 1);
  assert.ok(!envelopes.join("").includes(SECRET), "secret leaked into an envelope");
  assert.equal(events[0].release, "deadbee");
  assert.equal(events[0].environment, "test");
  assert.match(events[0].exception.values[0].value, /api_key=\*\*\*/);
  await Sentry.close(1000);
});
