"use strict";

/**
 * Race-condition-proof atomic inventory operations for PostgreSQL.
 * Guarantees two concurrent buyers (online, Scan & Go, or reserve) can NEVER
 * oversell the last unit of a product.
 *
 * Requires an active pg client (typically inside withTransaction()).
 */
async function deductStockAtomic(client, productId, qty) {
  const amount = Math.floor(Number(qty || 0));
  if (!productId) throw Object.assign(new Error("productId is required"), { status: 400 });
  if (amount <= 0) throw Object.assign(new Error("Quantity must be positive"), { status: 400 });

  const res = await client.query(
    `UPDATE products
        SET stock_count = stock_count - $2
      WHERE id = $1
        AND is_active = true
        AND stock_count >= $2
      RETURNING id, store_id, stock_count`,
    [String(productId), amount]
  );

  if (res.rowCount === 0) {
    const check = await client.query(
      `SELECT id, stock_count, is_active FROM products WHERE id = $1`,
      [String(productId)]
    );
    if (check.rowCount === 0) {
      throw Object.assign(new Error("Product not found"), { status: 404, code: "PRODUCT_NOT_FOUND" });
    }
    const row = check.rows[0];
    if (!row.is_active) {
      throw Object.assign(new Error("Product is no longer available"), { status: 409, code: "PRODUCT_INACTIVE" });
    }
    throw Object.assign(
      new Error(`Insufficient stock (available: ${Math.max(0, Number(row.stock_count || 0))})`),
      { status: 409, code: "OUT_OF_STOCK", available: Math.max(0, Number(row.stock_count || 0)) }
    );
  }
  return res.rows[0];
}

async function restoreStockAtomic(client, productId, qty) {
  const amount = Math.floor(Number(qty || 0));
  if (!productId || amount <= 0) return null;
  const res = await client.query(
    `UPDATE products
        SET stock_count = stock_count + $2
      WHERE id = $1
      RETURNING id, store_id, stock_count`,
    [String(productId), amount]
  );
  return res.rows[0] || null;
}

/**
 * Deducts stock for multiple items in deterministic product_id order
 * to prevent PostgreSQL deadlocks under high concurrent checkouts.
 */
async function deductCartAtomic(client, items = []) {
  const merged = new Map();
  for (const item of items) {
    const id = String(item.product_id || item.productId || item.id || "").trim();
    const qty = Math.floor(Number(item.qty || item.quantity || 0));
    if (!id || qty <= 0) continue;
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  const sortedIds = Array.from(merged.keys()).sort();
  const updated = [];
  for (const id of sortedIds) {
    updated.push(await deductStockAtomic(client, id, merged.get(id)));
  }
  return updated;
}

module.exports = { deductStockAtomic, restoreStockAtomic, deductCartAtomic };
