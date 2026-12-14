import { test } from "node:test";
import assert from "node:assert/strict";
import { CHANNEL_DEFAULTS, withChannelDefaults } from "../src/shared/channel-defaults.ts";

const identity = { id: "abc", name: "Comedy", number: 5, filters: { genres: ["Comedy"] } };

test("missing settings get their defaults", () => {
  assert.deepEqual(withChannelDefaults(identity), { ...identity, ...CHANNEL_DEFAULTS });
  assert.deepEqual(CHANNEL_DEFAULTS, {
    shuffleMode: "random",
    streamMode: "transcode",
    audioLanguage: "eng",
    audioGainDb: 0,
    audioNormalize: false,
  });
});

test("explicit falsy values are kept", () => {
  const ch = withChannelDefaults({ ...identity, audioGainDb: 0, audioNormalize: false, logoUrl: "", audioLanguage: "" });
  assert.equal(ch.audioGainDb, 0);
  assert.equal(ch.audioNormalize, false);
  assert.equal(ch.logoUrl, "");
  assert.equal(ch.audioLanguage, "");
});

test("set values win over defaults", () => {
  const ch = withChannelDefaults({ ...identity, shuffleMode: "sequential", streamMode: "copy", audioLanguage: "jpn", audioGainDb: -4.5, audioNormalize: true });
  assert.equal(ch.shuffleMode, "sequential");
  assert.equal(ch.streamMode, "copy");
  assert.equal(ch.audioLanguage, "jpn");
  assert.equal(ch.audioGainDb, -4.5);
  assert.equal(ch.audioNormalize, true);
});

test("id, name, number and filters are untouched", () => {
  const ch = withChannelDefaults(identity);
  assert.equal(ch.id, identity.id);
  assert.equal(ch.name, identity.name);
  assert.equal(ch.number, identity.number);
  assert.equal(ch.filters, identity.filters);
  assert.equal("logoUrl" in ch, false);
});

test("does not mutate its input", () => {
  const input = { ...identity };
  withChannelDefaults(input);
  assert.deepEqual(input, identity);
});

test("blankAsMissing reads \"\" as missing, the way request bodies always have", () => {
  const ch = withChannelDefaults({ ...identity, audioLanguage: "", streamMode: "" as never, logoUrl: "" }, { blankAsMissing: true });
  assert.equal(ch.audioLanguage, "eng");
  assert.equal(ch.streamMode, "transcode");
  assert.equal(ch.logoUrl, "", "logoUrl has no default and is passed through");
});
