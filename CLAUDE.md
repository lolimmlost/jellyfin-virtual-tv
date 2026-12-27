# CLAUDE.md

Guidance for Claude Code and other agents working in this repository. For the
why and the architecture history, read [CONTEXT.md](CONTEXT.md); for setup and
the API, read [README.md](README.md).

## What this is

A sidecar that turns a Jellyfin library into virtual live-TV channels. It serves
an M3U playlist and an XMLTV guide that Jellyfin imports as a tuner, and streams
each channel as MPEG-TS (or HLS) built on the fly with ffmpeg.

## Stack

- **Server:** Express 5 on Node 22, TypeScript (strict), run with `tsx` in dev.
- **Database:** SQLite through `better-sqlite3` (one `channels` table).
- **Client:** React 19 + Vite 8.
- **Streaming:** ffmpeg (concat demuxer, libx264 + AAC LC re-encode).
- **Container:** Docker multi-stage build on `node:22-slim`.

## Commands

```bash
npm ci                 # install from the lockfile
npm run dev            # Express on :3000 and Vite on :5173 (proxies /api and /iptv)
npm run typecheck      # tsc --noEmit
npm test               # node:test unit tests in test/
npm run build          # tsc + vite build (CI runs this)
dev/e2e-stream.sh      # end-to-end stream check against dev/mock-jellyfin.mjs (needs ffmpeg)
```

Lint: Biome. Until the CI lint ratchet lands there is no `lint` script, so run
`npx @biomejs/biome lint <files you touched>` and don't add findings.

CI (`.github/workflows/ci.yml`) runs `npm ci`, `typecheck`, `test` and `build`
on every pull request.

## Layout

```
src/server/index.ts            Express entry point, /health endpoints
src/server/db.ts               SQLite open, boot migrations, pre-migration snapshot
src/server/routes/iptv.ts      M3U, XMLTV, MPEG-TS + HLS streaming, schedule preview
src/server/routes/channels.ts  Channel CRUD + filter preview
src/server/routes/jellyfin.ts  Jellyfin status, libraries, genres, tags, items
src/server/jellyfin-client.ts  Jellyfin API client
src/server/schedule.ts         48h schedule built on schedule-core
src/server/ffmpeg-filters.ts   Audio filter chain, redactSecrets
src/server/channel-validation.ts  Channel input validation (POST and PUT)
src/shared/schedule-core.ts    Deterministic anchor, slot lookup, shuffle
src/shared/types.ts            Shared types
src/client/                    React UI
test/                          Unit tests for the pure modules
dev/                           e2e stream script and mock Jellyfin
```

## Critical systems

Changes here break playback or desync every guide. Read the code and the
comments around it before editing, and say in the PR how you tested.

| File | What it owns | Why it's fragile |
|---|---|---|
| `src/server/routes/iptv.ts` | ffmpeg stream pipeline: `-output_ts_offset` PTS carry-over, pacing (pauses ffmpeg's stdout when the client backs up or it runs more than 90s ahead of the clock), drain-on-stop | Players drop audio or rewind if PTS steps backwards; a paused ffmpeg that's being stopped must drain to exit |
| `src/shared/schedule-core.ts` | `scheduleAnchorMs`, `locateSlot`, deterministic shuffle seeded by channel id and cycle | The schedule is a pure function of wall-clock time; Jellyfin has already imported guides built from it |
| `src/server/db.ts` | Migrations at boot, in one transaction, after a `VACUUM INTO` snapshot (`<db>.pre-migration-<timestamp>.bak`) when the table holds channels | Runs against the production database on every deploy |
| `src/server/ffmpeg-filters.ts` | `buildAudioFilter` (loudnorm, gain) and `redactSecrets` | Every ffmpeg stderr line that's logged goes through `redactSecrets` |

## Do not

- **Don't change the schedule anchor or the shuffle** in
  `src/shared/schedule-core.ts`. Either one silently desyncs every guide Jellyfin
  has already imported. If a task seems to need it, stop and say so.
- **Don't use `-c copy` across batch boundaries.** Sources differ in codec
  parameters and many decoders drop audio. See README → *Why re-encode at every
  batch boundary?*
- **Never log a Jellyfin URL** (they carry the API key) without passing it
  through `redactSecrets`.
- **Don't kill processes by name pattern** (`pkill -f`, `killall`). Kill only
  PIDs you started, as `dev/e2e-stream.sh` does with `killtree`; a pattern on
  `src/server/index.ts` also kills a running dev server.
- **Never open a production database** or a copy of one. Tests use temp
  databases (`mkdtempSync`); the e2e script uses its own `DB_PATH`.
- Don't change the M3U or XMLTV output format; Jellyfin parses it.
- Don't touch the deployment (Coolify), the production server or its data volume.

## Working conventions

- One change per pull request, opened against `main`.
- Add a line under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md).
- Add or update a test when you touch a pure module (`schedule-core.ts`,
  `ffmpeg-filters.ts`, `channel-validation.ts`).
- For stream pipeline changes, run `dev/e2e-stream.sh` and say how you tested
  playback.
- Schema changes only add columns with defaults, so an older build keeps
  running against a newer database.
- Contributor guide: [CONTRIBUTING.md](CONTRIBUTING.md). Security reports:
  [SECURITY.md](SECURITY.md), never a public issue.
