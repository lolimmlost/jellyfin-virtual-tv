import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  MIGRATIONS,
  migrate,
  pendingMigrations,
  type Migration,
} from "../src/server/migrations.ts";

// Every database here lives in a fresh temp directory and is deleted afterwards.
const dirs: string[] = [];
const opened: Database.Database[] = [];

function tempDb() {
  const dir = mkdtempSync(path.join(tmpdir(), "jfintv-migrations-"));
  dirs.push(dir);
  const dbPath = path.join(dir, "virtual-tv.db");
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  opened.push(db);
  return {
    db,
    dbPath,
    dir,
    snapshots: () =>
      readdirSync(dir).filter((f) => f.includes(".pre-migration-")),
  };
}

afterEach(() => {
  for (const db of opened.splice(0)) if (db.open) db.close();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const quiet = { log: () => {} };

const ORIGINAL_TABLE = `
  CREATE TABLE channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    number INTEGER NOT NULL UNIQUE,
    filters TEXT NOT NULL DEFAULT '{}',
    shuffle_mode TEXT NOT NULL DEFAULT 'random',
    logo_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`;

/** A database as 1.0.0 left it: stream mode and audio language, no gain or normalization. */
function shape100(db: Database.Database) {
  db.exec(ORIGINAL_TABLE);
  db.exec(
    `ALTER TABLE channels ADD COLUMN stream_mode TEXT NOT NULL DEFAULT 'transcode'`,
  );
  db.exec(
    `ALTER TABLE channels ADD COLUMN audio_language TEXT NOT NULL DEFAULT 'eng'`,
  );
  db.prepare(
    "INSERT INTO channels (id, name, number, filters, shuffle_mode, stream_mode, audio_language) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    "ch1",
    "Comedy",
    5,
    '{"genres":["Comedy"]}',
    "sequential",
    "copy",
    "jpn",
  );
}

/** A database as 1.1.0 left it: every column, user_version still 0. */
function shape110(db: Database.Database) {
  shape100(db);
  db.exec(
    `ALTER TABLE channels ADD COLUMN audio_gain_db REAL NOT NULL DEFAULT 0`,
  );
  db.exec(
    `ALTER TABLE channels ADD COLUMN audio_normalize INTEGER NOT NULL DEFAULT 0`,
  );
}

const columns = (db: Database.Database) =>
  (db.prepare("PRAGMA table_info(channels)").all() as { name: string }[]).map(
    (c) => c.name,
  );
const version = (db: Database.Database) =>
  db.pragma("user_version", { simple: true });

const EXPECTED_COLUMNS = [
  "id",
  "name",
  "number",
  "filters",
  "shuffle_mode",
  "logo_url",
  "created_at",
  "updated_at",
  "stream_mode",
  "audio_language",
  "audio_gain_db",
  "audio_normalize",
];

test("fresh database gets every channels column, in upgrade order, at version 1", () => {
  const { db, dbPath, snapshots } = tempDb();
  const result = migrate(db, { dbPath, ...quiet });
  assert.deepEqual(result, { from: 0, to: 1, applied: [1], snapshot: null });
  assert.equal(version(db), 1);
  assert.deepEqual(columns(db), EXPECTED_COLUMNS);
  assert.deepEqual(snapshots(), []);
});

test("fresh and upgraded databases end with identical channels columns", () => {
  const fresh = tempDb();
  migrate(fresh.db, { dbPath: fresh.dbPath, ...quiet });
  const upgraded = tempDb();
  shape100(upgraded.db);
  migrate(upgraded.db, { dbPath: upgraded.dbPath, ...quiet });
  const info = (db: Database.Database) =>
    db.prepare("PRAGMA table_info(channels)").all();
  assert.deepEqual(info(fresh.db), info(upgraded.db));
});

test("1.0.0-shaped database: columns added, row intact, one snapshot", () => {
  const { db, dbPath, snapshots } = tempDb();
  shape100(db);
  const before = db.prepare("SELECT * FROM channels").get() as Record<
    string,
    unknown
  >;
  const result = migrate(db, { dbPath, ...quiet });
  assert.equal(version(db), 1);
  assert.deepEqual(columns(db), EXPECTED_COLUMNS);
  const after = db.prepare("SELECT * FROM channels").get() as Record<
    string,
    unknown
  >;
  assert.deepEqual(after, { ...before, audio_gain_db: 0, audio_normalize: 0 });
  assert.equal(snapshots().length, 1);
  const snapshotPath = result.snapshot;
  assert.ok(typeof snapshotPath === "string", "snapshot path returned");
  assert.ok(
    snapshotPath.startsWith(`${dbPath}.pre-migration-`) &&
      snapshotPath.endsWith(".bak"),
  );
  // The snapshot is the database as it was before migrating.
  const snap = new Database(snapshotPath, { readonly: true });
  opened.push(snap);
  assert.equal(snap.pragma("user_version", { simple: true }), 0);
  assert.ok(
    !(
      snap.prepare("PRAGMA table_info(channels)").all() as { name: string }[]
    ).some((c) => c.name === "audio_gain_db"),
  );
});

test("1.1.0-shaped database is stamped at version 1 with no snapshot", () => {
  const { db, dbPath, snapshots } = tempDb();
  shape110(db);
  const before = db.prepare("SELECT * FROM channels").all();
  const result = migrate(db, { dbPath, ...quiet });
  assert.deepEqual(result, { from: 0, to: 1, applied: [1], snapshot: null });
  assert.equal(version(db), 1);
  assert.deepEqual(columns(db), EXPECTED_COLUMNS);
  assert.deepEqual(db.prepare("SELECT * FROM channels").all(), before);
  assert.deepEqual(snapshots(), []);
});

test("second run is a no-op", () => {
  const { db, dbPath, snapshots } = tempDb();
  shape100(db);
  migrate(db, { dbPath, ...quiet });
  const rows = db.prepare("SELECT * FROM channels").all();
  const result = migrate(db, { dbPath, ...quiet });
  assert.deepEqual(result, { from: 1, to: 1, applied: [], snapshot: null });
  assert.deepEqual(db.prepare("SELECT * FROM channels").all(), rows);
  assert.equal(snapshots().length, 1);
});

test("a failing version rolls back every pending version and leaves user_version unchanged", () => {
  const { db, dbPath } = tempDb();
  shape100(db);
  const rows = db.prepare("SELECT * FROM channels").all();
  const failing: Migration[] = [
    ...MIGRATIONS,
    {
      version: 2,
      name: "add index",
      up: (d) => d.exec("CREATE INDEX channels_name ON channels (name)"),
    },
    {
      version: 3,
      name: "broken",
      up: () => {
        throw new Error("boom");
      },
    },
  ];
  assert.throws(
    () => migrate(db, { dbPath, migrations: failing, ...quiet }),
    /boom/,
  );
  assert.equal(version(db), 0);
  assert.ok(!columns(db).includes("audio_gain_db"));
  assert.equal(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE name = 'channels_name'")
      .get(),
    undefined,
  );
  assert.deepEqual(db.prepare("SELECT * FROM channels").all(), rows);
});

test("a later version runs after the baseline and takes a snapshot", () => {
  const { db, dbPath, snapshots } = tempDb();
  shape110(db);
  migrate(db, { dbPath, ...quiet });
  const withIndex: Migration[] = [
    ...MIGRATIONS,
    {
      version: 2,
      name: "add index",
      up: (d) => d.exec("CREATE INDEX channels_name ON channels (name)"),
    },
  ];
  assert.deepEqual(pendingMigrations(db, withIndex), { current: 1, latest: 2 });
  const result = migrate(db, { dbPath, migrations: withIndex, ...quiet });
  assert.deepEqual(result.applied, [2]);
  assert.equal(version(db), 2);
  assert.equal(snapshots().length, 1);
});

test("a database newer than this build throws and is left alone", () => {
  const { db, dbPath } = tempDb();
  shape110(db);
  db.pragma("user_version = 99");
  assert.throws(
    () => migrate(db, { dbPath, ...quiet }),
    /database is newer than this build/,
  );
  assert.equal(version(db), 99);
});

test("pendingMigrations reports current and latest", () => {
  const { db, dbPath } = tempDb();
  assert.deepEqual(pendingMigrations(db), {
    current: 0,
    latest: MIGRATIONS.length,
  });
  migrate(db, { dbPath, ...quiet });
  assert.deepEqual(pendingMigrations(db), { current: 1, latest: 1 });
});

test("migration versions must be 1, 2, 3, ... in order", () => {
  const { db, dbPath } = tempDb();
  const gap: Migration[] = [
    ...MIGRATIONS,
    { version: 3, name: "skips 2", up: () => {} },
  ];
  assert.throws(
    () => migrate(db, { dbPath, migrations: gap, ...quiet }),
    /expected 2/,
  );
  assert.equal(version(db), 0);
});
