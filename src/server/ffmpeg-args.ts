import type { Channel } from "../shared/types.js";
import { buildAudioFilter } from "./ffmpeg-filters.js";

// One place for the ffmpeg command line that both stream paths run: the
// MPEG-TS pipe behind /iptv/stream and the HLS loop behind /iptv/hls. Pure
// (no I/O), so test/ffmpeg-args.test.ts can pin every flag of both.

// Re-encode every concat boundary to libx264/aac with fixed parameters.
// Without this, -c copy passes through whatever SPS/PPS/profile/resolution
// each Jellyfin transcode produced, and consecutive episodes can have
// mismatched headers — decoder stalls video while audio keeps playing.
export const TRANSCODE_VIDEO_ARGS: readonly string[] = [
  "-c:v", "libx264",
  "-preset", "veryfast",
  "-tune", "zerolatency",
  "-profile:v", "high",
  "-level", "4.1",
  "-pix_fmt", "yuv420p",
  "-g", "60",
  "-keyint_min", "60",
  "-sc_threshold", "0",
  "-b:v", "6000k",
  "-maxrate", "8000k",
  "-bufsize", "12000k",
];
export const TRANSCODE_AUDIO_ARGS: readonly string[] = [
  "-c:a", "aac",
  "-b:a", "192k",
  "-ar", "48000",
  "-ac", "2",
];

// Optional -af chain (loudnorm, gain) ahead of the fixed AAC encode.
export function buildAudioArgs(channel: Pick<Channel, "audioGainDb" | "audioNormalize">): string[] {
  const af = buildAudioFilter(channel);
  return af ? ["-af", af, ...TRANSCODE_AUDIO_ARGS] : [...TRANSCODE_AUDIO_ARGS];
}

export type FfmpegOutput =
  | { kind: "mpegts" }
  | { kind: "hls"; m3u8Path: string; segmentPattern: string; segmentTime: number; listSize: number };

export interface FfmpegArgsOptions {
  concatFile: string;
  channel: Pick<Channel, "audioGainDb" | "audioNormalize">;
  /** Stop after this many seconds so the batch stays in step with the EPG. */
  capSeconds: number;
  /** -output_ts_offset, so PTS keeps climbing across batches and reconnects. */
  ptsOffset: number;
  output: FfmpegOutput;
}

function outputArgs(output: FfmpegOutput): string[] {
  if (output.kind === "mpegts") {
    return [
      "-f", "mpegts",
      "-mpegts_flags", "resend_headers",
      "-flush_packets", "1",
      "pipe:1",
    ];
  }
  return [
    "-f", "hls",
    "-hls_time", String(output.segmentTime),
    "-hls_list_size", String(output.listSize),
    "-hls_flags", "append_list+omit_endlist+program_date_time",
    "-hls_segment_filename", output.segmentPattern,
    output.m3u8Path,
  ];
}

export function buildFfmpegArgs(opts: FfmpegArgsOptions): string[] {
  return [
    "-fflags", "+igndts+genpts+discardcorrupt",
    "-f", "concat",
    "-safe", "0",
    "-protocol_whitelist", "file,http,https,tcp,tls",
    "-probesize", "1048576",
    "-analyzeduration", "2000000",
    "-i", opts.concatFile,
    "-map", "0:v:0",
    "-map", "0:a:0",
    ...TRANSCODE_VIDEO_ARGS,
    ...buildAudioArgs(opts.channel),
    "-t", String(opts.capSeconds),
    "-output_ts_offset", String(opts.ptsOffset),
    ...outputArgs(opts.output),
  ];
}
