// HTTP smoke test: runs the real server (src/server/index.ts) against
// dev/mock-jellyfin.mjs and checks the main routes end to end. No ffmpeg
// needed: it never opens a stream. Guards framework upgrades such as #30.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STARTUP_TIMEOUT_MS = 20_000;

// Only the processes this file started. after() kills these PIDs and nothing
// else: never a pattern match, which would also hit a running dev server.
const started: ChildProcess[] = [];
let tempDir = "";
let base = "";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const address = s.address();
      const port = typeof address === "object" && address ? address.port : 0;
      s.close(() => resolve(port));
    });
  });
}

function start(args: string[], env: Record<string, string>): { child: ChildProcess; output: () => string } {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  started.push(child);
  let log = "";
  child.stdout?.on("data", (d) => { log += d; });
  child.stderr?.on("data", (d) => { log += d; });
  return { child, output: () => log };
}

async function waitFor(check: () => Promise<boolean>, what: string, output: () => string): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${what} did not start within ${STARTUP_TIMEOUT_MS}ms. Output:\n${output()}`);
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

before(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), "vtv-smoke-"));
  const [mockPort, serverPort] = [await freePort(), await freePort()];

  const mock = start(["dev/mock-jellyfin.mjs", tempDir], { MOCK_PORT: String(mockPort) });
  await waitFor(async () => mock.output().includes("[mock] up"), "mock Jellyfin", mock.output);

  base = `http://127.0.0.1:${serverPort}`;
  const server = start(["--import", "tsx", "src/server/index.ts"], {
    PORT: String(serverPort),
    DB_PATH: path.join(tempDir, "smoke.db"),
    JELLYFIN_URL: `http://127.0.0.1:${mockPort}`,
    JELLYFIN_API_KEY: "smoke-test-key",
    BASE_URL: base,
  });
  await waitFor(async () => (await fetch(`${base}/health`)).ok, "server", server.output);
});

after(async () => {
  await Promise.all(started.map(stop));
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

interface ApiBody {
  status?: string;
  channel?: string | { id: string; name: string };
  channels?: { id: string }[];
  nowPlaying?: string | null;
  deleted?: string;
}

async function json(method: string, url: string, body?: unknown): Promise<{ status: number; body: ApiBody }> {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test("GET /health reports ok", async () => {
  const { status, body } = await json("GET", "/health");
  assert.equal(status, 200);
  assert.equal(body.status, "ok");
});

test("channels: create, list, update, delete, and IPTV outputs", async () => {
  const created = await json("POST", "/api/channels", {
    name: "Smoke Comedy",
    number: 42,
    filters: { titleMatch: "the office, parks and recreation" },
    shuffleMode: "sequential",
  });
  assert.equal(created.status, 201);
  const channel = created.body.channel;
  assert.ok(channel && typeof channel === "object");
  const id = channel.id;

  const list = await json("GET", "/api/channels");
  assert.equal(list.status, 200);
  assert.ok(list.body.channels?.some((c) => c.id === id));

  const updated = await json("PUT", `/api/channels/${id}`, { name: "Smoke Sitcoms" });
  assert.equal(updated.status, 200);
  assert.equal((updated.body.channel as { name: string } | undefined)?.name, "Smoke Sitcoms");

  const m3u = await fetch(`${base}/iptv/channels.m3u`);
  assert.equal(m3u.status, 200);
  const playlist = await m3u.text();
  assert.match(playlist, /^#EXTM3U/);
  assert.ok(playlist.includes(`${base}/iptv/stream/${id}.ts`));

  const epg = await fetch(`${base}/iptv/epg.xml`);
  assert.equal(epg.status, 200);
  const guide = await epg.text();
  assert.ok(guide.includes(`<channel id="${id}">`));
  assert.ok(guide.includes(`<programme `), "guide has programmes from the mock library");

  const now = await json("GET", `/iptv/now/${id}`);
  assert.equal(now.status, 200);
  assert.equal(now.body.channel, "Smoke Sitcoms");
  assert.equal(typeof now.body.nowPlaying, "string");

  const deleted = await json("DELETE", `/api/channels/${id}`);
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.deleted, id);

  const gone = await json("GET", `/api/channels/${id}`);
  assert.equal(gone.status, 404);
});

test("unknown channel is a 404", async () => {
  assert.equal((await json("GET", "/iptv/now/no-such-channel")).status, 404);
  assert.equal((await json("GET", "/api/channels/no-such-channel")).status, 404);
  assert.equal((await json("DELETE", "/api/channels/no-such-channel")).status, 404);
});

test("POST /api/channels without a JSON body is a 400, not a crash", async () => {
  const res = await fetch(`${base}/api/channels`, { method: "POST" });
  assert.equal(res.status, 400);
});
