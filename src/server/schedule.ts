import type { Channel, ScheduleSlot, JellyfinItem } from "../shared/types.js";
import { generateSlots, findCurrentSlot } from "../shared/schedule-core.js";
import { fetchItemsForFilter } from "./jellyfin-client.js";
import db, { rowToChannel, type ChannelRow } from "./db.js";
import { getEnv } from "./env.js";
import { logger } from "./logger.js";
import { createScheduleCache } from "./schedule-cache.js";
import { isShuttingDown } from "./shutdown.js";

const log = logger.child({ component: "schedule" });

// IANA zone — controls where day boundaries fall (e.g. for future prime-time
// blocks or daily reshuffles). Override via SCHEDULE_TZ env var.
const { SCHEDULE_TZ } = getEnv();

const cache = createScheduleCache(generateSchedule);

export function getSchedule(channel: Channel): Promise<ScheduleSlot[]> {
  return cache.get(channel);
}

// The engine itself lives in shared/schedule-core.ts so it stays pure (and
// runnable outside the server). This wrapper just supplies Jellyfin items.
export async function generateSchedule(channel: Channel): Promise<ScheduleSlot[]> {
  const items = await fetchItemsForFilter(channel.filters);
  return generateSlots(channel, items, { tz: SCHEDULE_TZ, imageUrl: buildImageUrl });
}

export function invalidateSchedule(channelId: string) {
  cache.invalidate(channelId);
}

export function invalidateAllSchedules() {
  cache.clear();
}

export function getScheduleCacheStats() {
  return cache.stats();
}

// Shorter than SCHEDULE_TTL_MS, so viewers never wait for a schedule to build.
const WARM_INTERVAL_MS = 45 * 60 * 1000;

// One channel at a time, to go easy on Jellyfin.
async function warmSchedules(): Promise<void> {
  const started = Date.now();
  const channels = getAllChannels();
  const empty: string[] = [];
  for (const channel of channels) {
    if (isShuttingDown()) return;
    try {
      const slots = await cache.refresh(channel);
      if (slots.length === 0) empty.push(channel.name);
    } catch (err) {
      log.warn({ channel: channel.name, err }, "schedule build failed");
    }
  }
  log.info({ channels: channels.length, empty, ms: Date.now() - started }, "schedules warmed");
}

export function keepSchedulesWarm(): void {
  const run = () => {
    warmSchedules().catch((err) => log.warn({ err }, "schedule warm-up failed"));
  };
  run();
  setInterval(run, WARM_INTERVAL_MS).unref();
}

export function getAllChannels(): Channel[] {
  const rows = db.prepare("SELECT * FROM channels ORDER BY number ASC").all() as ChannelRow[];
  return rows.map(rowToChannel);
}

export async function getFirstSlot(channel: Channel): Promise<ScheduleSlot | null> {
  const schedule = await getSchedule(channel);
  return schedule[0] || null;
}

export async function getCurrentSlot(channel: Channel): Promise<{ slot: ScheduleSlot; offsetSeconds: number } | null> {
  return findCurrentSlot(await getSchedule(channel));
}

function buildImageUrl(item: JellyfinItem): string | undefined {
  const jellyfinUrl = getEnv().JELLYFIN_URL;
  if (!jellyfinUrl) return undefined;

  if (item.ImageTags?.Primary) {
    return `${jellyfinUrl}/Items/${item.Id}/Images/Primary`;
  }
  if (item.Type === "Episode" && item.SeriesId) {
    return `${jellyfinUrl}/Items/${item.SeriesId}/Images/Primary`;
  }
  return undefined;
}
