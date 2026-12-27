# Changelog

## Unreleased

- Settings are checked at startup by one schema (`src/server/env.ts`). A set but invalid `PORT`, `SCHEDULE_TZ`, `CHANNEL_ITEM_LIMIT` or `JELLYFIN_URL` now stops the server with an error naming each bad variable; missing Jellyfin settings and a malformed `BASE_URL` still only warn (#18).
- Database migrations are versioned and tracked in `PRAGMA user_version` (`src/server/migrations.ts`); the server refuses to start on a database newer than the build, and only snapshots before a version that changes the schema (#21).
- Server logs are structured (pino): JSON lines in production, readable in dev, `LOG_LEVEL` sets the level, every response gets an `X-Request-Id`, and API keys are scrubbed from every log line (#19).
- **Changed (API error bodies change shape):** every `/api` error is now `{ code, message, details? }` instead of `{ error }`, raw error messages are never returned (Jellyfin failures are a 502 `upstream`, unknown errors a 500 `internal`), and the UI shows the server's message when a create, save or delete fails, such as "Channel number 5 is already taken" (#20).
- Channel setting defaults live in one place, `src/shared/channel-defaults.ts`; the server and the channel editor both use it, and the editor now saves its whole draft (#12).
- **Graceful shutdown** on SIGTERM/SIGINT: stops every ffmpeg (live `/stream` and HLS), removes the HLS temp folders, checkpoints and closes SQLite, then exits 0 within 8s, before Docker's SIGKILL (#24).
- `/health` now checks the database and pending migrations and answers 503 when degraded (still no Jellyfin call); new `GET /api/server-info` reports version, API version and features (#22).
- Cap concurrent ffmpeg streams with `MAX_CONCURRENT_STREAMS` (default 0, unlimited; over the cap a new stream gets 503 `stream_limit` with `Retry-After: 30`) and rate-limit `/api` to 300 requests a minute per IP, 30 for channel previews, with a 429 `rate_limited` (#25).
- Error tracking with Sentry on the server and in the web UI (#26). Off unless `SENTRY_DSN` is set; the Jellyfin API key is scrubbed from events and breadcrumbs.
- Upgraded to Express 5, which clears the moderate `qs` advisories from `npm audit --omit=dev`. Express 5 sends a rejected async route to the error handler itself, so #20's `asyncHandler` is gone, and the `/iptv` async routes, which were never wrapped, now get a 500 instead of an unhandled rejection. An HTTP smoke test (`test/smoke.test.ts`) runs the server against the mock Jellyfin in `npm test` (#30).
- Sentry performance tracing on the server and in the web UI: 10% of requests in production and all of them elsewhere, or `SENTRY_TRACES_SAMPLE_RATE` (0 to 1; the browser gets the same rate from `/api/server-info`). `/iptv/stream`, HLS and `/health` requests are never traced, and the API key is scrubbed from span names and attributes (#68).
- The Docker build uploads the browser source maps to Sentry when it gets a `SENTRY_AUTH_TOKEN` BuildKit secret (never a build arg, never in the runtime image), so browser errors show original `src/client/...` frames; without the token the build skips the upload. The image no longer contains `.map` files. The release name is the short commit sha the app reports, now shared by `/health`, `/api/server-info` and Sentry (`src/shared/release.ts`), so a full `GIT_SHA` is reported as its short form (#69).
- Upgraded the web UI to React 19 and Vite 8, and cleared the moderate `semver` advisory from `npm audit --omit=dev`; no behaviour or visual change intended.
- Channel schedules are built at startup and refreshed every 45 minutes, so the first tune-in, playlist or guide request no longer waits for Jellyfin lookups. A failed lookup no longer blanks a channel for an hour: the last good schedule is kept, or the lookup is retried after 30 seconds.
- New **Direct** stream mode, per channel and off by default: ffmpeg reads each episode's original file and encodes it once, instead of re-encoding a Jellyfin transcode, so a channel starts in well under a second instead of several. 4K, HDR and unreadable files fall back to a Jellyfin transcode. Older builds treat the mode as Transcode.
- `App.tsx` is split into `ChannelList`, `ChannelDetail`, `ChannelEditor`, `FilterEditor` and `FormParts` under `src/client/components/`, with the pure helpers moved to `src/client/format.ts`; no behaviour or visual change (#28).

### Added
- **Daily database snapshot** on the data volume: one `virtual-tv-YYYY-MM-DD.db` a day in `BACKUP_DIR` (default `backups/` next to the database), keeping the newest `BACKUP_KEEP` (default 14, `0` turns it off). Restore steps are in the README (#29).

### Development
- CI now also runs a Biome lint ratchet (no file may get more findings than on `main`), a production `npm audit` gate (high and critical), and a gitleaks scan of the full history; Dependabot opens weekly npm and GitHub Actions updates; Node is pinned to 22 (`.nvmrc`, `engines`).
- Repo docs: `CLAUDE.md`, `SECURITY.md`, `CONTRIBUTING.md` (moved out of the README), a pull request template and a code of conduct (Contributor Covenant 2.1).

### Removed
- Unused `fast-xml-parser` dependency (the XMLTV guide is built by hand), which
  clears its two moderate `npm audit` advisories. (#16)

### Fixed
- Viewer disconnects no longer count as stream failures in `/health/detailed` (`streams.totalFailures`). (#23)

### Changed
- `/iptv/stream` and the HLS stream now build their ffmpeg command in one place, `src/server/ffmpeg-args.ts`, with tests that pin every argument. The command itself is unchanged. (#13)
- The Docker image now runs as the `node` user instead of root; on start it gives root-owned files in `/app/data` to `node` once, so existing volumes keep working (#27).

### Documentation
- How audio setting changes take effect (stop and re-tune; no tuner or guide
  refresh), in the channel editor and README → Troubleshooting.

## 1.1.1 — 2026-12-14

### Security
- **Cross-origin access is now off by default** (GHSA-6pvf-7fpc-fr2w). Before
  this release the server sent `Access-Control-Allow-Origin: *` unless
  `CORS_ORIGIN` was set. So any web page opened in a browser that could reach
  the app could read the Jellyfin library through `/api/jellyfin/*` (which
  uses the server's API key) and create, change or delete channels. Now no
  CORS headers are sent unless the origin is listed in `CORS_ORIGIN`.
  `CORS_ORIGIN=*` keeps the old behaviour as an explicit choice.

### Upgrading
- Nothing to do for the channel UI, Jellyfin and IPTV players: they are
  same-origin or not browsers.
- If a browser app on another origin (a dashboard, say) calls the API or
  plays streams directly, add its origin to `CORS_ORIGIN`.

## 1.1.0 — 2026-12-13

### Added
- **Loudness normalization** per channel: evens out volume between episodes,
  shows and movies (ffmpeg `loudnorm`, EBU R128, -16 LUFS). Adds about 3s to
  tune-in while it looks ahead.
- **Audio gain** per channel, -20 to +20 dB in 0.5 dB steps. Applied after
  normalization, so it shifts a consistent level rather than each source's own.
- Both are in the channel editor (General → Loudness Normalization / Audio
  Gain) and the API (`audioNormalize`, `audioGainDb` on `POST`/`PUT
  /api/channels`). Changes apply the next time a client tunes in.

### Changed
- Database migrations now run in one transaction, and the server snapshots the
  database first (`virtual-tv.db.pre-migration-<timestamp>.bak`, logged as
  `[db] backed up to …`) when it already holds channels.
- `PUT /api/channels/:id` now rejects an empty `name` or a non-positive
  `number` when they are sent (previously only `POST` checked them). Channel
  input validation lives in one place, `src/server/channel-validation.ts`.

### Development
- Unit tests (`npm test`, Node's built-in test runner) for the schedule
  engine, ffmpeg filter building, secret redaction and channel validation.
- CI on every pull request: typecheck, tests, production build.
- README: *Contributing* section.

### Upgrading
- Existing channels default to normalization off and 0 dB gain, so they sound
  exactly as before.
- The upgrade adds two columns (`audio_gain_db`, `audio_normalize`). Rolling
  back to 1.0.0 works without touching the database; to undo the schema change
  too, see README → *Rolling back a database migration*.
- Large positive gain on top of normalization can clip loud peaks
  (normalization leaves 1.5 dB of headroom).

## 1.0.0 — 2026-11-15

First stable release. Virtual live-TV channels built from a Jellyfin library,
served as an M3U tuner + XMLTV guide for Jellyfin Live TV or any IPTV player.

### Features
- Virtual channels from library, genre, tag, item-type and title-match filters,
  with Smart QuickCreate (natural-language keywords → filters)
- Deterministic 48-hour schedules (random or sequential), so the guide and the
  stream always agree and restarts never desync
- XMLTV guide with thumbnails; M3U tuner; MPEG-TS stream and HLS endpoints
- Gapless 3-episode concat batches, uniformly re-encoded to H.264 + AAC LC
  stereo so mixed-codec libraries transition cleanly
- Per-channel audio language selection
- Channel management UI with live schedule preview; `/health` with build info
  and stream stats; Docker / Coolify deploy

### Fixed since 0.1.0
- **Episode replayed instead of advancing** when a batch ended early (e.g. the
  next file failed to open at a show boundary). Batches now resume from the
  content actually emitted, the TS pipe is paced to real time (90s tune-in
  burst), and a slot is skipped after 2 failed starts.
- **Video timestamps jumped ~90s backwards at batch handovers**, because PTS
  was re-read from the wall clock while the pipe ran ahead of it. Each
  connection now carries PTS forward from what the previous batch emitted.
- **Tuning in landed minutes behind the guide** when the episode was already
  being transcoded for another tune: Jellyfin reuses transcode jobs that share
  a play session regardless of start time. Every upstream request now sends a
  unique `PlaySessionId`.
- **ffmpeg processes leaked** when a player stopped reading (full buffer) and
  then disconnected; each one stayed blocked forever. Disconnects now drain the
  pipe so ffmpeg can exit cleanly on SIGTERM, with SIGKILL as a backstop.
- **Jellyfin API key exposed** in ffmpeg error output, which reached the
  console and the unauthenticated `/health/detailed` (`streams.lastError`).
  `api_key` is now redacted before anything is logged or tracked. If others
  can reach `/health/detailed` or read old logs, rotate the key.
- **Random channels cycled the same few shows**: items were sorted by name
  and cut to 300 before shuffling. The pool is now 5000
  (`CHANNEL_ITEM_LIMIT`), and channel queries no longer request
  `MediaSources`, so a large pool loads in under a second instead of ~12s.
- A batch that ends early without an ffmpeg error (a later file failed to
  open) is now logged instead of passing silently.
- Runtime dependency advisories (express → body-parser / proxy-addr / qs)
  updated to patched versions.

### Known issues
- Jellyfin **server 12.4 + Jellyfin iOS app 1.8.0**: Live TV playback starts
  and the app drops its connection within a second. The stream itself is fine
  (plays in VLC / IPTV players). Workaround: use an IPTV player directly — see
  README → *Watching without Jellyfin*.
- Jellyfin web on iOS in picture-in-picture / background: iOS suspends the page,
  Jellyfin's kill timer stops the transcode after ~1 minute.
- Mixing 4:3 and 16:9 shows in one channel can stretch the picture (ffmpeg
  scales later files to the first file's size).
- The HLS endpoint (`/iptv/hls/…`) does not yet have this release's PTS and
  ffmpeg-cleanup fixes. Jellyfin and IPTV players use the MPEG-TS stream, which
  does.
- Remaining moderate advisories: `fast-xml-parser` (needs a major upgrade) and
  `qs` as pinned by Express 4.
