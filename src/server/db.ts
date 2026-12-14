import Database from "better-sqlite3";
import path from "path";
import { mkdirSync } from "fs";
import type { Channel, ChannelFilter } from "../shared/types.js";
import { getEnv } from "./env.js";
import { logger } from "./logger.js";
import { migrate } from "./migrations.js";
import { onShutdown } from "./shutdown.js";
import { withChannelDefaults } from "../shared/channel-defaults.js";

const log = logger.child({ component: "db" });

const { DB_PATH } = getEnv();

// Ensure the data directory exists
mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// WAL mode for better concurrent read performance
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// Bring the schema up to date before anything reads it. Versions are tracked
// in PRAGMA user_version; see migrations.ts. Throws (and the server refuses to
// start) if a migration fails or the database is newer than this build.
migrate(db, { dbPath: DB_PATH, log: (message) => log.info(message) });

// Registered when this module first loads, which is before every other hook
// (index.ts imports db.ts first), so it runs last: after streams and HLS
// sessions are stopped. TRUNCATE folds the WAL back into the main file and
// empties it, so the next start doesn't have to replay it.
onShutdown("sqlite", () => {
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
});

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
