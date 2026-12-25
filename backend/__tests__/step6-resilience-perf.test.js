"use strict";

const request = require("supertest");
const zlib = require("zlib");
const { CircuitBreaker } = require("../src/resilience/circuit-breaker");
const { parseOrCreateTraceparent, recordLatency, getLatencySnapshot, resetTracingMetrics } = require("../src/observability/tracing");

describe("Circuit breaker", () => {
  test("opens after threshold failures and closes after successful recovery", async () => {
    const breaker = new CircuitBreaker("shiprocket", { failureThreshold: 2, resetTimeoutMs: 50 });
    await expect(breaker.execute(async () => { throw new Error("down"); })).rejects.toThrow("down");
    await expect(breaker.execute(async () => { throw new Error("down"); })).rejects.toThrow("down");
    expect(breaker.state).toBe("OPEN");

    await expect(breaker.execute(async () => "ok")).rejects.toMatchObject({
      code: "CIRCUIT_OPEN",
      status: 503
    });

    await new Promise((r) => setTimeout(r, 60));
    const recovered = await breaker.execute(async () => "ok");
    expect(recovered).toBe("ok");
    expect(breaker.state).toBe("CLOSED");
  });
});

describe("OpenTelemetry-compatible tracing & p95 latency", () => {
  beforeEach(() => resetTracingMetrics());

  test("preserves incoming trace ID and generates new span ID", () => {
    const incoming = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const ctx = parseOrCreateTraceparent(incoming);
    expect(ctx.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(ctx.parentSpanId).toBe("00f067aa0ba902b7");
    expect(ctx.spanId).not.toBe("00f067aa0ba902b7");
    expect(ctx.traceparent).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);
  });

  test("computes accurate p50, p95, p99 latency and 5xx error rate", () => {
    for (let i = 1; i <= 100; i++) {
      recordLatency(i, i === 100 ? 500 : 200);
    }
    const snap = getLatencySnapshot();
    expect(snap.p50_ms).toBe(50);
    expect(snap.p95_ms).toBe(95);
    expect(snap.p99_ms).toBe(99);
    expect(snap.error_5xx).toBe(1);
    expect(snap.error_rate).toBe(0.01);
  });
});

describe("Live API Brotli compression, pagination & tracing headers", () => {
  let app;
  beforeAll(() => {
    app = require("../server");
  });

  test("GET /api/catalog supports pagination, Brotli compression, and emits traceparent", async () => {
    const res = await request(app)
      .get("/api/catalog?page=1&limit=2")
      .set("Accept-Encoding", "br, gzip")
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on("data", (c) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/);
    const raw = res.headers["content-encoding"] === "br"
      ? zlib.brotliDecompressSync(res.body)
      : res.headers["content-encoding"] === "gzip"
        ? zlib.gunzipSync(res.body)
        : res.body;
    const json = JSON.parse(raw.toString("utf8"));
    expect(json.pagination).toMatchObject({
      page: 1,
      limit: 2,
      total: expect.any(Number),
      total_pages: expect.any(Number),
      has_more: expect.any(Boolean)
    });
    expect(json.products.length).toBeLessThanOrEqual(2);
  });

  test("GET /api/metrics includes p95 latency snapshot", async () => {
    const res = await request(app).get("/api/metrics");
    expect(res.status).toBe(200);
    expect(res.body.latency).toMatchObject({
      p50_ms: expect.any(Number),
      p95_ms: expect.any(Number),
      p99_ms: expect.any(Number),
      total_requests: expect.any(Number)
    });
  });
});
