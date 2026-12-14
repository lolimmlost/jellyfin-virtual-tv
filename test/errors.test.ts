import { test } from "node:test";
import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import {
  AppError,
  asyncHandler,
  conflict,
  errorLog,
  errorMiddleware,
  notFound,
  upstream,
  validation,
} from "../src/server/errors.ts";

interface FakeRes {
  statusCode: number;
  body: unknown;
  headersSent: boolean;
  status(code: number): FakeRes;
  json(body: unknown): FakeRes;
}

function fakeRes(headersSent = false): FakeRes {
  return {
    statusCode: 200,
    body: undefined,
    headersSent,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

const fakeReq = { method: "GET", originalUrl: "/api/test", url: "/api/test", path: "/api/test" } as Request;

// errorMiddleware logs unknown errors through errorLog; capture what it logs
// (as JSON text) and keep the test output clean.
function captureErrorLog<T>(fn: () => T): { result: T; logged: string[] } {
  const logged: string[] = [];
  const original = errorLog.error;
  errorLog.error = ((...args: unknown[]) => {
    logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  }) as typeof errorLog.error;
  try {
    return { result: fn(), logged };
  } finally {
    errorLog.error = original;
  }
}

function run(err: unknown, res = fakeRes()) {
  let nextArg: unknown = "not called";
  const next = ((e?: unknown) => {
    nextArg = e;
  }) as NextFunction;
  const { logged } = captureErrorLog(() => errorMiddleware(err, fakeReq, res as unknown as Response, next));
  return { res, nextArg, logged };
}

test("AppError maps to its status and the envelope", () => {
  const { res } = run(new AppError("teapot", 418, "I'm a teapot", { brew: "earl grey" }));
  assert.equal(res.statusCode, 418);
  assert.deepEqual(res.body, { code: "teapot", message: "I'm a teapot", details: { brew: "earl grey" } });
});

test("helpers set code and status, and omit empty details", () => {
  const cases: [AppError, number, string][] = [
    [validation("name is required"), 400, "validation"],
    [notFound("Channel not found"), 404, "not_found"],
    [conflict("Channel number 5 is already taken"), 409, "conflict"],
    [upstream("Jellyfin request failed"), 502, "upstream"],
  ];
  for (const [err, status, code] of cases) {
    const { res } = run(err);
    assert.equal(res.statusCode, status);
    assert.deepEqual(res.body, { code, message: err.message });
  }
});

test("an unknown error returns the generic 500 and never its message", () => {
  const { res, logged } = run(new Error("secret http://jf?api_key=x"));
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { code: "internal", message: "Internal error" });
  assert.ok(!JSON.stringify(res.body).includes("secret"));
  assert.ok(!JSON.stringify(res.body).includes("api_key"));
  // The original is logged, with the key redacted.
  assert.equal(logged.length, 1);
  assert.match(logged[0], /secret http:\/\/jf\?api_key=\*\*\*/);
  assert.ok(!logged[0].includes("api_key=x"));
});

test("a thrown non-Error value is also a generic 500", () => {
  const { res } = run("boom");
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { code: "internal", message: "Internal error" });
});

test("a malformed JSON body is a 400 without the parser's message", () => {
  const parseError = Object.assign(new SyntaxError("Unexpected token } in JSON at position 5"), {
    status: 400,
    expose: true,
    type: "entity.parse.failed",
  });
  const { res } = run(parseError);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.body, { code: "validation", message: "Request body is not valid JSON" });
});

test("when headers are already sent it hands off to Express", () => {
  const err = new Error("stream broke");
  const { res, nextArg } = run(err, fakeRes(true));
  assert.equal(nextArg, err);
  assert.equal(res.body, undefined);
});

test("asyncHandler forwards a rejection to next", async () => {
  const err = notFound("Channel not found");
  const handler = asyncHandler(async () => {
    throw err;
  });
  const forwarded = await new Promise<unknown>((resolve) => {
    handler(fakeReq, fakeRes() as unknown as Response, resolve as NextFunction);
  });
  assert.equal(forwarded, err);
});

test("asyncHandler does not call next when the handler succeeds", async () => {
  let nextCalled = false;
  const res = fakeRes();
  const handler = asyncHandler(async (_req, r) => {
    r.json({ ok: true });
  });
  handler(fakeReq, res as unknown as Response, (() => {
    nextCalled = true;
  }) as NextFunction);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(nextCalled, false);
  assert.deepEqual(res.body, { ok: true });
});
