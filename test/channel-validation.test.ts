import { test } from "node:test";
import assert from "node:assert/strict";
import { validateChannelInput } from "../src/server/channel-validation.ts";

const valid = { name: "Comedy", number: 5 };

test("create requires name and number", () => {
  assert.equal(validateChannelInput(valid, "create"), null);
  assert.equal(validateChannelInput({ number: 5 }, "create"), "name is required");
  assert.equal(validateChannelInput({ name: "", number: 5 }, "create"), "name is required");
  assert.equal(validateChannelInput({ name: "X" }, "create"), "number must be a positive integer");
  assert.equal(validateChannelInput({ name: "X", number: 0 }, "create"), "number must be a positive integer");
  assert.equal(validateChannelInput({ name: "X", number: "5" }, "create"), "number must be a positive integer");
});

test("update accepts a partial body and checks only what is present", () => {
  assert.equal(validateChannelInput({}, "update"), null);
  assert.equal(validateChannelInput({ audioGainDb: 4.5 }, "update"), null);
  assert.equal(validateChannelInput({ name: "" }, "update"), "name is required");
  assert.equal(validateChannelInput({ number: -1 }, "update"), "number must be a positive integer");
});

test("shuffle and stream modes", () => {
  assert.equal(validateChannelInput({ ...valid, shuffleMode: "sequential", streamMode: "copy" }, "create"), null);
  assert.match(validateChannelInput({ ...valid, shuffleMode: "chaos" }, "create")!, /shuffleMode/);
  assert.equal(validateChannelInput({ ...valid, streamMode: "direct" }, "create"), null);
  assert.match(validateChannelInput({ ...valid, streamMode: "raw" }, "create")!, /streamMode/);
});

test("audio gain must be a finite number within ±20 dB", () => {
  for (const ok of [-20, -0.5, 0, 6, 20]) {
    assert.equal(validateChannelInput({ audioGainDb: ok }, "update"), null, `gain ${ok}`);
  }
  for (const bad of [-20.5, 21, "6", null, NaN, Infinity, true]) {
    assert.match(validateChannelInput({ audioGainDb: bad }, "update")!, /audioGainDb/, `gain ${String(bad)}`);
  }
});

test("audio normalize must be a boolean", () => {
  assert.equal(validateChannelInput({ audioNormalize: true }, "update"), null);
  assert.equal(validateChannelInput({ audioNormalize: false }, "update"), null);
  for (const bad of ["yes", 1, null]) {
    assert.match(validateChannelInput({ audioNormalize: bad }, "update")!, /audioNormalize/);
  }
});
