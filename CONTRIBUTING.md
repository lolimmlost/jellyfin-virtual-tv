# Contributing

Contributions are welcome: bug reports, fixes and features alike. Issues labelled
[`good first issue`](https://github.com/lolimmlost/jellyfin-virtual-tv/labels/good%20first%20issue)
and [`help wanted`](https://github.com/lolimmlost/jellyfin-virtual-tv/labels/help%20wanted)
are a good place to start.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Security problems go through [SECURITY.md](SECURITY.md), never a public issue.

## Setup

You need Node 22 and npm. ffmpeg is needed for the end-to-end stream check.

```bash
npm ci
cp .env.example .env   # then set your Jellyfin URL and API key
npm run dev
```

This starts the Express API on port 3000 and the Vite dev server on port 5173 with
hot reload. Open `http://localhost:5173`.

## Checks

```bash
npm run typecheck   # tsc --noEmit
npm test            # unit tests (node:test) in test/
npm run build       # production build
dev/e2e-stream.sh   # end-to-end stream check against a mock Jellyfin (needs ffmpeg)
```

CI runs typecheck, tests and the production build on every pull request, and they
must pass before a merge.

## Pull requests

- **One change per pull request.** Keep it focused; split unrelated fixes.
- **Tests:** add or update a test when you touch a pure module
  (`src/shared/schedule-core.ts`, `src/server/ffmpeg-filters.ts`,
  `src/server/channel-validation.ts`).
- **Changelog:** add a line under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md).
- **Playback:** for anything touching the stream pipeline, say how you tested
  playback: `dev/e2e-stream.sh`, a real player, or both.
- **UI:** include a screenshot.

The [pull request template](.github/PULL_REQUEST_TEMPLATE.md) walks through these.

## Things to leave alone

- The schedule anchor and shuffle in `src/shared/schedule-core.ts`. Changing
  either desyncs every guide Jellyfin has already imported.
- The M3U and XMLTV output format, which Jellyfin parses.
- `-c copy` across batch boundaries; see README → *Why re-encode at every batch
  boundary?*

[CLAUDE.md](CLAUDE.md) lists the critical files and the reasons in more detail.
