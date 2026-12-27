import type { Channel } from "../shared/types.js";
import { buildAudioFilter } from "./ffmpeg-filters.js";
import type { DirectSource } from "./direct-source.js";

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

// Direct mode feeds ffmpeg files of any size and shape. Fit them all into
// 1080p so the picture size never changes between episodes. `dar` rather than
// iw/ih, because DVD rips have non-square pixels.
const FIT_1080P =
  "scale=w='min(1920,2*trunc(1080*dar/2))':h='min(1080,2*trunc(1920/dar/2))'," +
  "pad=1920:1080:-1:-1,setsar=1";

export function buildFitFilter(deinterlace: boolean): string {
  return deinterlace ? `bwdif=mode=send_frame:deint=interlaced,${FIT_1080P}` : FIT_1080P;
}

// The URL goes in a concat file rather than on the command line because it
// carries the API key. Without `duration` the concat demuxer can't seek, and
// -ss decodes from the start of the episode. Reconnect because pacing leaves
// the connection idle long enough for the server to drop it.
export function buildDirectConcat(url: string, durationSeconds: number): string {
  return [
    `file '${url.replace(/'/g, "'\\''")}'`,
    "option reconnect 1",
    "option reconnect_on_network_error 1",
    "option reconnect_delay_max 5",
    `duration ${durationSeconds}`,
    "",
  ].join("\n");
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
  /** Scale and pad to 1080p. */
  fitFrame?: boolean;
  /** Set when the concat file points at one original file, not a Jellyfin transcode. */
  direct?: DirectSource & { seekSeconds: number };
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
  const { direct } = opts;
  return [
    // Some original files (AVI) only have DTS, so genpts needs it kept.
    "-fflags", direct ? "+genpts+discardcorrupt" : "+igndts+genpts+discardcorrupt",
    "-f", "concat",
    "-safe", "0",
    "-protocol_whitelist", "file,http,https,tcp,tls",
    "-probesize", "1048576",
    "-analyzeduration", "2000000",
    ...(direct?.seekSeconds ? ["-ss", String(direct.seekSeconds)] : []),
    "-i", opts.concatFile,
    "-map", "0:v:0",
    "-map", `0:a:${direct?.audioOrdinal ?? 0}`,
    ...(opts.fitFrame ? ["-vf", buildFitFilter(direct?.deinterlace ?? false)] : []),
    ...TRANSCODE_VIDEO_ARGS,
    ...buildAudioArgs(opts.channel),
    "-t", String(opts.capSeconds),
    "-output_ts_offset", String(opts.ptsOffset),
    ...outputArgs(opts.output),
  ];
}
