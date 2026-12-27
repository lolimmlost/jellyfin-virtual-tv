import { defineConfig, type PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { releaseName } from "./src/shared/release";

// Browser source maps for Sentry (#69). Only a production build that has
// SENTRY_AUTH_TOKEN uploads them; the Dockerfile passes the token as a BuildKit
// secret. Without it (CI, `npm run build`, forks) the plugin isn't added at all
// and the build is the same as before.
function sentrySourceMaps(): PluginOption {
  const authToken = process.env.SENTRY_AUTH_TOKEN?.trim();
  if (!authToken) return null;
  return sentryVitePlugin({
    org: process.env.SENTRY_ORG || "appahouse",
    project: process.env.SENTRY_PROJECT || "jellyfin-virtual-tv",
    authToken,
    telemetry: false,
    release: {
      // The name the app reports at runtime (releaseVersion() and
      // /api/server-info's version): the build's SOURCE_COMMIT or GIT_SHA,
      // as a short sha. Unset when the build has neither; the upload then
      // still works, because Sentry matches frames to maps by debug ID.
      name: releaseName(process.env.SOURCE_COMMIT, process.env.GIT_SHA),
      // The browser gets its release from /api/server-info, so nothing is
      // written into the chunks and their hashes stay stable.
      inject: false,
      // The image has no .git, and commit association needs Sentry's GitHub
      // integration; neither is set up.
      setCommits: false,
      deploy: false,
    },
    sourcemaps: {
      assets: ["./dist/client/**"],
      // Never ship the maps: they're left out of the output after the
      // upload, and also when the upload fails.
      delete: true,
    },
    // A Sentry outage or a bad token must not fail the deploy: warn and keep
    // the build. Browser errors then show minified frames until the next one.
    errorHandler: (err) => {
      console.warn(`[sentry] source map upload failed, continuing the build: ${err.message}`);
    },
  });
}

export default defineConfig(({ command }) => ({
  plugins: [react(), command === "build" ? sentrySourceMaps() : null],
  server: {
    proxy: {
      "/api": "http://localhost:3000",
      "/iptv": "http://localhost:3000",
    },
  },
  build: {
    outDir: "dist/client",
    // Hidden maps (no sourceMappingURL comment) for the Sentry upload. Never
    // served: src/server/index.ts answers 404 for any .map, and the Docker
    // build deletes any that are left.
    sourcemap: "hidden",
  },
}));
