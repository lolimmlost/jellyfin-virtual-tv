// The version this build reports, and the Sentry release name. One function so
// that /health, /api/server-info, the server's and browser's Sentry events, and
// the source-map upload at build time (vite.config.ts) can't disagree. Pure:
// no file or env access here.

const COMMIT_SHA = /^[0-9a-f]{7,40}$/i;

/**
 * `sourceCommit` is SOURCE_COMMIT (Coolify's commit, at runtime or as a build
 * argument); `builtVersion` is the GIT_SHA build argument, the value the
 * Dockerfile writes to version.json. A commit sha is cut to 7 characters, so
 * a full and a short sha of the same commit give the same name. Anything
 * else (a tag, "dev") is kept as given. Empty or "unknown" means no version.
 */
export function releaseName(sourceCommit?: string, builtVersion?: string): string | undefined {
  const commit = sourceCommit?.trim();
  if (commit) return commit.slice(0, 7);
  const built = builtVersion?.trim();
  if (!built || built === "unknown") return undefined;
  return COMMIT_SHA.test(built) ? built.slice(0, 7) : built;
}
