import type { Channel } from "../shared/types.js";

// Pure string builders for the ffmpeg pipeline — no I/O, unit-testable.

// Per-channel audio filter chain: loudness normalization first, so the
// manual gain is an offset from a consistent level rather than from whatever
// each source was mastered at. loudnorm (single-pass/dynamic) buffers ~3s of
// lookahead and resamples to 192kHz internally; the encoder's -ar 48000 brings
// it back. Positive gain after loudnorm eats into its -1.5 dBTP headroom.
export function buildAudioFilter(channel: Pick<Channel, "audioGainDb" | "audioNormalize">): string | null {
  const filters: string[] = [];
  if (channel.audioNormalize) filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  const gain = Number(channel.audioGainDb);
  if (Number.isFinite(gain) && gain !== 0) filters.push(`volume=${gain.toFixed(1)}dB`);
  return filters.length ? filters.join(",") : null;
}

// ffmpeg echoes the failing input URL, which carries api_key. stderr tails go
// to the console and to /health/detailed (unauthenticated), so scrub it.
export function redactSecrets(text: string): string {
  return text.replace(/(api_key=)[^&\s'"]+/gi, "$1***");
}
