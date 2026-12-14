import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAudioFilter, redactSecrets } from "../src/server/ffmpeg-filters.ts";

test("no filter when normalization is off and gain is 0", () => {
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: 0 }), null);
});

test("gain only", () => {
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: 6 }), "volume=6.0dB");
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: -3.5 }), "volume=-3.5dB");
});

test("normalization only", () => {
  assert.equal(buildAudioFilter({ audioNormalize: true, audioGainDb: 0 }), "loudnorm=I=-16:TP=-1.5:LRA=11");
});

test("normalization runs before gain", () => {
  assert.equal(
    buildAudioFilter({ audioNormalize: true, audioGainDb: 3 }),
    "loudnorm=I=-16:TP=-1.5:LRA=11,volume=3.0dB",
  );
});

test("gain is rounded to 0.1 dB", () => {
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: 2.26 }), "volume=2.3dB");
});

test("non-finite gain never reaches the filter string", () => {
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: NaN }), null);
  assert.equal(buildAudioFilter({ audioNormalize: false, audioGainDb: Infinity }), null);
});

test("redactSecrets scrubs api_key values", () => {
  const line = "http://jf:8096/Videos/abc/stream.ts?api_key=s3cret&PlaySessionId=x: Connection refused";
  assert.equal(
    redactSecrets(line),
    "http://jf:8096/Videos/abc/stream.ts?api_key=***&PlaySessionId=x: Connection refused",
  );
  assert.equal(redactSecrets("file 'http://h/?API_KEY=abc'"), "file 'http://h/?API_KEY=***'");
  assert.equal(redactSecrets("no secrets here"), "no secrets here");
});
