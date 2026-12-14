import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { redactSecrets } from "./ffmpeg-filters.js";
import { logger } from "./logger.js";

// One error shape for every API failure: { code, message, details? }.
//
// Routes throw an AppError (or call one of the helpers below) and the central
// errorMiddleware turns it into the response. Anything that is not an AppError
// becomes a generic 500, so a raw error message (which can carry internal URLs
// or the Jellyfin api_key) never reaches the client. The original is logged.

export interface ErrorEnvelope {
  code: string;
  message: string;
  details?: unknown;
}

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, status: number, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const validation = (message: string, details?: unknown) =>
  new AppError("validation", 400, message, details);

export const notFound = (message: string, details?: unknown) =>
  new AppError("not_found", 404, message, details);

export const conflict = (message: string, details?: unknown) =>
  new AppError("conflict", 409, message, details);

export const upstream = (message: string, details?: unknown) =>
  new AppError("upstream", 502, message, details);

export const notConfigured = (message: string, details?: unknown) =>
  new AppError("not_configured", 503, message, details);

// Express 4 doesn't catch a rejected promise from an async handler, so the
// request would hang. Wrap async routes so rejections reach errorMiddleware.
export function asyncHandler<Req extends Request = Request, Res extends Response = Response>(
  fn: (req: Req, res: Res, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req as Req, res as Res, next)).catch(next);
  };
}

/** Exported so tests can capture what the error handler logs. */
export const errorLog = logger.child({ component: "http" });

// Path only: query strings can carry api_key (the logger also redacts it).
function logError(req: Request, err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
  errorLog.error({ method: req.method, path: req.path, err: redactSecrets(text) }, "unhandled error");
}

// body-parser / http-errors failures (bad JSON, oversized body). Their own
// messages are not passed through either.
function clientErrorFor(err: unknown): { status: number; envelope: ErrorEnvelope } | null {
  if (!err || typeof err !== "object") return null;
  const e = err as { status?: unknown; statusCode?: unknown; type?: unknown; expose?: unknown };
  const status = typeof e.status === "number" ? e.status : typeof e.statusCode === "number" ? e.statusCode : 0;
  if (status < 400 || status >= 500 || e.expose !== true) return null;
  if (e.type === "entity.parse.failed") {
    return { status, envelope: { code: "validation", message: "Request body is not valid JSON" } };
  }
  if (e.type === "entity.too.large") {
    return { status, envelope: { code: "payload_too_large", message: "Request body is too large" } };
  }
  return { status, envelope: { code: "bad_request", message: "Bad request" } };
}

export const errorMiddleware: ErrorRequestHandler = (err, req, res, next) => {
  // Streaming routes may fail after the response has started; let Express
  // close the connection instead of writing a second body.
  if (res.headersSent) {
    logError(req, err);
    next(err);
    return;
  }

  if (err instanceof AppError) {
    const body: ErrorEnvelope = { code: err.code, message: err.message };
    if (err.details !== undefined) body.details = err.details;
    res.status(err.status).json(body);
    return;
  }

  const clientError = clientErrorFor(err);
  if (clientError) {
    res.status(clientError.status).json(clientError.envelope);
    return;
  }

  logError(req, err);
  const body: ErrorEnvelope = { code: "internal", message: "Internal error" };
  res.status(500).json(body);
};
