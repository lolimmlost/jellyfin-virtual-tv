/**
 * Pure builders for `GET /health` and `GET /api/server-info`.
 *
 * `/health` is what the Docker HEALTHCHECK polls every 30s, so it checks only
 * this process: the database answers and its schema is current. It never
 * calls Jellyfin; Jellyfin being down must not restart this container
 * (`/health/detailed` reports Jellyfin reachability instead).
 */

export interface VersionInfo {
  version: string;
  builtAt: string;
}

export interface MigrationState {
  current: number;
  latest: number;
}

export interface HealthInput extends VersionInfo {
  /** Throws if the database can't answer a trivial query (e.g. `SELECT 1`). */
  dbCheck: () => void;
  /** Reads the schema version, e.g. `pendingMigrations(db)`. May throw. */
  migrations: () => MigrationState;
}

export interface Health extends VersionInfo {
  status: "ok" | "degraded";
  db: "ok" | "error";
  /** null when the schema version couldn't be read. */
  migrations: { current: number; latest: number; pending: number } | null;
}

export function buildHealth({
  version,
  builtAt,
  dbCheck,
  migrations,
}: HealthInput): Health {
  let db: Health["db"] = "ok";
  try {
    dbCheck();
  } catch {
    db = "error";
  }

  let state: Health["migrations"] = null;
  try {
    const { current, latest } = migrations();
    state = { current, latest, pending: Math.max(0, latest - current) };
  } catch {
    state = null;
  }

  const healthy = db === "ok" && state !== null && state.pending === 0;
  return {
    status: healthy ? "ok" : "degraded",
    version,
    builtAt,
    db,
    migrations: state,
  };
}

export const API_VERSION = 1;

export interface ServerInfo extends VersionInfo {
  apiVersion: number;
  features: { audioNormalize: boolean; audioGain: boolean; hls: boolean };
}

export function buildServerInfo({ version, builtAt }: VersionInfo): ServerInfo {
  return {
    version,
    builtAt,
    apiVersion: API_VERSION,
    features: { audioNormalize: true, audioGain: true, hls: true },
  };
}
