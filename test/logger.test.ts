import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import {
  createLogger,
  parseLogLevel,
  pathWithoutQuery,
  requestLogger,
  resolveRequestId,
} from "../src/server/logger.ts";

// In-memory destination: pino writes one JSON object per line.
function memoryLogger(level: "info" | "debug" = "info") {
  const lines: Record<string, unknown>[] = [];
  const destination = {
    write(chunk: string) {
      for (const line of chunk.split("\n"))
        if (line) lines.push(JSON.parse(line));
    },
  };
  return { log: createLogger({ level, destination }), lines };
}

function fakeReq(
  method: string,
  url: string,
  headers: Record<string, string> = {},
) {
  return { method, originalUrl: url, url, headers };
}

function fakeRes(statusCode = 200) {
  const emitter = new EventEmitter();
  const headers: Record<string, unknown> = {};
  const res = Object.assign(emitter, {
    statusCode,
    writableFinished: false,
    locals: {} as Record<string, unknown>,
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = value;
      return res;
    },
  });
  return { res, headers };
}

function run(
  base: ReturnType<typeof createLogger>,
  req: ReturnType<typeof fakeReq>,
  res: ReturnType<typeof fakeRes>["res"],
) {
  let called = false;
  // biome-ignore lint/suspicious/noExplicitAny: fake req/res stand in for Express objects
  requestLogger(base)(req as any, res as any, () => {
    called = true;
  });
  assert.ok(called, "middleware calls next()");
}

test("api_key is redacted in the message", () => {
  const { log, lines } = memoryLogger();
  log.info(
    "fetching http://jf:8096/Videos/1/stream?api_key=abc123&Static=true",
  );
  assert.equal(
    lines[0].msg,
    "fetching http://jf:8096/Videos/1/stream?api_key=***&Static=true",
  );
});

test("api_key is redacted in nested objects, as a field and inside strings", () => {
  const { log, lines } = memoryLogger();
  const input = {
    api_key: "top-secret",
    ffmpeg: {
      stderr: "Opening 'http://jf/x?API_KEY=deadbeef' for reading",
      inputs: ["http://jf/y?api_key=s3"],
    },
    jellyfin: { apiKey: "nested-secret", url: "http://jf" },
  };
  log.warn(input, "batch failed");
  const line = lines[0] as {
    api_key: string;
    ffmpeg: { stderr: string; inputs: string[] };
    jellyfin: { apiKey: string; url: string };
  };
  assert.equal(line.api_key, "***");
  assert.equal(
    line.ffmpeg.stderr,
    "Opening 'http://jf/x?API_KEY=***' for reading",
  );
  assert.deepEqual(line.ffmpeg.inputs, ["http://jf/y?api_key=***"]);
  assert.equal(line.jellyfin.apiKey, "***");
  assert.equal(line.jellyfin.url, "http://jf");
  // The caller's object is not modified.
  assert.equal(input.api_key, "top-secret");
  assert.equal(input.jellyfin.apiKey, "nested-secret");
});

test("api_key is redacted in logged errors, message and stack", () => {
  const { log, lines } = memoryLogger();
  log.error(new Error("open failed: http://jf/z?api_key=leak"));
  const line = lines[0] as {
    msg: string;
    err: { message: string; stack: string };
  };
  assert.equal(line.msg, "open failed: http://jf/z?api_key=***");
  assert.equal(line.err.message, "open failed: http://jf/z?api_key=***");
  assert.ok(!line.err.stack.includes("leak"));
});

test("child bindings are redacted too", () => {
  const { log, lines } = memoryLogger();
  log.child({ source: "http://jf/?api_key=bound" }).info("hi");
  assert.equal(lines[0].source, "http://jf/?api_key=***");
});

test("request id is generated when none is sent and echoed in the response", () => {
  const { log, lines } = memoryLogger();
  const { res, headers } = fakeRes();
  run(log, fakeReq("GET", "/api/channels"), res);
  const id = headers["x-request-id"];
  assert.match(String(id), /^[0-9a-f-]{36}$/);
  res.writableFinished = true;
  res.emit("finish");
  res.emit("close");
  assert.equal(
    lines.length,
    1,
    "logged once even though finish and close both fire",
  );
  assert.equal(lines[0].reqId, id);
  assert.equal(lines[0].status, 200);
  assert.equal(typeof lines[0].durationMs, "number");
});

test("an incoming request id is propagated", () => {
  const { log, lines } = memoryLogger();
  const { res, headers } = fakeRes(404);
  run(
    log,
    fakeReq("GET", "/api/channels/x", { "x-request-id": "edge-1234" }),
    res,
  );
  assert.equal(headers["x-request-id"], "edge-1234");
  res.emit("finish");
  assert.equal(lines[0].reqId, "edge-1234");
  assert.equal(lines[0].level, 40, "4xx logs at warn");
});

test("an unsafe incoming request id is replaced", () => {
  assert.equal(resolveRequestId("ok-id_1.2:3"), "ok-id_1.2:3");
  assert.notEqual(
    resolveRequestId("bad id\nwith newline"),
    "bad id\nwith newline",
  );
  assert.notEqual(resolveRequestId("x".repeat(200)), "x".repeat(200));
  assert.match(resolveRequestId(["a", "b"]), /^[0-9a-f-]{36}$/);
});

test("the path is logged without its query string", () => {
  const { log, lines } = memoryLogger();
  const { res } = fakeRes();
  run(log, fakeReq("GET", "/iptv/channels.m3u?f=4&api_key=nope"), res);
  res.emit("finish");
  assert.equal(lines[0].path, "/iptv/channels.m3u");
  assert.equal(lines[0].method, "GET");
  assert.ok(!JSON.stringify(lines[0]).includes("f=4"));
  assert.equal(pathWithoutQuery("/a/b"), "/a/b");
});

test("streams log connect and disconnect only", () => {
  const { log, lines } = memoryLogger();
  const { res } = fakeRes();
  run(log, fakeReq("GET", "/iptv/stream/abc.ts?f=4"), res);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].msg, "stream connected");
  assert.equal(lines[0].path, "/iptv/stream/abc.ts");
  res.emit("close");
  assert.equal(lines.length, 2);
  assert.equal(lines[1].msg, "stream disconnected");
});

test("/health is not logged but still gets a request id", () => {
  const { log, lines } = memoryLogger();
  const { res, headers } = fakeRes();
  run(log, fakeReq("GET", "/health"), res);
  res.emit("finish");
  res.emit("close");
  assert.equal(lines.length, 0);
  assert.ok(headers["x-request-id"]);
});

test("HLS polling logs at debug", () => {
  const { log, lines } = memoryLogger("info");
  const { res } = fakeRes();
  run(log, fakeReq("GET", "/iptv/hls/abc/seg_00001.ts"), res);
  res.emit("finish");
  assert.equal(lines.length, 0);
});

test("LOG_LEVEL parsing", () => {
  assert.deepEqual(parseLogLevel(undefined), { level: "info" });
  assert.deepEqual(parseLogLevel("DEBUG"), { level: "debug" });
  assert.deepEqual(parseLogLevel("loud"), { level: "info", invalid: "loud" });
});
