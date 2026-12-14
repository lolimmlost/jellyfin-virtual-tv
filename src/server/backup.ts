import type Database from "better-sqlite3";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";

const log = logger.child({ component: "backup" });

// Daily consistent snapshots of the SQLite database, kept on the data volume.
//
// - One file per UTC day: `virtual-tv-YYYY-MM-DD.db`. A restart on the same day
//   finds today's file and writes nothing.
// - VACUUM INTO gives a consistent copy in WAL mode, where copying the .db
//   file is not safe. It writes to a temp name first and renames, so a crash
//   mid-write never leaves a half-written "today" file that blocks the next run.
// - Pruning only ever matches `virtual-tv-YYYY-MM-DD.db`. The live database
//   (`virtual-tv.db`) and the pre-migration snapshots
//   (`*.pre-migration-*.bak`) never match, even if BACKUP_DIR is the data dir.
//
// Shipping snapshots off the box and the restore drill are tracked in #32.

const SNAPSHOT_FILE = /^virtual-tv-\d{4}-\d{2}-\d{2}\.db$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BackupConfig {
  /** Directory the snapshots are written to. */
  readonly dir: string;
  /** How many daily snapshots to keep. 0 turns backups off. */
  readonly keep: number;
}

export interface SnapshotOptions extends BackupConfig {
  /** Injected for tests; defaults to the current time. */
  readonly now?: Date;
}

export type SnapshotResult =
  | { readonly status: "disabled" }
  | { readonly status: "written" | "skipped"; readonly file: string; readonly pruned: readonly string[] };

/** File name for the snapshot of `now`'s UTC day. */
export function snapshotName(now: Date): string {
  return `virtual-tv-${now.toISOString().slice(0, 10)}.db`;
}

/**
 * Write today's snapshot of `db` into `dir` unless it already exists, then
 * delete the oldest daily snapshots beyond `keep`. `keep <= 0` does nothing.
 */
export function snapshot(db: Database.Database, { dir, keep, now = new Date() }: SnapshotOptions): SnapshotResult {
  if (keep <= 0) return { status: "disabled" };

  mkdirSync(dir, { recursive: true });
  const name = snapshotName(now);
  const file = path.join(dir, name);

  let status: "written" | "skipped" = "skipped";
  if (!existsSync(file)) {
    // The temp name doesn't match SNAPSHOT_FILE, so pruning never sees it.
    const tmp = path.join(dir, `.${name}.tmp`);
    rmSync(tmp, { force: true });
    db.prepare("VACUUM INTO ?").run(tmp);
    renameSync(tmp, file);
    status = "written";
  }

  // Dated names sort lexically by date, so the newest come first in reverse.
  const snapshots = readdirSync(dir)
    .filter((f) => SNAPSHOT_FILE.test(f))
    .sort()
    .reverse();
  const pruned = snapshots.slice(keep);
  for (const f of pruned) rmSync(path.join(dir, f), { force: true });

  return { status, file, pruned };
}

function runAndLog(db: Database.Database, config: BackupConfig): void {
  try {
    const result = snapshot(db, config);
    if (result.status === "disabled") return;
    const pruned = result.pruned.length > 0 ? `, pruned ${result.pruned.join(", ")}` : "";
    const action = result.status === "written" ? "wrote" : "today's snapshot exists, kept";
    log.info(`${action} ${result.file}${pruned}`);
  } catch (err) {
    // A failed backup must not take the server down.
    log.error({ err: err instanceof Error ? err.message : String(err) }, "snapshot failed");
  }
}

/** Snapshot once now, then every 24h. The timer doesn't keep the process alive. */
export function scheduleBackups(db: Database.Database, config: BackupConfig): void {
  if (config.keep <= 0) {
    log.info("daily snapshots are off (BACKUP_KEEP=0)");
    return;
  }
  if (db.memory) {
    log.info("in-memory database, no snapshots");
    return;
  }
  runAndLog(db, config);
  const timer = setInterval(() => runAndLog(db, config), DAY_MS);
  timer.unref();
  // Registered after db.ts's sqlite hook, so it runs before the database closes.
  onShutdown("backup-timer", () => clearInterval(timer));
}
