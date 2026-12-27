export interface Channel {
  id: string;
  name: string;
  number: number;
  filters: ChannelFilter;
  shuffleMode: "random" | "sequential";
  streamMode: "transcode" | "copy" | "direct";
  audioLanguage: string;
  audioGainDb: number;      // fixed gain applied after normalization, dB
  audioNormalize: boolean;  // EBU R128 loudness normalization (ffmpeg loudnorm)
  logoUrl?: string;
}

export const AUDIO_GAIN_DB_MIN = -20;
export const AUDIO_GAIN_DB_MAX = 20;

export interface ChannelFilter {
  genres?: string[];
  tags?: string[];
  excludeGenres?: string[];
  excludeTags?: string[];
  titleMatch?: string;
  libraryIds?: string[];
  itemTypes?: ("Movie" | "Episode")[];
}

export interface ScheduleSlot {
  channelId: string;
  itemId: string;
  title: string;
  startTime: string; // ISO 8601
  endTime: string;
  durationTicks: number;
  filePath: string;
  imageUrl?: string;
}

export interface JellyfinItem {
  Id: string;
  Name: string;
  Type: string;
  Path: string;
  RunTimeTicks: number;
  SeriesName?: string;
  SeriesId?: string;
  SeasonName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  Genres?: string[];
  Tags?: string[];
  Overview?: string;
  ImageTags?: Record<string, string>;
}

export interface JellyfinLibrary {
  Name: string;
  CollectionType: string;
  ItemId: string;
  Locations: string[];
}

export interface JellyfinServerInfo {
  ServerName: string;
  Version: string;
  Id: string;
}
