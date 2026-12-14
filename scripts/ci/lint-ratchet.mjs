// Biome lint ratchet for CI (#15). Same pattern as aidj's tsc-ratchet.mjs.
//
//   node scripts/ci/lint-ratchet.mjs count <out.json> [cwd]
//   node scripts/ci/lint-ratchet.mjs compare <base.json> <head.json>
//
// `count` runs Biome lint in `cwd` (default: the current directory) with this
// checkout's Biome and writes the number of diagnostics per file. `compare`
// fails only when a file has more diagnostics than on the base branch, so
// existing findings never block a merge and the count can only go down.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export const total = (counts) => Object.values(counts).reduce((x, y) => x + y, 0);

/**
 * Compare per-file diagnostic counts.
 * @param {Record<string, number>} base counts on the base branch
 * @param {Record<string, number>} head counts on this branch
 */
export function compare(base, head) {
  const worse = Object.entries(head)
    .filter(([file, n]) => n > (base[file] ?? 0))
    .map(([file, n]) => ({ file, from: base[file] ?? 0, to: n }));
  const better = Object.entries(base)
    .filter(([file, n]) => (head[file] ?? 0) < n)
    .map(([file, n]) => ({ file, from: n, to: head[file] ?? 0 }));
  return { ok: worse.length === 0, worse, better, baseTotal: total(base), headTotal: total(head) };
}

/** Turn Biome's JSON report into { file: count }. */
export function countDiagnostics(report) {
  const counts = {};
  for (const d of report.diagnostics ?? []) {
    const file = d.location?.path;
    if (!file) continue;
    counts[file] = (counts[file] ?? 0) + 1;
  }
  return counts;
}

function count(out, cwd = process.cwd()) {
  const biome = resolve(repoRoot, "node_modules/.bin/biome");
  const run = spawnSync(biome, ["lint", "--reporter=json", "--max-diagnostics=none", "."], {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  let report;
  try {
    report = JSON.parse(run.stdout);
  } catch {
    console.error(`${run.stdout}\n${run.stderr}`.slice(-4000));
    console.error("biome did not return a JSON report");
    process.exit(1);
  }
  const counts = countDiagnostics(report);
  writeFileSync(out, JSON.stringify(counts, null, 2));
  console.log(`biome: ${total(counts)} diagnostics in ${Object.keys(counts).length} files (${cwd})`);
  for (const [file, n] of Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${String(n).padStart(4)}  ${file}`);
  }
}

function main(argv) {
  const [mode, a, b] = argv;
  if (mode === "count" && a) {
    count(a, b);
  } else if (mode === "compare" && a && b) {
    const base = JSON.parse(readFileSync(a, "utf8"));
    const head = JSON.parse(readFileSync(b, "utf8"));
    const result = compare(base, head);
    console.log(`biome: ${result.headTotal} diagnostics on this branch, ${result.baseTotal} on the base branch`);
    for (const { file, from, to } of result.better) console.log(`  fewer: ${file} ${from} -> ${to}`);
    for (const { file, from, to } of result.worse) {
      console.log(`::error file=${file}::Biome diagnostics went from ${from} to ${to} in this file`);
    }
    if (!result.ok) process.exit(1);
  } else {
    console.error("usage: lint-ratchet.mjs count <out.json> [cwd] | compare <base.json> <head.json>");
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
