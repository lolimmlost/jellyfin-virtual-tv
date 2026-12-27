import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Every runtime setting the server reads goes through this file. Nothing else
// in src/server reads process.env: call getEnv() instead. Two exceptions:
// logger.ts gets LOG_LEVEL from readLogLevel() below, which reads only that
// variable, because the logger has to work before (and while) the rest of the
// environment is validated; and it reads NODE_ENV itself.
//
// Two kinds of problem are handled differently, on purpose:
// - Missing Jellyfin settings, a malformed BASE_URL and an unknown LOG_LEVEL
//   only warn. Dev against
//   dev/mock-jellyfin.mjs starts without Jellyfin, and a bad BASE_URL used to
//   come from Coolify itself (see CONTEXT.md), so crashing there would take
//   the app down for a value it can live without.
// - Anything else that is set but invalid (PORT, SCHEDULE_TZ,
//   CHANNEL_ITEM_LIMIT, MAX_CONCURRENT_STREAMS, BACKUP_KEEP, JELLYFIN_URL,
//   SENTRY_DSN, SENTRY_TRACES_SAMPLE_RATE) throws an EnvError that lists every bad
//   variable, and the server exits 1 at startup (see check-env.ts).

export interface Env {
  /** Jellyfin server URL, kept exactly as set (no trailing-slash cleanup). */
  readonly JELLYFIN_URL?: string;
  readonly JELLYFIN_API_KEY?: string;
  /** External URL baked into M3U stream URLs. Unset when missing or malformed. */
  readonly BASE_URL?: string;
  readonly PORT: number;
  readonly DB_PATH: string;
  /** Origins allowed cross-origin access. Unset or empty means none (same-origin only); "*" allows all. */
  readonly CORS_ORIGIN?: readonly string[];
  readonly SCHEDULE_TZ: string;
  readonly CHANNEL_ITEM_LIMIT: number;
  /** Most ffmpeg streams (/iptv/stream connections plus HLS sessions) at once. 0 = unlimited. */
  readonly MAX_CONCURRENT_STREAMS: number;
  readonly SOURCE_COMMIT?: string;
  /** Sentry project DSN. Unset means error tracking is off (see instrument.ts). */
  readonly SENTRY_DSN?: string;
  /** Share of requests Sentry traces, 0 to 1. Unset means 0.1 in production, 1 elsewhere (instrument.ts). */
  readonly SENTRY_TRACES_SAMPLE_RATE?: number;
  readonly NODE_ENV?: string;
  /** Where the daily snapshots go. Defaults to `backups/` next to DB_PATH. */
  readonly BACKUP_DIR: string;
  /** How many daily snapshots to keep. 0 turns backups off. */
  readonly BACKUP_KEEP: number;
  readonly LOG_LEVEL: LogLevel;
}

export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type EnvSource = Record<string, string | undefined>;

export class EnvError extends Error {
  readonly issues: readonly string[];

  constructor(issues: string[]) {
    super(`Invalid environment:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "EnvError";
    this.issues = issues;
  }
}

export const DEFAULTS = {
  PORT: 3000,
  // Same place as before: data/ at the repo root (or /app/data in the image),
  // resolved from this file's directory, which is also db.ts's directory.
  DB_PATH: path.join(path.dirname(fileURLToPath(import.meta.url)), "../../data/virtual-tv.db"),
  SCHEDULE_TZ: "America/Los_Angeles",
  CHANNEL_ITEM_LIMIT: 5000,
  // Unlimited until the owner picks a value, so behaviour doesn't change (#25).
  MAX_CONCURRENT_STREAMS: 0,
  BACKUP_KEEP: 14,
  LOG_LEVEL: "info",
} as const;

/**
 * Parse a LOG_LEVEL value: case and surrounding spaces are ignored, unset or
 * empty means the default, and an unknown value falls back to the default
 * with `invalid` set to what was given.
 */
export function parseLogLevel(raw: string | undefined): { level: LogLevel; invalid?: string } {
  if (raw === undefined || raw.trim() === "") return { level: DEFAULTS.LOG_LEVEL };
  const value = raw.trim().toLowerCase();
  if ((LOG_LEVELS as readonly string[]).includes(value)) return { level: value as LogLevel };
  return { level: DEFAULTS.LOG_LEVEL, invalid: raw };
}

/**
 * LOG_LEVEL alone, without validating anything else, for logger.ts: the logger
 * is created before getEnv() runs, so getEnv() can't be its source. An unknown
 * value gives the default here; loadEnv() reports it as a warning.
 */
export function readLogLevel(source: EnvSource = process.env): LogLevel {
  return parseLogLevel(source.LOG_LEVEL).level;
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const wholeNumber = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, "must be a whole number")
    .transform(Number)
    .pipe(z.number().int().min(min, `must be at least ${min}`).max(max, `must be at most ${max}`));

const schemas = {
  JELLYFIN_URL: z.string().refine(isHttpUrl, "must be an http(s) URL, e.g. http://jellyfin:8096"),
  PORT: wholeNumber(1, 65535),
  SCHEDULE_TZ: z.string().refine(isTimeZone, "must be an IANA time zone, e.g. America/Los_Angeles"),
  CHANNEL_ITEM_LIMIT: wholeNumber(1, Number.MAX_SAFE_INTEGER),
  MAX_CONCURRENT_STREAMS: wholeNumber(0, Number.MAX_SAFE_INTEGER),
  BACKUP_KEEP: wholeNumber(0, Number.MAX_SAFE_INTEGER),
  // Same check as before the schema: scheme://host at the start.
  BASE_URL: z.string().regex(/^https?:\/\/[^\s/]+/i),
  SENTRY_DSN: z.string().trim().refine(isHttpUrl, "must be a Sentry DSN URL, e.g. https://key@o0.ingest.sentry.io/0"),
  SENTRY_TRACES_SAMPLE_RATE: z
    .string()
    .trim()
    .regex(/^(\d+(\.\d*)?|\.\d+)$/, "must be a number from 0 to 1, e.g. 0.1")
    .transform(Number)
    .pipe(z.number().min(0, "must be at least 0").max(1, "must be at most 1")),
};

/**
 * Validate an environment. Pure: reads only `source`, logs nothing.
 * Throws EnvError listing every fatal problem; returns non-fatal ones as warnings.
 */
export function loadEnv(source: EnvSource): { env: Env; warnings: string[] } {
  const warnings: string[] = [];
  const issues: string[] = [];

  // An empty string counts as unset, as the old `process.env.X || default` did.
  const read = (name: string): string | undefined => {
    const value = source[name];
    return value === "" ? undefined : value;
  };

  // Unset → undefined. Set but invalid → recorded as an issue, undefined.
  const parse = <T>(name: keyof typeof schemas, schema: z.ZodType<T, string>): T | undefined => {
    const raw = read(name);
    if (raw === undefined) return undefined;
    const result = schema.safeParse(raw);
    if (result.success) return result.data;
    // JELLYFIN_URL can carry credentials, so its value is never echoed.
    const shown = name === "JELLYFIN_URL" || name === "SENTRY_DSN" ? "" : ` (got "${raw}")`;
    issues.push(`${name}: ${result.error.issues[0]?.message ?? "invalid"}${shown}`);
    return undefined;
  };

  const JELLYFIN_URL = parse("JELLYFIN_URL", schemas.JELLYFIN_URL);
  const JELLYFIN_API_KEY = read("JELLYFIN_API_KEY");
  if (!read("JELLYFIN_URL") || !JELLYFIN_API_KEY) {
    warnings.push("WARNING: JELLYFIN_URL and/or JELLYFIN_API_KEY not set. Jellyfin features will be unavailable.");
  }

  let BASE_URL = read("BASE_URL");
  if (BASE_URL !== undefined && !schemas.BASE_URL.safeParse(BASE_URL).success) {
    warnings.push(
      `WARNING: BASE_URL is not a valid URL (got: "${BASE_URL}"). Ignoring it and falling back to request-based detection. Set BASE_URL to something like "http://your-host:3336".`,
    );
    BASE_URL = undefined;
  }

  const PORT = parse("PORT", schemas.PORT) ?? DEFAULTS.PORT;
  const SCHEDULE_TZ = parse("SCHEDULE_TZ", schemas.SCHEDULE_TZ) ?? DEFAULTS.SCHEDULE_TZ;
  const CHANNEL_ITEM_LIMIT = parse("CHANNEL_ITEM_LIMIT", schemas.CHANNEL_ITEM_LIMIT) ?? DEFAULTS.CHANNEL_ITEM_LIMIT;
  const MAX_CONCURRENT_STREAMS =
    parse("MAX_CONCURRENT_STREAMS", schemas.MAX_CONCURRENT_STREAMS) ?? DEFAULTS.MAX_CONCURRENT_STREAMS;
  const SENTRY_DSN = parse("SENTRY_DSN", schemas.SENTRY_DSN);
  const SENTRY_TRACES_SAMPLE_RATE = parse("SENTRY_TRACES_SAMPLE_RATE", schemas.SENTRY_TRACES_SAMPLE_RATE);
  const BACKUP_KEEP = parse("BACKUP_KEEP", schemas.BACKUP_KEEP) ?? DEFAULTS.BACKUP_KEEP;
  const DB_PATH = read("DB_PATH") ?? DEFAULTS.DB_PATH;

  // Same parsing as parseCorsOrigins in cors.ts: split, trim, drop empties.
  const corsRaw = read("CORS_ORIGIN");
  const CORS_ORIGIN = corsRaw === undefined ? undefined : corsRaw.split(",").map((s) => s.trim()).filter(Boolean);

  const logLevel = parseLogLevel(read("LOG_LEVEL"));
  if (logLevel.invalid !== undefined) {
    warnings.push(
      `WARNING: LOG_LEVEL is not a valid level (got: "${logLevel.invalid}"). Using "${DEFAULTS.LOG_LEVEL}". Allowed: ${LOG_LEVELS.join(", ")}.`,
    );
  }

  if (issues.length > 0) throw new EnvError(issues);

  const env: Env = {
    JELLYFIN_URL,
    JELLYFIN_API_KEY,
    BASE_URL,
    PORT,
    DB_PATH,
    CORS_ORIGIN: CORS_ORIGIN && Object.freeze(CORS_ORIGIN),
    SCHEDULE_TZ,
    CHANNEL_ITEM_LIMIT,
    MAX_CONCURRENT_STREAMS,
    SOURCE_COMMIT: read("SOURCE_COMMIT"),
    SENTRY_DSN,
    SENTRY_TRACES_SAMPLE_RATE,
    NODE_ENV: read("NODE_ENV"),
    BACKUP_DIR: read("BACKUP_DIR") ?? path.join(path.dirname(DB_PATH), "backups"),
    BACKUP_KEEP,
    LOG_LEVEL: logLevel.level,
  };
  return { env: Object.freeze(env), warnings };
}

let cached: Env | undefined;
let cachedWarnings: readonly string[] = [];

/**
 * The validated process environment, loaded once. Throws EnvError if the
 * environment is invalid. Non-fatal warnings are kept for envWarnings();
 * check-env.ts logs them at startup.
 */
export function getEnv(): Env {
  if (!cached) {
    const { env, warnings } = loadEnv(process.env);
    cachedWarnings = warnings;
    cached = env;
  }
  return cached;
}

/** Non-fatal warnings from the last successful getEnv(). */
export function envWarnings(): readonly string[] {
  return cachedWarnings;
}
