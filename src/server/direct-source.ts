// Decides whether ffmpeg can read an item's original file itself ("direct"
// stream mode) and which streams to take from it. Pure, so it is unit-tested.

export interface JellyfinMediaStream {
  Type: string;
  Index: number;
  Language?: string;
  IsDefault?: boolean;
  IsExternal?: boolean;
  IsInterlaced?: boolean;
  Width?: number;
  Height?: number;
  VideoRange?: string;
}

export interface DirectSource {
  /** Position among the file's own audio streams, for `-map 0:a:N`. */
  audioOrdinal: number;
  deinterlace: boolean;
}

const LANG_ALIASES: Record<string, string[]> = {
  eng: ["eng", "en", "english"],
  jpn: ["jpn", "ja", "japanese"],
  spa: ["spa", "es", "spanish"],
  fre: ["fre", "fra", "fr", "french"],
  ger: ["ger", "deu", "de", "german"],
};

export function languageMatches(streamLang: string | undefined, want: string): boolean {
  if (!streamLang) return false;
  const w = want.toLowerCase();
  return (LANG_ALIASES[w] || [w]).includes(streamLang.toLowerCase());
}

/**
 * Null means "let Jellyfin transcode it": HDR needs tone mapping, 4K is too
 * heavy to decode on the CPU, and unprobed files can't be judged.
 */
export function pickDirectSource(streams: JellyfinMediaStream[], language: string): DirectSource | null {
  const video = streams.find((s) => s.Type === "Video");
  if (!video?.Width || !video.Height || video.VideoRange !== "SDR") return null;
  if (video.Width > 1920 || video.Height > 1088) return null;

  // Jellyfin's Index can count external subtitle files first, so it isn't the
  // stream's index inside the file. The order of the audio streams is.
  const audio = streams
    .filter((s) => s.Type === "Audio" && !s.IsExternal)
    .sort((a, b) => a.Index - b.Index);
  if (audio.length === 0) return null;

  let ordinal = audio.findIndex((s) => languageMatches(s.Language, language));
  if (ordinal < 0) ordinal = audio.findIndex((s) => s.IsDefault);
  return { audioOrdinal: Math.max(0, ordinal), deinterlace: video.IsInterlaced === true };
}
