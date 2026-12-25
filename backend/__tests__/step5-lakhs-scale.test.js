"use strict";

const request = require("supertest");
const fs = require("fs");
const path = require("path");
const { createOrderAtomic, cancelOrderAndRestoreStock } = require("../src/db/orders-repo");
const { checkPublicApiLimit, matchRouteLimit } = require("../src/cache/rate-limit");
const { resetLocalState } = require("../src/cache/redis");

function makeFakePool(initialProducts) {
  const products = new Map(initialProducts.map((p) => [p.id, { ...p }]));
  const orders = new Map();
  const orderItems = [];
  const stockEvents = [];
  const idem = new Map();

  const pool = {
    async connect() {
      let snapshot = null;
      return {
        release() {},
        async query(sql, params = []) {
          if (/^BEGIN$/i.test(sql)) {
            snapshot = {
              products: new Map([...products.entries()].map(([k, v]) => [k, { ...v }])),
              orders: new Map([...orders.entries()].map(([k, v]) => [k, { ...v }])),
              orderItemsLen: orderItems.length,
              stockEventsLen: stockEvents.length,
              idem: new Map([...idem.entries()].map(([k, v]) => [k, { ...v }]))
            };
            return { rowCount: 0, rows: [] };
          }
          if (/^COMMIT$/i.test(sql)) {
            snapshot = null;
            return { rowCount: 0, rows: [] };
          }
          if (/^ROLLBACK$/i.test(sql)) {
            if (snapshot) {
              products.clear();
              for (const [k, v] of snapshot.products) products.set(k, v);
              orders.clear();
              for (const [k, v] of snapshot.orders) orders.set(k, v);
              orderItems.length = snapshot.orderItemsLen;
              stockEvents.length = snapshot.stockEventsLen;
              idem.clear();
              for (const [k, v] of snapshot.idem) idem.set(k, v);
            }
            return { rowCount: 0, rows: [] };
          }
          if (/SELECT status, response_json FROM idempotency_keys/i.test(sql)) {
            const row = idem.get(params[0]);
            return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
          }
          if (/INSERT INTO idempotency_keys/i.test(sql)) {
            idem.set(params[0], { status: "in_flight", response_json: null });
            return { rowCount: 1, rows: [] };
          }
          if (/UPDATE idempotency_keys/i.test(sql)) {
            idem.set(params[0], { status: "completed", response_json: JSON.parse(params[1]) });
            return { rowCount: 1, rows: [] };
          }
          if (/UPDATE products\s+SET stock_count = stock_count -/i.test(sql)) {
            const row = products.get(params[0]);
            if (!row || !row.is_active || row.stock_count < params[1]) return { rowCount: 0, rows: [] };
            row.stock_count -= params[1];
            return { rowCount: 1, rows: [{ id: row.id, store_id: row.store_id, stock_count: row.stock_count }] };
          }
          if (/UPDATE products\s+SET stock_count = stock_count \+/i.test(sql)) {
            const row = products.get(params[0]);
            if (!row) return { rowCount: 0, rows: [] };
            row.stock_count += params[1];
            return { rowCount: 1, rows: [{ id: row.id, store_id: row.store_id, stock_count: row.stock_count }] };
          }
          if (/SELECT id, stock_count, is_active FROM products/i.test(sql)) {
            const row = products.get(params[0]);
            return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
          }
          if (/INSERT INTO orders/i.test(sql)) {
            orders.set(params[0], { id: params[0], customer_id: params[1], status: params[3] });
            return { rowCount: 1, rows: [] };
          }
          if (/INSERT INTO order_items/i.test(sql)) {
            orderItems.push({ order_id: params[0], product_id: params[1], store_id: params[2], qty: params[4] });
            return { rowCount: 1, rows: [] };
          }
          if (/INSERT INTO stock_events/i.test(sql)) {
            stockEvents.push({ id: params[0], product_id: params[2], qty_delta: params[3] });
            return { rowCount: 1, rows: [] };
          }
          if (/UPDATE orders SET status = 'cancelled'/i.test(sql)) {
            const o = orders.get(params[0]);
            if (!o || o.status === "cancelled" || o.status === "delivered") return { rowCount: 0, rows: [] };
            o.status = "cancelled";
            return { rowCount: 1, rows: [o] };
          }
          if (/SELECT product_id, store_id, qty FROM order_items/i.test(sql)) {
            const rows = orderItems.filter((i) => i.order_id === params[0]);
            return { rowCount: rows.length, rows };
          }
          throw new Error(`Unhandled SQL in mock pool: ${sql}`);
        }
      };
    }
  };
  return { pool, products, orders, stockEvents };
}

describe("Production SQL Orders Repository", () => {
  test("creates order atomically, replays idempotency key, and restores stock on cancel", async () => {
    const fake = makeFakePool([{ id: "p1", store_id: "s1", stock_count: 3, is_active: true }]);
    const first = await createOrderAtomic({
      pool: fake.pool,
      idempotencyKey: "ord-idem-1",
      order: { id: "ORD-100", customer_id: "u1", total_paise: 59900 },
      items: [{ product_id: "p1", store_id: "s1", name: "Basmati", qty: 2, unit_amount_paise: 29950 }]
    });
    expect(first.replayed).toBe(false);
    expect(fake.products.get("p1").stock_count).toBe(1);

    const replay = await createOrderAtomic({
      pool: fake.pool,
      idempotencyKey: "ord-idem-1",
      order: { id: "ORD-100", customer_id: "u1", total_paise: 59900 },
      items: [{ product_id: "p1", store_id: "s1", name: "Basmati", qty: 2, unit_amount_paise: 29950 }]
    });
    expect(replay.replayed).toBe(true);
    expect(fake.products.get("p1").stock_count).toBe(1);

    const cancelled = await cancelOrderAndRestoreStock({ pool: fake.pool, orderId: "ORD-100", reason: "user_cancel" });
    expect(cancelled.ok).toBe(true);
    expect(fake.products.get("p1").stock_count).toBe(3);
  });

  test("rolls back stock deduction completely if a later item is out of stock", async () => {
    const fake = makeFakePool([
      { id: "p1", store_id: "s1", stock_count: 5, is_active: true },
      { id: "p2", store_id: "s1", stock_count: 0, is_active: true }
    ]);
    await expect(
      createOrderAtomic({
        pool: fake.pool,
        idempotencyKey: "ord-fail-1",
        order: { id: "ORD-101", customer_id: "u1", total_paise: 1000 },
        items: [
          { product_id: "p1", store_id: "s1", name: "Item 1", qty: 2, unit_amount_paise: 500 },
          { product_id: "p2", store_id: "s1", name: "Item 2", qty: 1, unit_amount_paise: 500 }
        ]
      })
    ).rejects.toMatchObject({ status: 409, code: "OUT_OF_STOCK" });
    expect(fake.products.get("p1").stock_count).toBe(5);
    expect(fake.orders.size).toBe(0);
  });
});

describe("Production DDL schema checks", () => {
  test("includes PostGIS, pg_trgm, non-negative stock CHECK, and durable idempotency table", () => {
    const sql = fs.readFileSync(path.join(__dirname, "..", "src", "db", "schema-production.sql"), "utf8");
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS postgis/i);
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS pg_trgm/i);
    expect(sql).toMatch(/CHECK \(stock_count >= 0\)/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS idempotency_keys/i);
  });
});

describe("Distributed API rate limiter", () => {
  beforeEach(() => resetLocalState());

  test("matches hot public routes and returns X-RateLimit headers", async () => {
    expect(matchRouteLimit("/api/catalog")).toBeTruthy();
    expect(matchRouteLimit("/api/health")).toBeNull();
    const res = await checkPublicApiLimit("/api/catalog", "203.0.113.5");
    expect(res.allowed).toBe(true);
    expect(res.headers["X-RateLimit-Limit"]).toBe("240");
  });

  test("server attaches X-RateLimit headers on /api/catalog", async () => {
    const app = require("../server");
    const res = await request(app).get("/api/catalog");
    expect(res.status).toBe(200);
    expect(res.headers["x-ratelimit-limit"]).toBe("240");
    expect(res.headers["x-ratelimit-remaining"]).toBeDefined();
  });
});
