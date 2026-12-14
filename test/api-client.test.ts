import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ApiError, apiFetch, errorMessage } from "../src/client/api.ts";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

test("returns the parsed JSON on 2xx", async () => {
  const calls = stubFetch(200, { channels: [{ id: "a" }] });
  const data = await apiFetch<{ channels: { id: string }[] }>("/api/channels");
  assert.deepEqual(data, { channels: [{ id: "a" }] });
  assert.equal(calls[0].url, "/api/channels");
});

test("passes init through", async () => {
  const calls = stubFetch(201, { channel: { id: "b" } });
  await apiFetch("/api/channels", { method: "POST", body: "{}" });
  assert.equal(calls[0].init?.method, "POST");
});

test("throws ApiError with code and message from an envelope 4xx", async () => {
  stubFetch(409, { code: "conflict", message: "Channel number 5 is already taken" });
  await assert.rejects(apiFetch("/api/channels/x"), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 409);
    assert.equal(err.code, "conflict");
    assert.equal(err.message, "Channel number 5 is already taken");
    assert.equal(errorMessage(err), "Channel number 5 is already taken");
    return true;
  });
});

test("reads the older { error } shape", async () => {
  stubFetch(404, { error: "Channel not found" });
  await assert.rejects(apiFetch("/iptv/now/x"), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 404);
    assert.equal(err.message, "Channel not found");
    return true;
  });
});

test("a non-JSON error body still throws ApiError", async () => {
  stubFetch(502, "<html>Bad Gateway</html>");
  await assert.rejects(apiFetch("/api/channels"), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 502);
    assert.equal(err.message, "Request failed (502)");
    return true;
  });
});

test("a network failure throws ApiError with code network", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(apiFetch("/api/channels"), (err: unknown) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, "network");
    return true;
  });
});

test("an aborted request rethrows the AbortError", async () => {
  globalThis.fetch = (async () => {
    throw new DOMException("aborted", "AbortError");
  }) as typeof fetch;
  await assert.rejects(apiFetch("/api/channels"), { name: "AbortError" });
});
