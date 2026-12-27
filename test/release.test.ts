import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ConfigEnv, PluginOption, UserConfig } from "vite";
import { releaseName } from "../src/shared/release.ts";

// SENTRY_DSN must be unset before instrument.ts runs its init on import.
delete process.env.SENTRY_DSN;
const instrument = await import("../src/server/instrument.ts");

const FULL_SHA = "deadbeefcafe0123456789abcdef0123456789ab";

test("releaseName: SOURCE_COMMIT first, cut to a short sha", () => {
  assert.equal(releaseName(FULL_SHA), "deadbee");
  assert.equal(releaseName(FULL_SHA, "1234567"), "deadbee");
  assert.equal(releaseName(" deadbeefcafe ", undefined), "deadbee");
});

test("releaseName: then GIT_SHA, full or short sha of the same commit give the same name", () => {
  assert.equal(releaseName(undefined, FULL_SHA), "deadbee");
  assert.equal(releaseName(undefined, "deadbee"), "deadbee");
  assert.equal(releaseName("", "deadbee"), "deadbee");
  // Not a sha: kept as given.
  assert.equal(releaseName(undefined, "v1.2.3-rc1"), "v1.2.3-rc1");
});

test("releaseName: no version when neither is set", () => {
  assert.equal(releaseName(), undefined);
  assert.equal(releaseName("", ""), undefined);
  assert.equal(releaseName(undefined, "unknown"), undefined);
  assert.equal(releaseName("  ", " unknown "), undefined);
});

test("the server's Sentry release uses the same rule as the build", () => {
  for (const commit of [FULL_SHA, "deadbee", "0123456789"]) {
    assert.equal(instrument.releaseVersion({ SOURCE_COMMIT: commit }), releaseName(commit));
  }
});

// The image's runtime stage must never see the upload token (#69).
test("Dockerfile: SENTRY_AUTH_TOKEN is a BuildKit secret in the builder stage only", () => {
  const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  const code = dockerfile
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  const stages = code.split(/^FROM\s/m).slice(1);
  assert.equal(stages.length, 2, "builder and runtime stages");
  const [builder, runtime] = stages;

  assert.match(builder, /^\S+\s+AS builder/);
  assert.match(builder, /RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN\b[^\n]*\\\n\s*npm run build/);
  assert.ok(!/^\s*(ARG|ENV)\s+SENTRY_AUTH_TOKEN/m.test(builder), "no ARG or ENV for the token");
  assert.ok(!runtime.includes("SENTRY_AUTH_TOKEN"), "runtime stage never mentions the token");
  assert.ok(!/^\s*(ARG|ENV)\s+SENTRY_/m.test(runtime), "no Sentry build settings in the runtime stage");
  assert.match(builder, /find dist\/client -name '\*\.map' -type f -delete/, "maps are deleted from the build output");
});

function pluginNames(plugins: PluginOption[] | undefined): string[] {
  const out: string[] = [];
  const walk = (p: unknown) => {
    if (Array.isArray(p)) {
      for (const item of p) walk(item);
    } else if (p && typeof p === "object" && "name" in p) out.push(String((p as { name: unknown }).name));
  };
  walk(plugins);
  return out;
}

async function viteConfig(env: ConfigEnv): Promise<UserConfig> {
  const { default: config } = await import("../vite.config.ts");
  return typeof config === "function" ? await config(env) : config;
}

test("vite config: no Sentry plugin without SENTRY_AUTH_TOKEN, so the build uploads nothing", async () => {
  const saved = process.env.SENTRY_AUTH_TOKEN;
  delete process.env.SENTRY_AUTH_TOKEN;
  try {
    const config = await viteConfig({ command: "build", mode: "production" });
    const names = pluginNames(config.plugins);
    assert.ok(names.length > 0);
    assert.ok(!names.some((n) => n.startsWith("sentry")), names.join(", "));
    assert.equal(config.build?.sourcemap, "hidden");
  } finally {
    if (saved !== undefined) process.env.SENTRY_AUTH_TOKEN = saved;
  }
});

test("vite config: the Sentry plugin is added for a build with a token, never for the dev server", async () => {
  const saved = process.env.SENTRY_AUTH_TOKEN;
  process.env.SENTRY_AUTH_TOKEN = "not-a-real-token";
  try {
    const build = pluginNames((await viteConfig({ command: "build", mode: "production" })).plugins);
    assert.ok(build.some((n) => n.startsWith("sentry")), build.join(", "));
    const serve = pluginNames((await viteConfig({ command: "serve", mode: "development" })).plugins);
    assert.ok(!serve.some((n) => n.startsWith("sentry")), serve.join(", "));
  } finally {
    if (saved === undefined) delete process.env.SENTRY_AUTH_TOKEN;
    else process.env.SENTRY_AUTH_TOKEN = saved;
  }
});
