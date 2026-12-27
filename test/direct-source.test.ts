import { test } from "node:test";
import assert from "node:assert/strict";
import { languageMatches, pickDirectSource, type JellyfinMediaStream } from "../src/server/direct-source.ts";

const video = { Type: "Video", Index: 0, Width: 1920, Height: 1080, VideoRange: "SDR" };
const audio = (Index: number, Language: string, extra: Partial<JellyfinMediaStream> = {}) => ({ Type: "Audio", Index, Language, ...extra });

test("picks the audio track in the channel language", () => {
  assert.deepEqual(pickDirectSource([video, audio(1, "jpn"), audio(2, "eng")], "eng"), { audioOrdinal: 1, deinterlace: false });
});

test("external subtitles that shift Jellyfin's Index don't shift the track", () => {
  const streams = [
    { Type: "Subtitle", Index: 0, IsExternal: true },
    { ...video, Index: 1 },
    audio(2, "eng"),
    audio(3, "jpn"),
  ];
  assert.equal(pickDirectSource(streams, "jpn")?.audioOrdinal, 1);
});

test("external audio files are not in the original file", () => {
  assert.equal(pickDirectSource([audio(0, "eng", { IsExternal: true }), video, audio(2, "jpn")], "eng")?.audioOrdinal, 0);
});

test("no track in the language: the default track, else the first", () => {
  assert.equal(pickDirectSource([video, audio(1, "ger"), audio(2, "fre", { IsDefault: true })], "eng")?.audioOrdinal, 1);
  assert.equal(pickDirectSource([video, audio(1, "ger"), audio(2, "fre")], "eng")?.audioOrdinal, 0);
});

test("flags interlaced video", () => {
  assert.equal(pickDirectSource([{ ...video, IsInterlaced: true }, audio(1, "eng")], "eng")?.deinterlace, true);
});

test("leaves HDR, 4K, unprobed and silent files to Jellyfin", () => {
  const track = audio(1, "eng");
  assert.equal(pickDirectSource([{ ...video, VideoRange: "HDR" }, track], "eng"), null);
  assert.equal(pickDirectSource([{ ...video, Width: 3840, Height: 2160 }, track], "eng"), null);
  assert.equal(pickDirectSource([{ Type: "Video", Index: 0 }, track], "eng"), null);
  assert.equal(pickDirectSource([video], "eng"), null);
  assert.equal(pickDirectSource([], "eng"), null);
});

test("language aliases", () => {
  assert.ok(languageMatches("EN", "eng"));
  assert.ok(!languageMatches(undefined, "eng"));
  assert.ok(!languageMatches("jpn", "eng"));
});
