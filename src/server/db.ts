import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";
import { mkdirSync } from "fs";
import type { Channel, ChannelFilter } from "../shared/types.js";
import { withChannelDefaults } from "../shared/channel-defaults.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "../../data/virtual-tv.db");

// Ensure the data directory exists
mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// WAL mode for better concurrent read performance
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Create tables on first run
db.exec(`
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    number INTEGER NOT NULL UNIQUE,
    filters TEXT NOT NULL DEFAULT '{}',
    shuffle_mode TEXT NOT NULL DEFAULT 'random',
    logo_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`);

// Migrations — additive columns only, each with a default, so an older build
// still runs against a migrated database (it names its columns explicitly).
const migrations: { column: string; sql: string }[] = [
  { column: "stream_mode", sql: `ALTER TABLE channels ADD COLUMN stream_mode TEXT NOT NULL DEFAULT 'transcode'` },
  { column: "audio_language", sql: `ALTER TABLE channels ADD COLUMN audio_language TEXT NOT NULL DEFAULT 'eng'` },
  { column: "audio_gain_db", sql: `ALTER TABLE channels ADD COLUMN audio_gain_db REAL NOT NULL DEFAULT 0` },
  { column: "audio_normalize", sql: `ALTER TABLE channels ADD COLUMN audio_normalize INTEGER NOT NULL DEFAULT 0` },
];
const existingColumns = new Set(
  (db.prepare("PRAGMA table_info(channels)").all() as { name: string }[]).map((c) => c.name),
);
const pending = migrations.filter((m) => !existingColumns.has(m.column));
if (pending.length > 0) {
  // Snapshot before altering a database that holds channels, so a bad
  // migration can be undone by restoring the file. VACUUM INTO produces a
  // consistent copy even in WAL mode, where copying the .db file is not safe.
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM channels").get() as { n: number };
  if (n > 0 && DB_PATH !== ":memory:") {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupPath = `${DB_PATH}.pre-migration-${stamp}.bak`;
    db.prepare("VACUUM INTO ?").run(backupPath);
    console.log(`[db] backed up to ${backupPath} before adding: ${pending.map((m) => m.column).join(", ")}`);
  }
  db.transaction(() => {
    for (const m of pending) db.exec(m.sql);
  })();
}

export default db;

export interface ChannelRow {
  id: string;
  name: string;
  number: number;
  filters: string;
  shuffle_mode: string;
  stream_mode: string;
  audio_language: string;
  audio_gain_db: number;
  audio_normalize: number;
  logo_url: string | null;
  created_at: string;
  updated_at: string;
}

export function rowToChannel(row: ChannelRow): Channel {
  // Columns are NOT NULL with defaults, so a missing value can only be "".
  // stream_mode and audio_language have always read "" as the default;
  // shuffle_mode has not ("" schedules sequentially), so it is passed as is
  // to keep existing guides in sync.
  return withChannelDefaults({
    id: row.id,
    name: row.name,
    number: row.number,
    filters: JSON.parse(row.filters) as ChannelFilter,
    shuffleMode: row.shuffle_mode as Channel["shuffleMode"],
    streamMode: (row.stream_mode || undefined) as Channel["streamMode"] | undefined,
    audioLanguage: row.audio_language || undefined,
    audioGainDb: row.audio_gain_db ?? undefined,
    audioNormalize: row.audio_normalize === 1,
    logoUrl: row.logo_url ?? undefined,
  });
}
