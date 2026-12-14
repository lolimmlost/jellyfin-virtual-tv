import type { Database } from "better-sqlite3";

/**
 * Versioned schema migrations, tracked in SQLite's `PRAGMA user_version`.
 *
 * Each migration has a version (1, 2, 3, ... in order), a name and an `up`
 * function. `migrate()` runs every version above the database's
 * `user_version`, in order, inside one transaction; each version bumps
 * `user_version` in that same transaction, so a failure rolls back every
 * pending version and leaves `user_version` where it was.
 *
 * This module has no side effects on import: it never opens a database.
 * `db.ts` opens the real one and calls `migrate()`; tests pass temp databases.
 *
 * Adding a migration: append `{ version: <last + 1>, name, up }` to
 * MIGRATIONS. Never edit or reorder a migration that has shipped. Prefer
 * additive changes (new columns with defaults), so an older build still runs
 * against a newer database; see README → "Rolling back a database migration".
 */

export interface Migration {
  version: number;
  name: string;
  up(db: Database): void;
  /**
   * Whether running this version against `db` changes its schema, and so
   * needs a snapshot first (when the database holds channels). Defaults to
   * true. Checked before the transaction starts.
   */
  changesSchema?(db: Database): boolean;
}

export interface MigrateOptions {
  /** Path of the database file, used to name the snapshot. ":memory:" skips it. */
  dbPath: string;
  log?: (message: string) => void;
  /** Override the migration list (tests). Defaults to MIGRATIONS. */
  migrations?: readonly Migration[];
}

export interface MigrateResult {
  /** user_version before migrating. */
  from: number;
  /** user_version after migrating. */
  to: number;
  /** Versions that ran, in order. */
  applied: number[];
  /** Snapshot file written before migrating, if any. */
  snapshot: string | null;
}

/**
 * Columns added to `channels` after it was first created, in the order they
 * were added. A database from before versioned migrations (user_version 0)
 * may lack any of them; the baseline adds whichever are missing.
 */
const ADDITIVE_CHANNEL_COLUMNS: readonly { column: string; sql: string }[] = [
  {
    column: "stream_mode",
    sql: `ALTER TABLE channels ADD COLUMN stream_mode TEXT NOT NULL DEFAULT 'transcode'`,
  },
  {
    column: "audio_language",
    sql: `ALTER TABLE channels ADD COLUMN audio_language TEXT NOT NULL DEFAULT 'eng'`,
  },
  {
    column: "audio_gain_db",
    sql: `ALTER TABLE channels ADD COLUMN audio_gain_db REAL NOT NULL DEFAULT 0`,
  },
  {
    column: "audio_normalize",
    sql: `ALTER TABLE channels ADD COLUMN audio_normalize INTEGER NOT NULL DEFAULT 0`,
  },
];

/** Columns of the original `channels` table, which every database has. */
const ORIGINAL_CHANNEL_COLUMNS = [
  "id",
  "name",
  "number",
  "filters",
  "shuffle_mode",
  "logo_url",
  "created_at",
  "updated_at",
] as const;

function hasTable(db: Database, table: string): boolean {
  return (
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table) !== undefined
  );
}

function columnsOf(db: Database, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
      (c) => c.name,
    ),
  );
}

function missingAdditiveColumns(db: Database) {
  const existing = columnsOf(db, "channels");
  return ADDITIVE_CHANNEL_COLUMNS.filter((c) => !existing.has(c.column));
}

/**
 * Version 1, the baseline: the `channels` table as of 1.1.0.
 *
 * A fresh database gets the table with every column, in the same order an
 * upgraded database has them (original columns first, then the additive ones
 * in the order they were added). A database from before versioned migrations
 * keeps its data; only missing additive columns are added.
 */
const baseline: Migration = {
  version: 1,
  name: "baseline: channels table as of 1.1.0",
  changesSchema: (db) =>
    hasTable(db, "channels") && missingAdditiveColumns(db).length > 0,
  up(db) {
    if (!hasTable(db, "channels")) {
      db.exec(`
        CREATE TABLE channels (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          number INTEGER NOT NULL UNIQUE,
          filters TEXT NOT NULL DEFAULT '{}',
          shuffle_mode TEXT NOT NULL DEFAULT 'random',
          logo_url TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          stream_mode TEXT NOT NULL DEFAULT 'transcode',
          audio_language TEXT NOT NULL DEFAULT 'eng',
          audio_gain_db REAL NOT NULL DEFAULT 0,
          audio_normalize INTEGER NOT NULL DEFAULT 0
        )
      `);
      return;
    }
    const existing = columnsOf(db, "channels");
    const lacking = ORIGINAL_CHANNEL_COLUMNS.filter((c) => !existing.has(c));
    if (lacking.length > 0) {
      throw new Error(
        `channels table is missing ${lacking.join(", ")}; it was not created by this app`,
      );
    }
    for (const c of missingAdditiveColumns(db)) db.exec(c.sql);
  },
};

export const MIGRATIONS: readonly Migration[] = [baseline];

function checkList(migrations: readonly Migration[]): number {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) {
      throw new Error(
        `migration "${m.name}" has version ${m.version}, expected ${i + 1}`,
      );
    }
  });
  return migrations.length;
}

function userVersion(db: Database): number {
  return db.pragma("user_version", { simple: true }) as number;
}

/** The database's schema version and the newest one this build knows. */
export function pendingMigrations(
  db: Database,
  migrations: readonly Migration[] = MIGRATIONS,
): { current: number; latest: number } {
  return { current: userVersion(db), latest: checkList(migrations) };
}

/**
 * Bring `db` up to the newest schema version. Throws, leaving the database
 * unchanged, if any version fails or if the database is newer than this build.
 */
export function migrate(db: Database, options: MigrateOptions): MigrateResult {
  const migrations = options.migrations ?? MIGRATIONS;
  const log = options.log ?? (() => {});
  const latest = checkList(migrations);
  const from = userVersion(db);

  if (from > latest) {
    throw new Error(
      `database is newer than this build (schema version ${from}, this build knows up to ${latest}); ` +
        "run a newer build, or restore a pre-migration snapshot",
    );
  }

  const pending = migrations.slice(from);
  if (pending.length === 0)
    return { from, to: from, applied: [], snapshot: null };

  // Snapshot before changing the schema of a database that holds channels, so
  // a bad migration can be undone by restoring the file. VACUUM INTO makes a
  // consistent copy even in WAL mode, and can't run inside a transaction.
  let snapshot: string | null = null;
  const changing = pending.filter((m) =>
    m.changesSchema ? m.changesSchema(db) : true,
  );
  if (
    changing.length > 0 &&
    options.dbPath !== ":memory:" &&
    hasTable(db, "channels")
  ) {
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM channels").get() as {
      n: number;
    };
    if (n > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      snapshot = `${options.dbPath}.pre-migration-${stamp}.bak`;
      db.prepare("VACUUM INTO ?").run(snapshot);
      log(
        `[db] backed up to ${snapshot} before: ${changing.map((m) => `v${m.version} ${m.name}`).join(", ")}`,
      );
    }
  }

  db.transaction(() => {
    for (const m of pending) {
      m.up(db);
      db.pragma(`user_version = ${m.version}`);
    }
  })();

  const to = userVersion(db);
  log(`[db] schema version ${from} → ${to}`);
  return { from, to, applied: pending.map((m) => m.version), snapshot };
}
