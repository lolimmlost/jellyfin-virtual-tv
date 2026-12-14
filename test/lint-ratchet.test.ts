import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, countDiagnostics } from "../scripts/ci/lint-ratchet.mjs";

const base = { "src/a.ts": 3, "src/b.ts": 1 };

test("unchanged counts pass", () => {
  const result = compare(base, { ...base });
  assert.equal(result.ok, true);
  assert.deepEqual(result.worse, []);
  assert.deepEqual(result.better, []);
  assert.equal(result.baseTotal, 4);
  assert.equal(result.headTotal, 4);
});

test("fewer findings pass and are reported", () => {
  const result = compare(base, { "src/a.ts": 1, "src/b.ts": 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.better, [{ file: "src/a.ts", from: 3, to: 1 }]);
});

test("one more finding in a single file fails and names that file", () => {
  const result = compare(base, { "src/a.ts": 4, "src/b.ts": 1 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.worse, [{ file: "src/a.ts", from: 3, to: 4 }]);
});

test("a new file with findings fails", () => {
  const result = compare(base, { ...base, "src/new.ts": 2 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.worse, [{ file: "src/new.ts", from: 0, to: 2 }]);
});

test("a deleted file passes", () => {
  const result = compare(base, { "src/a.ts": 3 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.better, [{ file: "src/b.ts", from: 1, to: 0 }]);
});

test("countDiagnostics counts Biome's JSON report per file", () => {
  const report = {
    diagnostics: [
      { location: { path: "src/a.ts" } },
      { location: { path: "src/a.ts" } },
      { location: { path: "src/b.ts" } },
      { location: {} },
    ],
  };
  assert.deepEqual(countDiagnostics(report), { "src/a.ts": 2, "src/b.ts": 1 });
});
