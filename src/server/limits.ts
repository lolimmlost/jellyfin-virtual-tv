import type { RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { ErrorEnvelope } from "./errors.js";

// Resource limits for a LAN-only app. Cloudflare's edge rate limiting doesn't
// apply here, so these in-app limits are the backstop (#25).

// ── Concurrent ffmpeg cap ────────────────────────────────────────────────
// Every /iptv/stream connection and every HLS channel session runs its own
// libx264 ffmpeg. The limiter counts them so one client, or a pile of open
// tabs, can't saturate the host.

/** Frees a slot. Safe to call more than once: only the first call counts. */
export type ReleaseSlot = () => void;

export interface StreamLimiter {
  /** Takes a slot, or returns null when the cap is reached. */
  tryAcquire(): ReleaseSlot | null;
  /** Slots in use right now. */
  readonly active: number;
  /** The cap. 0 means unlimited. */
  readonly max: number;
}

/** `max = 0` means unlimited. */
export function createStreamLimiter(max: number): StreamLimiter {
  if (!Number.isInteger(max) || max < 0) {
    throw new RangeError(
      `stream limit must be a whole number ≥ 0 (got ${max})`,
    );
  }
  let active = 0;
  return {
    tryAcquire() {
      if (max > 0 && active >= max) return null;
      active++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
      };
    },
    get active() {
      return active;
    },
    max,
  };
}

export const STREAM_LIMIT_RETRY_AFTER_SEC = 30;

/** 503 sent when the stream cap is reached, in the API's error envelope. */
export function sendStreamLimitReached(res: Response, max: number): void {
  res.setHeader("Retry-After", String(STREAM_LIMIT_RETRY_AFTER_SEC));
  const body: ErrorEnvelope = {
    code: "stream_limit",
    message: `Too many streams running (limit ${max}). Try again shortly.`,
    details: { max },
  };
  res.status(503).json(body);
}

// ── /api rate limits ─────────────────────────────────────────────────────
// Per client IP. Not applied to /iptv (players poll segments constantly) or
// /health.

export const API_RATE_LIMIT = { windowMs: 60_000, limit: 300 } as const;
// Each preview asks Jellyfin for up to CHANNEL_ITEM_LIMIT items.
export const PREVIEW_RATE_LIMIT = { windowMs: 60_000, limit: 30 } as const;

function limiter(options: { windowMs: number; limit: number }): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      code: "rate_limited",
      message: "Too many requests. Try again shortly.",
      details: { limit: options.limit, windowMs: options.windowMs },
    } satisfies ErrorEnvelope,
  });
}

/** 300 requests per minute per IP across /api. */
export function createApiRateLimiter(): RequestHandler {
  return limiter(API_RATE_LIMIT);
}

/** 30 requests per minute per IP for POST /api/channels/preview. */
export function createPreviewRateLimiter(): RequestHandler {
  return limiter(PREVIEW_RATE_LIMIT);
}
