import "./check-env.js"; // must stay first: validates env before db.ts opens the database
// Must stay second: starts Sentry (only when SENTRY_DSN is set).
import { addSentryErrorHandler, sentryServerInfo } from "./instrument.js";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { readFileSync } from "fs";
import { corsMiddleware } from "./cors.js";
import db from "./db.js"; // Initializes and migrates the database on startup
import { getEnv } from "./env.js";
import { releaseName } from "../shared/release.js";
import { pendingMigrations } from "./migrations.js";
import { buildHealth, buildServerInfo } from "./health.js";
import { scheduleBackups } from "./backup.js";
import { jellyfinRouter } from "./routes/jellyfin.js";
import { iptvRouter } from "./routes/iptv.js";
import { channelRouter } from "./routes/channels.js";
import { getAllChannels, getSchedule, getScheduleCacheStats, keepSchedulesWarm } from "./schedule.js";
import { getStreamStats } from "./runtime-stats.js";
import { logger, requestLogger } from "./logger.js";
import { errorMiddleware, notFound } from "./errors.js";
import { shutdown, isShuttingDown } from "./shutdown.js";
import { createApiRateLimiter, createPreviewRateLimiter } from "./limits.js";

const shutdownLog = logger.child({ component: "shutdown" });

const healthLog = logger.child({ component: "health" });

// Missing Jellyfin settings and a malformed BASE_URL are warned about at
// startup (check-env.ts logs getEnv()'s warnings). A malformed BASE_URL is
// treated as unset, so the IPTV routes fall back to per-request detection.

// Resolve the running version. Priority:
//   1. SOURCE_COMMIT env (Coolify exposes this automatically at runtime)
//   2. version.json baked in by the Dockerfile (--build-arg GIT_SHA=...)
//   3. "unknown" (e.g. `npm run dev` with no .env override)
const versionInfo: { version: string; builtAt: string } = (() => {
  const fromFile: { version?: string; builtAt?: string } = (() => {
    try {
      const filename = fileURLToPath(import.meta.url);
      const candidates = [
        path.join(path.dirname(filename), "../../version.json"),
        "/app/version.json",
      ];
      for (const p of candidates) {
        try {
          return JSON.parse(readFileSync(p, "utf8"));
        } catch {}
      }
    } catch {}
    return {};
  })();
  const sourceCommit = getEnv().SOURCE_COMMIT;
  // Short sha either way; same rule as Sentry's release name (shared/release.ts).
  const version = releaseName(sourceCommit, fromFile.version) ?? "unknown";
  const builtAt = fromFile.builtAt || "unknown";
  return { version, builtAt };
})();

const app = express();
const { PORT, CORS_ORIGIN } = getEnv();

app.use(requestLogger());
// No CORS headers unless CORS_ORIGIN lists the origin (GHSA-6pvf-7fpc-fr2w).
app.use(corsMiddleware([...(CORS_ORIGIN ?? [])]));
app.use(express.json());
// Express 5 leaves req.body undefined when no body was parsed (Express 4 set
// it to {}). The routes read fields off it directly, so keep the old default:
// a POST with no JSON body gets a 400 from validation, not a TypeError.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// Health check — used by Docker HEALTHCHECK. Database and schema only, never
// Jellyfin: Jellyfin being down must not restart this container. 503 when degraded.
app.get("/health", (_req, res) => {
  const health = buildHealth({
    ...versionInfo,
    dbCheck: () => {
      db.prepare("SELECT 1").get();
    },
    migrations: () => pendingMigrations(db),
  });
  res.status(health.status === "ok" ? 200 : 503).json(health);
});

// Detailed health — used by auto-polish runner and diagnostics
app.get("/health/detailed", async (_req, res) => {
  const channels = getAllChannels();
  const emptyChannels: string[] = [];
  let withSchedule = 0;

  for (const ch of channels) {
    try {
      const slots = await getSchedule(ch);
      if (slots.length > 0) {
        withSchedule++;
      } else {
        emptyChannels.push(ch.name);
      }
    } catch (err) {
      healthLog.warn({ channel: ch.name, error: err instanceof Error ? err.message : String(err) }, "schedule check failed");
      emptyChannels.push(ch.name);
    }
  }

  let jellyfin = { reachable: false, serverName: "" };
  const { JELLYFIN_URL: jellyfinUrl, JELLYFIN_API_KEY: apiKey } = getEnv();
  if (jellyfinUrl && apiKey) {
    try {
      const resp = await fetch(`${jellyfinUrl}/System/Info`, {
        headers: { Authorization: `MediaBrowser Token="${apiKey}"` },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        const info = await resp.json();
        jellyfin = { reachable: true, serverName: info.ServerName || "" };
      }
    } catch (err) {
      healthLog.warn({ error: err instanceof Error ? err.message : String(err) }, "Jellyfin unreachable");
    }
  }

  res.json({
    status: "ok",
    ...versionInfo,
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    channels: { total: channels.length, withSchedule, empty: emptyChannels },
    scheduleCache: getScheduleCacheStats(),
    streams: getStreamStats(),
    jellyfin,
  });
});

// API routes, rate-limited per IP (not /iptv or /health; see limits.ts).
// server-info: version, apiVersion and features (#22), plus the browser
// Sentry DSN when one is configured (#26).
app.get("/api/server-info", (_req, res) => {
  res.json({ ...buildServerInfo(versionInfo), ...sentryServerInfo() });
});
app.post("/api/channels/preview", createPreviewRateLimiter());
app.use("/api", createApiRateLimiter());
app.use("/api/jellyfin", jellyfinRouter);
app.use("/api/channels", channelRouter);
// Unknown /api paths get a 404 envelope instead of falling through to the SPA.
app.use("/api", (_req, _res, next) => next(notFound("API route not found")));

// IPTV endpoints (M3U + XMLTV + streams)
app.use("/iptv", iptvRouter);

// Serve React frontend in production
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Vite builds hidden source maps for Sentry (#33). Keep them off the web.
app.use((req, res, next) => (req.path.endsWith(".map") ? res.status(404).end() : next()));
app.use(express.static(path.join(__dirname, "../client")));
// "/{*splat}" is Express 5's catch-all (path-to-regexp 8); the braces make it
// match "/" as well.
app.get("/{*splat}", (_req, res) => {
  res.sendFile(path.join(__dirname, "../client/index.html"));
});

// Daily snapshot on the data volume (BACKUP_DIR, BACKUP_KEEP). A failed
// snapshot only logs.
const { BACKUP_DIR, BACKUP_KEEP } = getEnv();
scheduleBackups(db, { dir: BACKUP_DIR, keep: BACKUP_KEEP });

// Reports 5xx route errors to Sentry (4xx AppErrors are skipped), then passes
// them on. Must come after every route and before errorMiddleware.
addSentryErrorHandler(app);

// Central error handler: must come after every router. Turns AppError into
// { code, message, details } and anything else into a generic 500.
app.use(errorMiddleware);

const server = app.listen(PORT, "0.0.0.0", (err) => {
  // Express 5 hands listen errors (EADDRINUSE and the like) to this callback
  // instead of letting them crash the process. Rethrow so it still exits.
  if (err) throw err;
  logger.info({ port: PORT }, "Virtual TV server running");
  keepSchedulesWarm();
});

// Graceful shutdown. Docker sends SIGTERM on every redeploy and SIGKILL 10s
// later; Ctrl+C in dev sends SIGINT. Stop taking new connections, run the
// shutdown hooks (ffmpeg, HLS temp folders, SQLite) within their 8s deadline,
// then exit. server.close() isn't awaited: an open /stream response only ends
// once the hooks have stopped its ffmpeg.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (isShuttingDown()) {
      shutdownLog.info(`${signal} received again, already shutting down`);
      return;
    }
    shutdownLog.info(`${signal} received, stopping (pid ${process.pid})`);
    server.close();
    shutdown(signal).then(() => process.exit(0));
  });
}
