import { AUDIO_GAIN_DB_MIN, AUDIO_GAIN_DB_MAX } from "../shared/types.js";

// Pure request-body validation for POST/PUT /api/channels — no DB access, so
// it is unit-testable. Returns an error message, or null when valid.
// "create" requires name and number; "update" checks only the fields present.

const VALID_SHUFFLE_MODES: readonly string[] = ["random", "sequential"];
const VALID_STREAM_MODES: readonly string[] = ["transcode", "copy", "direct"];

export function validateChannelInput(body: Record<string, unknown>, mode: "create" | "update"): string | null {
  const { name, number, shuffleMode, streamMode, audioGainDb, audioNormalize } = body;

  if (mode === "create" || name !== undefined) {
    if (!name || typeof name !== "string") return "name is required";
  }
  if (mode === "create" || number !== undefined) {
    if (!number || typeof number !== "number" || number < 1) return "number must be a positive integer";
  }
  if (shuffleMode && !VALID_SHUFFLE_MODES.includes(shuffleMode as string)) {
    return "shuffleMode must be 'random' or 'sequential'";
  }
  if (streamMode && !VALID_STREAM_MODES.includes(streamMode as string)) {
    return "streamMode must be 'transcode', 'copy' or 'direct'";
  }
  // The gain is interpolated into an ffmpeg filter string, so it must be a
  // finite number — never a string.
  if (audioGainDb !== undefined &&
      (typeof audioGainDb !== "number" || !Number.isFinite(audioGainDb) ||
       audioGainDb < AUDIO_GAIN_DB_MIN || audioGainDb > AUDIO_GAIN_DB_MAX)) {
    return `audioGainDb must be a number between ${AUDIO_GAIN_DB_MIN} and ${AUDIO_GAIN_DB_MAX}`;
  }
  if (audioNormalize !== undefined && typeof audioNormalize !== "boolean") {
    return "audioNormalize must be a boolean";
  }
  return null;
}
