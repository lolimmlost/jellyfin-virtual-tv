import cors from "cors";
import type { RequestHandler } from "express";

// Cross-origin access is off unless CORS_ORIGIN lists the origin. The UI is
// served from the same origin, and Jellyfin / IPTV players aren't browsers, so
// none of them need CORS. A wildcard default let any web page a LAN user
// opened read the library through /api/jellyfin and change channels.
// CORS_ORIGIN="*" is still honoured as an explicit opt-in.
export function parseCorsOrigins(value: string | undefined): string[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function corsMiddleware(allowed: string[]): RequestHandler {
  if (allowed.includes("*")) return cors({ origin: "*" });
  if (allowed.length === 0) return cors({ origin: false });
  return cors({ origin: allowed });
}
