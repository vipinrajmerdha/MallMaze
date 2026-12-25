"use strict";

const { cacheGet, cacheSet, cacheDel, checkRateLimit, resetLocalState } = require("../src/cache/redis");
const { runIdempotent } = require("../src/db/idempotency");
const { normalizeIndianMobile, buildOtpPayload, sendMsg91Otp } = require("../src/messaging/msg91");
const { createJobQueue } = require("../src/jobs/queue");
const { deductStockAtomic } = require("../src/db/inventory");

beforeEach(() => {
  resetLocalState();
});

describe("Redis cache & rate limiter (in-memory fallback)", () => {
  test("stores, retrieves, and invalidates cached values", async () => {
    await cacheSet("catalog:hyd", { stores: 3 }, 60);
    expect(await cacheGet("catalog:hyd")).toEqual({ stores: 3 });
    await cacheDel("catalog:hyd");
    expect(await cacheGet("catalog:hyd")).toBeNull();
  });

  test("enforces per-bucket rate limits cleanly", async () => {
    const r1 = await checkRateLimit("otp:9999999999", 2, 60);
    const r2 = await checkRateLimit("otp:9999999999", 2, 60);
    const r3 = await checkRateLimit("otp:9999999999", 2, 60);
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);
  });
});

describe("Idempotency guard", () => {
  test("executes handler once and replays cached result on retry", async () => {
    let calls = 0;
    const handler = async () => {
      calls += 1;
      return { order_id: "ord_123", total: 599 };
    };
    const first = await runIdempotent("checkout-abc-1", handler);
    const second = await runIdempotent("checkout-abc-1", handler);
    expect(calls).toBe(1);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual({ order_id: "ord_123", total: 599 });
  });
});

describe("200 concurrent buyers race test on last 1 unit", () => {
  test("exactly 1 buyer succeeds and 199 receive 409 OUT_OF_STOCK with zero negative stock", async () => {
    let stock = 1;
    const atomicClient = {
      async query(sql, params) {
        if (/UPDATE products\s+SET stock_count = stock_count -/i.test(sql)) {
          const qty = params[1];
          // Atomic single-statement check-and-decrement matching PostgreSQL row lock semantics
          if (stock >= qty) {
            stock -= qty;
            return { rowCount: 1, rows: [{ id: params[0], store_id: "s1", stock_count: stock }] };
          }
          return { rowCount: 0, rows: [] };
        }
        if (/SELECT id, stock_count, is_active FROM products/i.test(sql)) {
          return { rowCount: 1, rows: [{ id: params[0], stock_count: stock, is_active: true }] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }
    };

    const attempts = Array.from({ length: 200 }, () => deductStockAtomic(atomicClient, "last-unit-item", 1));
    const settled = await Promise.allSettled(attempts);
    const winners = settled.filter((s) => s.status === "fulfilled");
    const losers = settled.filter((s) => s.status === "rejected");

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(199);
    expect(stock).toBe(0);
    expect(losers.every((l) => l.reason.status === 409 && l.reason.code === "OUT_OF_STOCK")).toBe(true);
  });
});

describe("MSG91 adapter", () => {
  test("normalizes 10-digit Indian mobile numbers and builds flow payload", () => {
    expect(normalizeIndianMobile("98765 43210")).toBe("919876543210");
    expect(normalizeIndianMobile("+91-9876543210")).toBe("919876543210");
    const payload = buildOtpPayload({
      phone: "9876543210",
      otp: "482910",
      templateId: "tpl_demo",
      senderId: "MLLMZE"
    });
    expect(payload.template_id).toBe("tpl_demo");
    expect(payload.recipients[0]).toEqual({ mobiles: "919876543210", otp: "482910", var: "482910" });
  });

  test("rejects cleanly when MSG91 env vars are not set", async () => {
    delete process.env.MSG91_AUTH_KEY;
    delete process.env.MSG91_TEMPLATE_ID;
    await expect(sendMsg91Otp({ phone: "9876543210", otp: "123456" })).rejects.toThrow(/MSG91 is not configured/);
  });
});

describe("Background job queue", () => {
  test("retries transient failure with backoff and eventually succeeds", async () => {
    const q = createJobQueue({ maxRetries: 2, baseDelayMs: 10 });
    let attempts = 0;
    await new Promise((resolve) => {
      q.enqueue("send-receipt", async () => {
        attempts += 1;
        if (attempts < 2) throw new Error("transient network blip");
        resolve();
      });
    });
    // Allow stats counter to settle
    await new Promise((r) => setTimeout(r, 20));
    expect(attempts).toBe(2);
    expect(q.getStats().retried).toBe(1);
    expect(q.getStats().succeeded).toBe(1);
    expect(q.getStats().failed).toBe(0);
  });
});
