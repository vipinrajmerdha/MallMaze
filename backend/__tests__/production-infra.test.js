"use strict";

const { signPutRequest, encodeS3Key } = require("../src/storage/r2");
const { deductStockAtomic, restoreStockAtomic, deductCartAtomic } = require("../src/db/inventory");

describe("Cloudflare R2 SigV4 signer", () => {
  test("encodes object keys safely and produces AWS4-HMAC-SHA256 Authorization header", () => {
    expect(encodeS3Key("/stores/a b/logo.webp")).toBe("stores/a%20b/logo.webp");
    const signed = signPutRequest({
      endpoint: "https://example.r2.cloudflarestorage.com",
      bucket: "mallmaze-media",
      key: "stores/raj-electronics/banner/hero.webp",
      contentType: "image/webp",
      body: Buffer.from("webp-bytes"),
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key"
    });
    expect(signed.url.href).toBe(
      "https://example.r2.cloudflarestorage.com/mallmaze-media/stores/raj-electronics/banner/hero.webp"
    );
    expect(signed.headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access-key\//);
    expect(signed.headers["Cache-Control"]).toBe("public, max-age=31536000, immutable");
  });
});

describe("Atomic PostgreSQL inventory layer", () => {
  function mockClient(rowsMap) {
    const order = [];
    return {
      order,
      async query(sql, params) {
        if (/UPDATE products\s+SET stock_count = stock_count -/i.test(sql)) {
          const [id, qty] = params;
          order.push(id);
          const row = rowsMap.get(id);
          if (!row || !row.is_active || row.stock_count < qty) {
            return { rowCount: 0, rows: [] };
          }
          row.stock_count -= qty;
          return { rowCount: 1, rows: [{ id, store_id: row.store_id, stock_count: row.stock_count }] };
        }
        if (/UPDATE products\s+SET stock_count = stock_count \+/i.test(sql)) {
          const [id, qty] = params;
          const row = rowsMap.get(id);
          if (!row) return { rowCount: 0, rows: [] };
          row.stock_count += qty;
          return { rowCount: 1, rows: [{ id, store_id: row.store_id, stock_count: row.stock_count }] };
        }
        if (/SELECT id, stock_count, is_active FROM products/i.test(sql)) {
          const [id] = params;
          const row = rowsMap.get(id);
          return row ? { rowCount: 1, rows: [row] } : { rowCount: 0, rows: [] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      }
    };
  }

  test("prevents concurrent oversell of the last unit", async () => {
    const rows = new Map([["p1", { id: "p1", store_id: "s1", stock_count: 1, is_active: true }]]);
    const client = mockClient(rows);
    const first = await deductStockAtomic(client, "p1", 1);
    expect(first.stock_count).toBe(0);
    await expect(deductStockAtomic(client, "p1", 1)).rejects.toMatchObject({
      status: 409,
      code: "OUT_OF_STOCK",
      available: 0
    });
  });

  test("restores stock cleanly on cancel/refund", async () => {
    const rows = new Map([["p1", { id: "p1", store_id: "s1", stock_count: 0, is_active: true }]]);
    const client = mockClient(rows);
    const restored = await restoreStockAtomic(client, "p1", 2);
    expect(restored.stock_count).toBe(2);
  });

  test("deducts multi-item carts in deterministic sorted product_id order to prevent deadlocks", async () => {
    const rows = new Map([
      ["p-a", { id: "p-a", store_id: "s1", stock_count: 5, is_active: true }],
      ["p-z", { id: "p-z", store_id: "s1", stock_count: 5, is_active: true }]
    ]);
    const client = mockClient(rows);
    await deductCartAtomic(client, [
      { id: "p-z", qty: 1 },
      { id: "p-a", qty: 2 },
      { id: "p-z", qty: 1 }
    ]);
    expect(client.order).toEqual(["p-a", "p-z"]);
    expect(rows.get("p-a").stock_count).toBe(3);
    expect(rows.get("p-z").stock_count).toBe(3);
  });
});
