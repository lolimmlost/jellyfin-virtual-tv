import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import type { NodeOptions } from "@sentry/node";
import { scrubBreadcrumb, scrubEvent, sentryDataCollection } from "../shared/sentry-scrub.js";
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
type Env = Pick<AppEnv, "SENTRY_DSN" | "NODE_ENV" | "SOURCE_COMMIT">;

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

export function serverSentryOptions(dsn: string, env: Env = getEnv()): NodeOptions {
  return {
    dsn,
    release: releaseVersion(env),
    environment: env.NODE_ENV || "development",
    dataCollection: sentryDataCollection(),
    includeLocalVariables: false,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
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
export function sentryServerInfo(env: Env = getEnv()): { sentryDsn?: string; sentryEnvironment?: string } {
  const dsn = sentryDsn(env);
  return dsn ? { sentryDsn: dsn, sentryEnvironment: env.NODE_ENV || "development" } : {};
}

await initServerSentry();
