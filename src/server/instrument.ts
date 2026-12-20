import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import type { NodeOptions } from "@sentry/node";
import { scrubBreadcrumb, scrubEvent, scrubSpan, sentryDataCollection } from "../shared/sentry-scrub.js";
import { defaultTracesSampleRate, tracesSamplerFor } from "../shared/sentry-tracing.js";
import { releaseName } from "../shared/release.js";
import { type Env as AppEnv, getEnv } from "./env.js";

// Error tracking with Sentry. Imported right after check-env.ts in index.ts.
//
// Without SENTRY_DSN this does nothing: @sentry/node isn't even loaded, so
// there are no hooks, no transport and no network calls. Creating the Sentry
// project, the DSN in Coolify and source-map upload are #33.

type SentryNode = typeof import("@sentry/node");
let sentry: SentryNode | null = null;

// The settings this file reads. Tests pass their own; the server uses getEnv().
type Env = Pick<AppEnv, "SENTRY_DSN" | "SENTRY_TRACES_SAMPLE_RATE" | "NODE_ENV" | "SOURCE_COMMIT">;

export function sentryDsn(env: Env = getEnv()): string | undefined {
  return env.SENTRY_DSN || undefined;
}

// Same rule as index.ts's versionInfo and the source-map upload in
// vite.config.ts (releaseName, #69): the commit Coolify exposes at runtime,
// then the sha the Dockerfile bakes into version.json, as a short sha.
export function releaseVersion(env: Env = getEnv()): string | undefined {
  return releaseName(env.SOURCE_COMMIT) ?? releaseName(undefined, builtVersion());
}

// GIT_SHA as the Dockerfile wrote it to version.json, if any.
function builtVersion(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const file of [path.join(here, "../../version.json"), "/app/version.json"]) {
    try {
      const { version } = JSON.parse(readFileSync(file, "utf8")) as { version?: string };
      if (version && version !== "unknown") return version;
    } catch {}
  }
  return undefined;
}

// Share of requests traced (#68): SENTRY_TRACES_SAMPLE_RATE, else 0.1 in
// production and 1 elsewhere. The browser gets the same number through
// /api/server-info, so a page and the API calls it makes are sampled alike.
export function tracesSampleRate(env: Env = getEnv()): number {
  return env.SENTRY_TRACES_SAMPLE_RATE ?? defaultTracesSampleRate(env.NODE_ENV);
}

export function serverSentryOptions(dsn: string, env: Env = getEnv()): NodeOptions {
  const rate = tracesSampleRate(env);
  return {
    dsn,
    release: releaseVersion(env),
    environment: env.NODE_ENV || "development",
    dataCollection: sentryDataCollection(),
    includeLocalVariables: false,
    // The sampler decides; the SDK falls back to this rate only if it throws.
    tracesSampleRate: rate,
    // 0 for /iptv/stream, HLS and /health: a stream span would last as long
    // as someone watches (see sentry-tracing.ts).
    tracesSampler: tracesSamplerFor(rate),
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    // Spans carry request URLs (an outgoing Jellyfin call can hold ?api_key=).
    beforeSendSpan: (span) => scrubSpan(span),
  };
}

// Returns whether Sentry was started. `overrides` is for tests (a transport
// that records events instead of sending them).
export async function initServerSentry(env: Env = getEnv(), overrides: Partial<NodeOptions> = {}): Promise<boolean> {
  const dsn = sentryDsn(env);
  if (!dsn) return false;
  sentry = await import("@sentry/node");
  sentry.init({ ...serverSentryOptions(dsn, env), ...overrides });
  return true;
}

export function serverSentryEnabled(): boolean {
  return sentry?.isInitialized() ?? false;
}

// Sentry's Express error handler: reports the error, then passes it on to the
// next error handler. Register it after every route, before any app error
// handler (#20's errorMiddleware). No-op without a DSN.
export function addSentryErrorHandler(app: Express): void {
  if (sentry?.isInitialized()) sentry.setupExpressErrorHandler(app);
}

// Fields for /api/server-info. A browser DSN is public by design: it only
// lets a client send events to the project.
export function sentryServerInfo(env: Env = getEnv()): {
  sentryDsn?: string;
  sentryEnvironment?: string;
  sentryTracesSampleRate?: number;
} {
  const dsn = sentryDsn(env);
  return dsn
    ? { sentryDsn: dsn, sentryEnvironment: env.NODE_ENV || "development", sentryTracesSampleRate: tracesSampleRate(env) }
    : {};
}

await initServerSentry();
