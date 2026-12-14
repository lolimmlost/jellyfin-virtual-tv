import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { NextFunction, Request, Response } from "express";
import pino, {
  type DestinationStream,
  type Logger,
  type LoggerOptions,
} from "pino";
import { redactSecrets } from "./ffmpeg-filters.js";

// One shared logger for the server. Components get a child logger
// (`logger.child({ component: "hls" })`) instead of a "[hls]" text prefix, and
// each HTTP request gets one carrying its request id.
//
// Every logged string passes through redactSecrets, and any field named like
// an API key is replaced with "***", so call sites don't have to remember to
// scrub ffmpeg stderr or Jellyfin URLs themselves.

export const LOG_LEVELS = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "silent",
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

// LOG_LEVEL is read here until the env schema (#18) lands; it then moves into
// that schema with the same default and allowed values.
export function parseLogLevel(raw: string | undefined): {
  level: LogLevel;
  invalid?: string;
} {
  if (raw === undefined || raw.trim() === "") return { level: "info" };
  const value = raw.trim().toLowerCase();
  if ((LOG_LEVELS as readonly string[]).includes(value))
    return { level: value as LogLevel };
  return { level: "info", invalid: raw };
}

const SECRET_KEY = /^(api_?key|authorization)$/i;
const MAX_DEPTH = 8;

// Values JSON.stringify renders by themselves (Date via toJSON, Buffer, Map,
// Set) are passed through; everything else is walked as its own fields, the
// same shape JSON.stringify would give it.
function isOpaque(value: object): boolean {
  return (
    typeof (value as { toJSON?: unknown }).toJSON === "function" ||
    ArrayBuffer.isView(value) ||
    value instanceof Map ||
    value instanceof Set
  );
}

// Returns a redacted copy; never mutates what the caller passed in.
export function redactValue(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (typeof value === "string") return redactSecrets(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  if (depth >= MAX_DEPTH) return "[Truncated]";
  if (value instanceof Error) {
    seen.add(value);
    return redactValue(pino.stdSerializers.err(value), depth + 1, seen);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    return value.map((v) => redactValue(v, depth + 1, seen));
  }
  if (isOpaque(value)) return value;
  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SECRET_KEY.test(key) ? "***" : redactValue(v, depth + 1, seen);
  }
  return out;
}

export interface CreateLoggerOptions {
  level?: LogLevel;
  /** Human-readable output via pino-pretty instead of one JSON object per line. */
  pretty?: boolean;
  /** Write here instead of stdout (tests use an in-memory stream). */
  destination?: DestinationStream;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const opts: LoggerOptions = {
    level: options.level ?? "info",
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: ["api_key", "apiKey", "*.api_key", "*.apiKey"],
      censor: "***",
    },
    formatters: {
      log: (obj) => redactValue(obj) as Record<string, unknown>,
    },
    // Errors are already serialized and redacted by redactValue above.
    serializers: { err: (err: unknown) => err },
    hooks: {
      logMethod(args, method) {
        const out: unknown[] = args.map((a) =>
          typeof a === "string" ? redactSecrets(a) : a,
        );
        // pino takes the message from err.message when none is given, after
        // this hook, so supply a redacted one here.
        if (out.length === 1 && out[0] instanceof Error)
          out.push(redactSecrets(out[0].message));
        return (method as (...a: unknown[]) => void).apply(this, out);
      },
    },
  };
  let instance: Logger;
  if (options.destination) instance = pino(opts, options.destination);
  else if (options.pretty) {
    instance = pino({
      ...opts,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          singleLine: true,
          translateTime: "SYS:HH:MM:ss",
          ignore: "pid,hostname",
        },
      },
    });
  } else instance = pino(opts);
  return redactChildBindings(instance);
}

// pino writes child bindings ({ component }, { reqId }, ...) without passing
// them through formatters.log, so redact them when the child is made. Child
// loggers inherit this method from the root, so it covers every level.
function redactChildBindings(root: Logger): Logger {
  const baseChild = root.child;
  root.child = function (this: Logger, bindings, childOptions) {
    return baseChild.call(
      this,
      redactValue(bindings) as typeof bindings,
      childOptions,
    );
  } as Logger["child"];
  return root;
}

// Pretty output outside production, and only when pino-pretty (a dev
// dependency) is installed, so a production-only install still starts.
function wantPretty(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  try {
    createRequire(import.meta.url).resolve("pino-pretty");
    return true;
  } catch {
    return false;
  }
}

const configuredLevel = parseLogLevel(process.env.LOG_LEVEL);

export const logger: Logger = createLogger({
  level: configuredLevel.level,
  pretty: wantPretty(),
});

if (configuredLevel.invalid !== undefined) {
  logger.warn(
    { value: configuredLevel.invalid, allowed: LOG_LEVELS.join(", ") },
    "LOG_LEVEL is not a valid level; using info",
  );
}

// ── Request logging ─────────────────────────────────────────────────────

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

// Use the caller's X-Request-Id when it looks like an id; anything else
// (oversized, control characters, several values) gets a fresh one so it
// can't inject into logs or response headers.
export function resolveRequestId(
  header: string | string[] | undefined,
): string {
  if (typeof header === "string" && REQUEST_ID.test(header)) return header;
  return randomUUID();
}

export function pathWithoutQuery(url: string): string {
  const i = url.indexOf("?");
  return i === -1 ? url : url.slice(0, i);
}

const STREAM_PATH = /^\/iptv\/stream\//;
const HLS_PATH = /^\/iptv\/hls\//;

function completionLevel(
  status: number,
  path: string,
): "error" | "warn" | "info" | "debug" {
  if (status >= 500) return "error";
  if (status >= 400) return "warn";
  // Players poll the HLS playlist and fetch a segment every few seconds.
  if (HLS_PATH.test(path)) return "debug";
  return "info";
}

type RequestLike = Pick<Request, "method" | "headers"> & {
  originalUrl?: string;
  url?: string;
};
type ResponseLike = Pick<
  Response,
  "setHeader" | "once" | "statusCode" | "writableFinished" | "locals"
>;

/**
 * Express middleware: sets X-Request-Id, puts a child logger on
 * `res.locals.log`, and logs method, path (no query string), status and
 * latency when the response completes. `/iptv/stream/*` logs connect and
 * disconnect instead (never per chunk); `/health` is not logged because the
 * Docker healthcheck polls it.
 */
export function requestLogger(base: Logger = logger) {
  return (req: RequestLike, res: ResponseLike, next: NextFunction): void => {
    const reqId = resolveRequestId(req.headers["x-request-id"]);
    res.setHeader("X-Request-Id", reqId);
    const log = base.child({ reqId });
    res.locals.log = log;

    const path = pathWithoutQuery(req.originalUrl ?? req.url ?? "");
    if (path === "/health") {
      next();
      return;
    }

    const started = performance.now();
    const elapsedMs = () => Math.round(performance.now() - started);
    const fields = { method: req.method, path };

    if (STREAM_PATH.test(path)) {
      log.info(fields, "stream connected");
      res.once("close", () => {
        log.info(
          { ...fields, status: res.statusCode, durationMs: elapsedMs() },
          "stream disconnected",
        );
      });
    } else {
      let logged = false;
      const done = (aborted: boolean) => {
        if (logged) return;
        logged = true;
        const level = completionLevel(res.statusCode, path);
        log[level](
          {
            ...fields,
            status: res.statusCode,
            durationMs: elapsedMs(),
            ...(aborted ? { aborted: true } : {}),
          },
          "request completed",
        );
      };
      res.once("finish", () => done(false));
      res.once("close", () => done(!res.writableFinished));
    }
    next();
  };
}

/** The request's logger (carries its reqId), or the root logger outside a request. */
export function requestLog(res: Pick<Response, "locals">): Logger {
  return (res.locals.log as Logger | undefined) ?? logger;
}
