"use strict";

const request = require("supertest");
const { smartSearchClassify } = require("../marketplace");
const { emitOrderEvent, subscribeUserOrders } = require("../src/realtime/events");

describe("Typo-tolerant smart search", () => {
  const catalog = {
    products: [
      { id: "p1", name: 'Samsung 65" QLED TV', category: "Electronics", price_inr: 89999, stock_qty: 10, store_name: "Raj Electronics" },
      { id: "p2", name: "Organic Basmati Rice 5kg", category: "Grocery", price_inr: 599, stock_qty: 25, store_name: "Balaji Super Bazaar" },
      { id: "p3", name: "Embroidered Silk Saree", category: "Fashion", price_inr: 3499, stock_qty: 8, store_name: "Trendy Threads" }
    ]
  };

  test("matches products even with typos in query", () => {
    const tvRes = smartSearchClassify(catalog, "samsng");
    expect(tvRes.picks[0].name).toMatch(/Samsung/i);

    const riceRes = smartSearchClassify(catalog, "basmatti");
    expect(riceRes.picks[0].name).toMatch(/Basmati/i);
  });
});

describe("Real-time order event bus", () => {
  test("delivers order updates to subscribed customer and unsubscribes cleanly", () => {
    const received = [];
    const unsub = subscribeUserOrders("user_42", (ev) => received.push(ev));
    emitOrderEvent("user_42", { order_id: "ORD-1", status: "out_for_delivery" });
    emitOrderEvent("other_user", { order_id: "ORD-2", status: "paid" });
    unsub();
    emitOrderEvent("user_42", { order_id: "ORD-3", status: "delivered" });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      type: "order_updated",
      order_id: "ORD-1",
      status: "out_for_delivery"
    });
  });
});

describe("Request ID header & SSE auth gate", () => {
  let app;
  beforeAll(() => {
    app = require("../server");
  });

  test("attaches X-Request-Id header to responses", async () => {
    const res = await request(app).get("/api/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBeTruthy();
  });

  test("GET /api/orders/stream requires authentication", async () => {
    const res = await request(app).get("/api/orders/stream");
    expect(res.status).toBe(401);
  });
});
