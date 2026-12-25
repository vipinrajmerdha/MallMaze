"use strict";

const request = require("supertest");
const fs = require("fs");
const path = require("path");
const { parseSentryDsn, captureException } = require("../src/observability/sentry");
const { cacheGet, cacheSet, cacheStatus, resetLocalState } = require("../src/cache/redis");

describe("Sentry DSN parser & reporter", () => {
  test("parses valid Sentry DSN into store endpoint", () => {
    const parsed = parseSentryDsn("https://abc123key@o12345.ingest.sentry.io/67890");
    expect(parsed).toMatchObject({
      publicKey: "abc123key",
      projectId: "67890",
      storeUrl: "https://o12345.ingest.sentry.io/api/67890/store/"
    });
  });

  test("returns not_configured cleanly when SENTRY_DSN is unset", async () => {
    delete process.env.SENTRY_DSN;
    const res = await captureException(new Error("test"));
    expect(res).toEqual({ sent: false, reason: "not_configured" });
  });
});

describe("Cache hit/miss metrics", () => {
  beforeEach(() => resetLocalState());

  test("tracks hits, misses, and sets accurately", async () => {
    expect(await cacheGet("missing:key")).toBeNull();
    await cacheSet("present:key", { ok: true }, 60);
    expect(await cacheGet("present:key")).toEqual({ ok: true });
    expect(cacheStatus()).toMatchObject({
      backend: "in-memory-fallback",
      hits: 1,
      misses: 1,
      sets: 1,
      local_keys: 1
    });
  });
});

describe("Non-destructive PostgreSQL projection", () => {
  test("server.js no longer uses TRUNCATE in syncPgProjection", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
    expect(src).not.toMatch(/truncate\s+mm_sessions/i);
    expect(src).toMatch(/on conflict \(id\) do update/i);
  });
});

describe("Observability endpoints (/api/metrics & /api/ready)", () => {
  let app;
  beforeAll(() => {
    app = require("../server");
  });

  test("GET /api/metrics returns memory, cache, and job telemetry", async () => {
    const res = await request(app).get("/api/metrics");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      service: "mallmaze-api",
      cache: expect.objectContaining({ backend: expect.any(String) }),
      jobs: expect.objectContaining({ enqueued: expect.any(Number) }),
      memory_mb: expect.objectContaining({ rss: expect.any(Number) })
    });
  });

  test("GET /api/ready returns component readiness", async () => {
    const res = await request(app).get("/api/ready");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.components.database.ok).toBe(true);
  });
});
