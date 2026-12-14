import type { Channel } from "./types.js";

// The one place channel settings get their defaults. Server (DB rows, POST,
// schedule preview) and client (channel editor) all go through
// withChannelDefaults, so a new setting needs: its field on Channel, its
// default here, its migration, its validator rule and its editor control.

type ChannelIdentity = "id" | "name" | "number" | "filters";

export type ChannelSettings = Omit<Channel, ChannelIdentity | "logoUrl">;

export const CHANNEL_DEFAULTS: Readonly<ChannelSettings> = Object.freeze({
  shuffleMode: "random",
  streamMode: "transcode",
  audioLanguage: "eng",
  audioGainDb: 0,
  audioNormalize: false,
});

export type ChannelInput = Pick<Channel, ChannelIdentity> & Partial<Omit<Channel, ChannelIdentity>>;

export interface ChannelDefaultsOptions {
  /**
   * Also treat "" as missing for settings that have a default. The server
   * uses this for request bodies and DB rows, where an empty string has
   * always meant "use the default" (e.g. a cleared audio language box).
   */
  blankAsMissing?: boolean;
}

/**
 * Returns a full Channel. Only settings that are undefined (or, with
 * blankAsMissing, "") take their default: explicit 0, false and "" values are
 * kept, and id, name, number, filters and logoUrl are passed through as given.
 */
export function withChannelDefaults(partial: ChannelInput, options: ChannelDefaultsOptions = {}): Channel {
  const channel: Channel = { ...partial } as Channel;
  const target = channel as unknown as Record<string, unknown>;
  for (const key of Object.keys(CHANNEL_DEFAULTS) as (keyof ChannelSettings)[]) {
    const value = target[key];
    if (value === undefined || (options.blankAsMissing && value === "")) {
      target[key] = CHANNEL_DEFAULTS[key];
    }
  }
  return channel;
}
