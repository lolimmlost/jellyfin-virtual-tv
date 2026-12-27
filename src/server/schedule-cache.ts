import type { Channel, ScheduleSlot } from "../shared/types.js";

export const SCHEDULE_TTL_MS = 60 * 60 * 1000;
// A failed Jellyfin lookup looks the same as a filter that matches nothing,
// so an empty result is retried soon instead of blanking the channel for an hour.
export const EMPTY_RETRY_MS = 30_000;

interface Entry {
  slots: ScheduleSlot[];
  generatedAt: number;
  expiresAt: number;
}

export function createScheduleCache(
  generate: (channel: Channel) => Promise<ScheduleSlot[]>,
  now: () => number = Date.now,
) {
  const entries = new Map<string, Entry>();
  const inFlight = new Map<string, Promise<ScheduleSlot[]>>();

  function refresh(channel: Channel): Promise<ScheduleSlot[]> {
    const running = inFlight.get(channel.id);
    if (running) return running;

    const run: Promise<ScheduleSlot[]> = generate(channel)
      .then((slots) => {
        // Invalidated while generating: these slots may be from old filters.
        if (inFlight.get(channel.id) !== run) return slots;
        const previous = entries.get(channel.id);
        if (slots.length === 0) {
          const entry = previous ?? { slots, generatedAt: now(), expiresAt: 0 };
          entries.set(channel.id, { ...entry, expiresAt: now() + EMPTY_RETRY_MS });
          return entry.slots;
        }
        entries.set(channel.id, { slots, generatedAt: now(), expiresAt: now() + SCHEDULE_TTL_MS });
        return slots;
      })
      .finally(() => {
        if (inFlight.get(channel.id) === run) inFlight.delete(channel.id);
      });
    inFlight.set(channel.id, run);
    return run;
  }

  return {
    refresh,
    async get(channel: Channel): Promise<ScheduleSlot[]> {
      const entry = entries.get(channel.id);
      return entry && now() < entry.expiresAt ? entry.slots : refresh(channel);
    },
    invalidate(channelId: string) {
      entries.delete(channelId);
      inFlight.delete(channelId);
    },
    clear() {
      entries.clear();
      inFlight.clear();
    },
    stats() {
      const oldest = Math.max(0, ...[...entries.values()].map((e) => now() - e.generatedAt));
      return { cached: entries.size, oldestAgeMs: oldest };
    },
  };
}
