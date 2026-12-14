import { test, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { snapshot, snapshotName } from "../src/server/backup.ts";
import { DEFAULTS, EnvError, loadEnv } from "../src/server/env.ts";

// Temp directories and databases only.
const dirs: string[] = [];
const dbs: Database.Database[] = [];
after(() => {
  for (const db of dbs) db.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), "jfintv-backup-"));
  dirs.push(d);
  return d;
}

function tempDb(rows = 3): { db: Database.Database; dataDir: string } {
  const dataDir = tempDir();
  const db = new Database(path.join(dataDir, "virtual-tv.db"));
  dbs.push(db);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, number INTEGER NOT NULL UNIQUE)");
  const insert = db.prepare("INSERT INTO channels (id, name, number) VALUES (?, ?, ?)");
  for (let i = 1; i <= rows; i++) insert.run(`ch-${i}`, `Channel ${i}`, i);
  return { db, dataDir };
}

const DAY = new Date("2026-12-14T08:30:00Z");

test("writes today's snapshot, named by the UTC date", () => {
  const { db } = tempDb();
  const dir = path.join(tempDir(), "backups"); // doesn't exist yet
  const result = snapshot(db, { dir, keep: 14, now: DAY });
  assert.equal(result.status, "written");
  assert.ok(existsSync(path.join(dir, "virtual-tv-2026-12-14.db")));
  // Late evening in Los Angeles is already the next UTC day.
  assert.equal(snapshotName(new Date("2026-12-14T23:30:00-08:00")), "virtual-tv-2026-12-15.db");
  // No temp file left behind.
  assert.deepEqual(readdirSync(dir), ["virtual-tv-2026-12-14.db"]);
});

test("same day: skips and leaves the existing snapshot alone", () => {
  const { db } = tempDb();
  const dir = tempDir();
  snapshot(db, { dir, keep: 14, now: DAY });
  const file = path.join(dir, "virtual-tv-2026-12-14.db");
  const before = statSync(file).mtimeMs;
  db.prepare("INSERT INTO channels (id, name, number) VALUES ('late', 'Late', 99)").run();
  const result = snapshot(db, { dir, keep: 14, now: new Date("2026-12-14T23:59:00Z") });
  assert.equal(result.status, "skipped");
  assert.equal(statSync(file).mtimeMs, before);
  assert.deepEqual(readdirSync(dir), ["virtual-tv-2026-12-14.db"]);
});

test("prune keeps the N newest, deleting the oldest first", () => {
  const { db } = tempDb();
  const dir = tempDir();
  for (const day of ["2026-12-01", "2026-12-09", "2026-12-10", "2026-12-12", "2026-12-13"]) {
    writeFileSync(path.join(dir, `virtual-tv-${day}.db`), "old");
  }
  const result = snapshot(db, { dir, keep: 3, now: DAY });
  assert.equal(result.status, "written");
  assert.deepEqual([...result.pruned].sort(), [
    "virtual-tv-2026-12-01.db",
    "virtual-tv-2026-12-09.db",
    "virtual-tv-2026-12-10.db",
  ]);
  assert.deepEqual(readdirSync(dir).sort(), [
    "virtual-tv-2026-12-12.db",
    "virtual-tv-2026-12-13.db",
    "virtual-tv-2026-12-14.db",
  ]);
});

test("the snapshot passes integrity_check and has the same rows", () => {
  const { db } = tempDb(40);
  const dir = tempDir();
  const result = snapshot(db, { dir, keep: 14, now: DAY });
  assert.equal(result.status, "written");
  const copy = new Database(result.file, { readonly: true });
  dbs.push(copy);
  assert.equal(copy.pragma("integrity_check", { simple: true }), "ok");
  const all = "SELECT id, name, number FROM channels ORDER BY number";
  assert.deepEqual(copy.prepare(all).all(), db.prepare(all).all());
  assert.equal((copy.prepare("SELECT COUNT(*) AS n FROM channels").get() as { n: number }).n, 40);
});

test("never touches pre-migration snapshots or the live database", () => {
  const { db, dataDir } = tempDb();
  // BACKUP_DIR set to the data directory itself: the worst case for pruning.
  const bak = path.join(dataDir, "virtual-tv.db.pre-migration-2026-12-01T00-00-00-000Z.bak");
  writeFileSync(bak, "pre-migration");
  writeFileSync(path.join(dataDir, "virtual-tv-2026-12-13.db"), "old");
  const result = snapshot(db, { dir: dataDir, keep: 1, now: DAY });
  assert.deepEqual(result.status === "disabled" ? [] : result.pruned, ["virtual-tv-2026-12-13.db"]);
  assert.ok(existsSync(bak));
  assert.ok(existsSync(path.join(dataDir, "virtual-tv.db")));
  assert.ok(existsSync(path.join(dataDir, "virtual-tv-2026-12-14.db")));
});

test("keep = 0 does nothing", () => {
  const { db } = tempDb();
  const dir = path.join(tempDir(), "backups");
  const result = snapshot(db, { dir, keep: 0, now: DAY });
  assert.equal(result.status, "disabled");
  assert.equal(existsSync(dir), false);

  // Existing snapshots stay too: turning backups off isn't a delete.
  const existing = tempDir();
  writeFileSync(path.join(existing, "virtual-tv-2026-12-13.db"), "old");
  snapshot(db, { dir: existing, keep: 0, now: DAY });
  assert.deepEqual(readdirSync(existing), ["virtual-tv-2026-12-13.db"]);
});

const jellyfin = { JELLYFIN_URL: "http://jellyfin:8096", JELLYFIN_API_KEY: "key" };

test("env: backups default to backups/ next to the database, keep 14", () => {
  const { env } = loadEnv({ ...jellyfin, DB_PATH: "/app/data/virtual-tv.db" });
  assert.equal(env.BACKUP_DIR, "/app/data/backups");
  assert.equal(env.BACKUP_KEEP, 14);
  assert.equal(DEFAULTS.BACKUP_KEEP, 14);
  assert.equal(loadEnv(jellyfin).env.BACKUP_DIR, path.join(path.dirname(DEFAULTS.DB_PATH), "backups"));
  const set = loadEnv({ ...jellyfin, BACKUP_DIR: "/backups", BACKUP_KEEP: "7" }).env;
  assert.equal(set.BACKUP_DIR, "/backups");
  assert.equal(set.BACKUP_KEEP, 7);
  assert.equal(loadEnv({ ...jellyfin, BACKUP_KEEP: "0" }).env.BACKUP_KEEP, 0);
  assert.equal(loadEnv({ ...jellyfin, BACKUP_KEEP: "", BACKUP_DIR: "" }).env.BACKUP_KEEP, 14);
});

test("env: rejects a BACKUP_KEEP that isn't a whole number", () => {
  for (const bad of ["-1", "1.5", "fourteen", "14d"]) {
    assert.throws(
      () => loadEnv({ ...jellyfin, BACKUP_KEEP: bad }),
      (err: unknown) => err instanceof EnvError && err.issues.some((i) => i.startsWith("BACKUP_KEEP:")),
    );
  }
});
