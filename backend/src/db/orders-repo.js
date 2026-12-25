"use strict";

const crypto = require("crypto");
const { withTransaction } = require("./pool");
const { deductCartAtomic, restoreStockAtomic } = require("./inventory");

/**
 * Multi-instance ACID PostgreSQL repository for high-scale orders & reservations.
 * Zero app_state JSONB rewrites, zero global in-process locks, safe across 20+ replicas.
 */
async function createOrderAtomic({
  pool,
  idempotencyKey,
  order,
  items
}) {
  if (!order || !order.id || !order.customer_id) {
    throw Object.assign(new Error("order.id and order.customer_id are required"), { status: 400 });
  }
  const lineItems = Array.isArray(items) ? items : [];
  if (!lineItems.length) {
    throw Object.assign(new Error("Order must contain at least one item"), { status: 400 });
  }

  return withTransaction(async (client) => {
    // 1. Check durable idempotency table inside the same ACID transaction
    if (idempotencyKey) {
      const existing = await client.query(
        `SELECT status, response_json FROM idempotency_keys WHERE key = $1 FOR UPDATE`,
        [String(idempotencyKey)]
      );
      if (existing.rowCount > 0 && existing.rows[0].status === "completed") {
        return { replayed: true, order: existing.rows[0].response_json };
      }
      await client.query(
        `INSERT INTO idempotency_keys (key, status)
         VALUES ($1, 'in_flight')
         ON CONFLICT (key) DO UPDATE SET status = 'in_flight'`,
        [String(idempotencyKey)]
      );
    }

    // 2. Atomically deduct stock for every item in sorted product_id order (deadlock-free)
    const stockUpdates = await deductCartAtomic(client, lineItems);

    // 3. Insert order header
    await client.query(
      `INSERT INTO orders (
         id, customer_id, source, status, payment_status,
         razorpay_order_id, subtotal_paise, platform_fee_paise,
         delivery_fee_paise, tax_paise, total_paise, delivery_json
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
      [
        order.id,
        order.customer_id,
        order.source || "online_delivery",
        order.status || "pending_payment",
        order.payment_status || "pending",
        order.razorpay_order_id || null,
        Math.round(Number(order.subtotal_paise || 0)),
        Math.round(Number(order.platform_fee_paise || 0)),
        Math.round(Number(order.delivery_fee_paise || 0)),
        Math.round(Number(order.tax_paise || 0)),
        Math.round(Number(order.total_paise || 0)),
        JSON.stringify(order.delivery || null)
      ]
    );

    // 4. Insert line items & immutable stock ledger events
    for (const item of lineItems) {
      const qty = Math.floor(Number(item.qty || item.quantity || 1));
      const unitPaise = Math.round(Number(item.unit_amount_paise || item.unitAmountPaise || 0));
      const productId = String(item.product_id || item.productId || item.id || "");
      const storeId = String(item.store_id || item.storeId || "");
      await client.query(
        `INSERT INTO order_items (order_id, product_id, store_id, name, qty, unit_amount_paise, line_total_paise)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [order.id, productId, storeId, String(item.name || "Item"), qty, unitPaise, unitPaise * qty]
      );
    }

    for (const su of stockUpdates) {
      const qtySold = lineItems
        .filter((it) => String(it.product_id || it.productId || it.id || "") === String(su.id))
        .reduce((sum, it) => sum + Math.floor(Number(it.qty || it.quantity || 1)), 0);
      await client.query(
        `INSERT INTO stock_events (id, store_id, product_id, event_type, qty_delta, stock_after, reason)
         VALUES ($1,$2,$3,'order_hold',$4,$5,$6)`,
        [
          `stock-ord-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
          su.store_id,
          su.id,
          -qtySold,
          su.stock_count,
          `Order ${order.id}`
        ]
      );
    }

    const result = { ...order, items: lineItems, stock_updates: stockUpdates };
    if (idempotencyKey) {
      await client.query(
        `UPDATE idempotency_keys SET status = 'completed', response_json = $2::jsonb WHERE key = $1`,
        [String(idempotencyKey), JSON.stringify(result)]
      );
    }
    return { replayed: false, order: result };
  }, { pool });
}

async function cancelOrderAndRestoreStock({ pool, orderId, reason = "cancelled" }) {
  return withTransaction(async (client) => {
    const orderRes = await client.query(
      `UPDATE orders SET status = 'cancelled'
        WHERE id = $1 AND status NOT IN ('cancelled', 'delivered')
        RETURNING id, customer_id, status`,
      [String(orderId)]
    );
    if (orderRes.rowCount === 0) {
      throw Object.assign(new Error("Order cannot be cancelled"), { status: 409 });
    }
    const itemsRes = await client.query(
      `SELECT product_id, store_id, qty FROM order_items WHERE order_id = $1`,
      [String(orderId)]
    );
    const restored = [];
    for (const it of itemsRes.rows) {
      const updated = await restoreStockAtomic(client, it.product_id, it.qty);
      if (updated) {
        restored.push(updated);
        await client.query(
          `INSERT INTO stock_events (id, store_id, product_id, event_type, qty_delta, stock_after, reason)
           VALUES ($1,$2,$3,'order_cancel_restore',$4,$5,$6)`,
          [
            `stock-rst-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
            it.store_id,
            it.product_id,
            it.qty,
            updated.stock_count,
            reason
          ]
        );
      }
    }
    return { ok: true, order: orderRes.rows[0], restored };
  }, { pool });
}

module.exports = { createOrderAtomic, cancelOrderAndRestoreStock };
