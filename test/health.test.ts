import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { buildHealth, buildServerInfo } from "../src/server/health.ts";
import { migrate, pendingMigrations } from "../src/server/migrations.ts";

const version = { version: "abc1234", builtAt: "2026-12-14T00:00:00Z" };
const okDb = () => {};
const current = () => ({ current: 1, latest: 1 });

test("ok when the db answers and no migrations are pending", () => {
  const h = buildHealth({ ...version, dbCheck: okDb, migrations: current });
  assert.deepEqual(h, {
    status: "ok",
    ...version,
    db: "ok",
    migrations: { current: 1, latest: 1, pending: 0 },
  });
});

test("db failure is degraded", () => {
  const h = buildHealth({
    ...version,
    dbCheck: () => {
      throw new Error("SQLITE_IOERR");
    },
    migrations: current,
  });
  assert.equal(h.status, "degraded");
  assert.equal(h.db, "error");
  assert.equal(
    JSON.stringify(h).includes("SQLITE_IOERR"),
    false,
    "no error text leaks into /health",
  );
});

test("pending migrations are degraded", () => {
  const h = buildHealth({
    ...version,
    dbCheck: okDb,
    migrations: () => ({ current: 1, latest: 3 }),
  });
  assert.equal(h.status, "degraded");
  assert.equal(h.db, "ok");
  assert.deepEqual(h.migrations, { current: 1, latest: 3, pending: 2 });
});

test("an unreadable schema version is degraded", () => {
  const h = buildHealth({
    ...version,
    dbCheck: okDb,
    migrations: () => {
      throw new Error("database is locked");
    },
  });
  assert.equal(h.status, "degraded");
  assert.equal(h.migrations, null);
});

test("version and builtAt pass through", () => {
  const h = buildHealth({
    version: "unknown",
    builtAt: "unknown",
    dbCheck: okDb,
    migrations: current,
  });
  assert.equal(h.version, "unknown");
  assert.equal(h.builtAt, "unknown");
});

test("a migrated temp database reports db ok and nothing pending", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "jfintv-health-"));
  const dbPath = path.join(dir, "test.db");
  const db = new Database(dbPath);
  try {
    migrate(db, { dbPath, log: () => {} });
    const h = buildHealth({
      ...version,
      dbCheck: () => {
        db.prepare("SELECT 1").get();
      },
      migrations: () => pendingMigrations(db),
    });
    assert.equal(h.status, "ok");
    assert.equal(h.db, "ok");
    assert.equal(h.migrations?.pending, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("server-info shape", () => {
  assert.deepEqual(buildServerInfo(version), {
    ...version,
    apiVersion: 1,
    features: { audioNormalize: true, audioGain: true, hls: true },
  });
});
