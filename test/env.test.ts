import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, EnvError, getEnv, loadEnv, parseLogLevel, readLogLevel } from "../src/server/env.ts";

const jellyfin = { JELLYFIN_URL: "http://jellyfin:8096", JELLYFIN_API_KEY: "key" };

function loadError(source: Record<string, string | undefined>): EnvError {
  try {
    loadEnv(source);
  } catch (err) {
    assert.ok(err instanceof EnvError, "expected an EnvError");
    return err;
  }
  assert.fail("expected loadEnv to throw");
}

test("defaults when only Jellyfin is set", () => {
  const { env, warnings } = loadEnv(jellyfin);
  assert.deepEqual(warnings, []);
  assert.equal(env.PORT, 3000);
  assert.equal(env.SCHEDULE_TZ, "America/Los_Angeles");
  assert.equal(env.CHANNEL_ITEM_LIMIT, 5000);
  assert.equal(env.DB_PATH, DEFAULTS.DB_PATH);
  assert.ok(env.DB_PATH.endsWith("data/virtual-tv.db"));
  assert.equal(env.BASE_URL, undefined);
  assert.equal(env.CORS_ORIGIN, undefined);
  assert.equal(env.SOURCE_COMMIT, undefined);
  assert.equal(env.JELLYFIN_URL, "http://jellyfin:8096");
  assert.equal(env.JELLYFIN_API_KEY, "key");
});

test("empty strings count as unset", () => {
  const { env } = loadEnv({ ...jellyfin, PORT: "", SCHEDULE_TZ: "", CHANNEL_ITEM_LIMIT: "", DB_PATH: "", CORS_ORIGIN: "" });
  assert.equal(env.PORT, 3000);
  assert.equal(env.SCHEDULE_TZ, "America/Los_Angeles");
  assert.equal(env.CHANNEL_ITEM_LIMIT, 5000);
  assert.equal(env.DB_PATH, DEFAULTS.DB_PATH);
  assert.equal(env.CORS_ORIGIN, undefined);
});

test("set values are parsed", () => {
  const { env } = loadEnv({
    ...jellyfin,
    BASE_URL: "http://tv.lan:3336",
    PORT: "3336",
    DB_PATH: "/app/data/x.db",
    SCHEDULE_TZ: "Europe/Berlin",
    CHANNEL_ITEM_LIMIT: "20000",
    SOURCE_COMMIT: "abcdef1234",
  });
  assert.equal(env.BASE_URL, "http://tv.lan:3336");
  assert.equal(env.PORT, 3336);
  assert.equal(env.DB_PATH, "/app/data/x.db");
  assert.equal(env.SCHEDULE_TZ, "Europe/Berlin");
  assert.equal(env.CHANNEL_ITEM_LIMIT, 20000);
  assert.equal(env.SOURCE_COMMIT, "abcdef1234");
});

test("CORS_ORIGIN is split on commas and trimmed", () => {
  assert.deepEqual(loadEnv({ ...jellyfin, CORS_ORIGIN: "https://a.example" }).env.CORS_ORIGIN, ["https://a.example"]);
  assert.deepEqual(
    loadEnv({ ...jellyfin, CORS_ORIGIN: "https://a.example, https://b.example ,http://c.lan:5173" }).env.CORS_ORIGIN,
    ["https://a.example", "https://b.example", "http://c.lan:5173"],
  );  assert.deepEqual(loadEnv({ ...jellyfin, CORS_ORIGIN: "https://a.example,, ," }).env.CORS_ORIGIN, ["https://a.example"]);
});

test("an invalid BASE_URL is dropped with a warning", () => {
  for (const bad of ["set in .env", "your-host:3336", "ftp://host"]) {
    const { env, warnings } = loadEnv({ ...jellyfin, BASE_URL: bad });
    assert.equal(env.BASE_URL, undefined, bad);
    assert.equal(warnings.length, 1, bad);
    assert.match(warnings[0], /BASE_URL is not a valid URL/);
    assert.ok(warnings[0].includes(`"${bad}"`));
  }
});

test("missing Jellyfin settings warn instead of throwing", () => {
  for (const source of [{}, { JELLYFIN_URL: "http://jellyfin:8096" }, { JELLYFIN_API_KEY: "key" }, { JELLYFIN_URL: "", JELLYFIN_API_KEY: "" }]) {
    const { warnings } = loadEnv(source);
    assert.deepEqual(warnings, ["WARNING: JELLYFIN_URL and/or JELLYFIN_API_KEY not set. Jellyfin features will be unavailable."]);
  }
});

test("bad PORT, SCHEDULE_TZ and CHANNEL_ITEM_LIMIT throw and name the variable", () => {
  const cases: [string, string][] = [
    ["PORT", "abc"],
    ["PORT", "3000abc"],
    ["PORT", "70000"],
    ["PORT", "0"],
    ["SCHEDULE_TZ", "Mars/Olympus_Mons"],
    ["CHANNEL_ITEM_LIMIT", "0"],
    ["CHANNEL_ITEM_LIMIT", "-5"],
    ["CHANNEL_ITEM_LIMIT", "2.5"],
    ["CHANNEL_ITEM_LIMIT", "lots"],
  ];
  for (const [name, value] of cases) {
    const err = loadError({ ...jellyfin, [name]: value });
    assert.equal(err.issues.length, 1, `${name}=${value}`);
    assert.ok(err.issues[0].startsWith(`${name}: `), err.issues[0]);
    assert.ok(err.message.includes(name));
    assert.ok(err.message.includes(`"${value}"`));
  }
});

test("every bad variable is listed at once", () => {
  const err = loadError({ ...jellyfin, PORT: "x", SCHEDULE_TZ: "Nowhere/Land", CHANNEL_ITEM_LIMIT: "0" });
  assert.deepEqual(
    err.issues.map((i) => i.split(":")[0]),
    ["PORT", "SCHEDULE_TZ", "CHANNEL_ITEM_LIMIT"],
  );
});

test("a malformed JELLYFIN_URL throws without echoing its value", () => {
  const err = loadError({ JELLYFIN_URL: "user:secret@jellyfin", JELLYFIN_API_KEY: "key" });
  assert.ok(err.issues[0].startsWith("JELLYFIN_URL: "));
  assert.ok(!err.message.includes("secret"));
});

test("getEnv() loads process.env once and caches it", () => {
  const before = process.env.PORT;
  try {
    const first = getEnv();
    process.env.PORT = "4321";
    const second = getEnv();
    assert.equal(second, first);
    assert.notEqual(second.PORT, 4321);
    assert.ok(Object.isFrozen(second));
  } finally {
    if (before === undefined) delete process.env.PORT;
    else process.env.PORT = before;
  }
});

test("LOG_LEVEL defaults to info and accepts any pino level, case-insensitive", () => {
  assert.equal(loadEnv(jellyfin).env.LOG_LEVEL, "info");
  assert.equal(loadEnv({ ...jellyfin, LOG_LEVEL: "" }).env.LOG_LEVEL, "info");
  const { env, warnings } = loadEnv({ ...jellyfin, LOG_LEVEL: " DEBUG " });
  assert.equal(env.LOG_LEVEL, "debug");
  assert.deepEqual(warnings, []);
  assert.deepEqual(parseLogLevel("silent"), { level: "silent" });
});

test("an unknown LOG_LEVEL falls back to info with a warning, not a failure", () => {
  const { env, warnings } = loadEnv({ ...jellyfin, LOG_LEVEL: "loud" });
  assert.equal(env.LOG_LEVEL, "info");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /LOG_LEVEL is not a valid level \(got: "loud"\)/);
  assert.deepEqual(parseLogLevel("loud"), { level: "info", invalid: "loud" });
});

test("readLogLevel reads only LOG_LEVEL, so the logger works when other settings are invalid", () => {
  assert.equal(readLogLevel({ LOG_LEVEL: "warn", PORT: "not-a-port" }), "warn");
  assert.equal(readLogLevel({ LOG_LEVEL: "loud" }), "info");
  assert.equal(readLogLevel({}), "info");
});
