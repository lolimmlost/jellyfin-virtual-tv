import { test, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { corsMiddleware, parseCorsOrigins } from "../src/server/cors.ts";

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function serve(allowed: string[]): Promise<string> {
  const app = express();
  app.use(corsMiddleware(allowed));
  app.get("/api/channels", (_req, res) => { res.json({ channels: [] }); });
  app.delete("/api/channels/:id", (_req, res) => { res.status(204).end(); });
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const EVIL = "https://evil.example";

test("parseCorsOrigins splits, trims and drops empties", () => {
  assert.deepEqual(parseCorsOrigins(undefined), []);
  assert.deepEqual(parseCorsOrigins(""), []);
  assert.deepEqual(parseCorsOrigins(" https://a.example , https://b.example ,"), ["https://a.example", "https://b.example"]);
});

test("default: no CORS headers for any origin", async () => {
  const base = await serve([]);
  const get = await fetch(`${base}/api/channels`, { headers: { Origin: EVIL } });
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("access-control-allow-origin"), null);

  const preflight = await fetch(`${base}/api/channels/x`, {
    method: "OPTIONS",
    headers: { Origin: EVIL, "Access-Control-Request-Method": "DELETE" },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  assert.equal(preflight.headers.get("access-control-allow-methods"), null);
});

test("allowlist: listed origin is allowed, others are not", async () => {
  const base = await serve(["https://dash.example"]);
  const ok = await fetch(`${base}/api/channels`, { headers: { Origin: "https://dash.example" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://dash.example");
  const evil = await fetch(`${base}/api/channels`, { headers: { Origin: EVIL } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
});

test("explicit * is honoured", async () => {
  const base = await serve(["*"]);
  const res = await fetch(`${base}/api/channels`, { headers: { Origin: EVIL } });
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});
