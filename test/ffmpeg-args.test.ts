import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDirectConcat, buildFfmpegArgs, buildFitFilter } from "../src/server/ffmpeg-args.ts";

// These lists are the ones src/server/routes/iptv.ts built inline before the
// shared builder existed (v1.1.0). A change here changes what every viewer
// gets, so it should be deliberate.

const INPUT = [
  "-fflags", "+igndts+genpts+discardcorrupt",
  "-f", "concat",
  "-safe", "0",
  "-protocol_whitelist", "file,http,https,tcp,tls",
  "-probesize", "1048576",
  "-analyzeduration", "2000000",
  "-i", "/tmp/vtv-abc/playlist.txt",
  "-map", "0:v:0",
  "-map", "0:a:0",
];
const VIDEO = [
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
const AUDIO = ["-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2"];
const TIMING = ["-t", "1320", "-output_ts_offset", "123.456"];
const MPEGTS = ["-f", "mpegts", "-mpegts_flags", "resend_headers", "-flush_packets", "1", "pipe:1"];
const HLS = [
  "-f", "hls",
  "-hls_time", "6",
  "-hls_list_size", "0",
  "-hls_flags", "append_list+omit_endlist+program_date_time",
  "-hls_segment_filename", "/tmp/vtv-hls-x/seg_%05d.ts",
  "/tmp/vtv-hls-x/stream.m3u8",
];

const plain = { audioNormalize: false, audioGainDb: 0 };
const base = { concatFile: "/tmp/vtv-abc/playlist.txt", capSeconds: 1320, ptsOffset: 123.456 };
const hlsOutput = {
  kind: "hls" as const,
  m3u8Path: "/tmp/vtv-hls-x/stream.m3u8",
  segmentPattern: "/tmp/vtv-hls-x/seg_%05d.ts",
  segmentTime: 6,
  listSize: 0,
};

test("mpegts /stream: exact argument list", () => {
  assert.deepEqual(
    buildFfmpegArgs({ ...base, channel: plain, output: { kind: "mpegts" } }),
    [...INPUT, ...VIDEO, ...AUDIO, ...TIMING, ...MPEGTS],
  );
});

test("hls: exact argument list", () => {
  assert.deepEqual(
    buildFfmpegArgs({ ...base, channel: plain, output: hlsOutput }),
    [...INPUT, ...VIDEO, ...AUDIO, ...TIMING, ...HLS],
  );
});

test("both paths share the same input and encode arguments", () => {
  const ts = buildFfmpegArgs({ ...base, channel: plain, output: { kind: "mpegts" } });
  const hls = buildFfmpegArgs({ ...base, channel: plain, output: hlsOutput });
  const shared = INPUT.length + VIDEO.length + AUDIO.length + TIMING.length;
  assert.deepEqual(ts.slice(0, shared), hls.slice(0, shared));
});

test("normalize plus gain puts -af before -c:a, on both paths", () => {
  const channel = { audioNormalize: true, audioGainDb: 3 };
  const af = ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11,volume=3.0dB"];
  assert.deepEqual(
    buildFfmpegArgs({ ...base, channel, output: { kind: "mpegts" } }),
    [...INPUT, ...VIDEO, ...af, ...AUDIO, ...TIMING, ...MPEGTS],
  );
  assert.deepEqual(
    buildFfmpegArgs({ ...base, channel, output: hlsOutput }),
    [...INPUT, ...VIDEO, ...af, ...AUDIO, ...TIMING, ...HLS],
  );
});

test("gain alone adds only the volume filter", () => {
  const args = buildFfmpegArgs({ ...base, channel: { audioNormalize: false, audioGainDb: -6 }, output: { kind: "mpegts" } });
  const i = args.indexOf("-af");
  assert.equal(args[i + 1], "volume=-6.0dB");
  assert.equal(args[i + 2], "-c:a");
});

test("no -af when normalization is off and gain is 0", () => {
  for (const output of [{ kind: "mpegts" as const }, hlsOutput]) {
    assert.equal(buildFfmpegArgs({ ...base, channel: plain, output }).includes("-af"), false);
  }
});

test("calls don't share or mutate the encode arrays", () => {
  const a = buildFfmpegArgs({ ...base, channel: plain, output: { kind: "mpegts" } });
  a.push("-y");
  a[a.indexOf("-c:a") + 1] = "mp3";
  const b = buildFfmpegArgs({ ...base, channel: plain, output: { kind: "mpegts" } });
  assert.deepEqual(b, [...INPUT, ...VIDEO, ...AUDIO, ...TIMING, ...MPEGTS]);
});

test("direct: seeks the original file, maps the chosen audio track and fits 1080p", () => {
  const args = buildFfmpegArgs({
    ...base,
    channel: plain,
    output: { kind: "mpegts" },
    fitFrame: true,
    direct: { audioOrdinal: 1, deinterlace: false, seekSeconds: 400 },
  });
  assert.deepEqual(args, [
    "-fflags", "+genpts+discardcorrupt",
    ...INPUT.slice(2, INPUT.indexOf("-i")),
    "-ss", "400",
    "-i", "/tmp/vtv-abc/playlist.txt",
    "-map", "0:v:0",
    "-map", "0:a:1",
    "-vf", buildFitFilter(false),
    ...VIDEO, ...AUDIO, ...TIMING, ...MPEGTS,
  ]);
});

test("direct: no seek at the start of an episode, deinterlaces when asked", () => {
  const args = buildFfmpegArgs({
    ...base,
    channel: plain,
    output: { kind: "mpegts" },
    fitFrame: true,
    direct: { audioOrdinal: 0, deinterlace: true, seekSeconds: 0 },
  });
  assert.ok(!args.includes("-ss"));
  assert.match(args[args.indexOf("-vf") + 1], /^bwdif=/);
});

test("direct concat file declares the duration, which seeking depends on", () => {
  const lines = buildDirectConcat("http://jf/Videos/a/stream?Static=true", 1320.5).split("\n");
  assert.equal(lines[0], "file 'http://jf/Videos/a/stream?Static=true'");
  assert.ok(lines.includes("duration 1320.5"));
});
