"use strict";

const { cacheGet, cacheSet } = require("../cache/redis");

/**
 * Ensures retried checkout / payment / webhook requests with the same
 * Idempotency-Key never execute twice (prevents double charges & duplicate orders).
 */
async function runIdempotent(key, fn, ttlSeconds = 3600) {
  const cleanKey = String(key || "").trim();
  if (!cleanKey) {
    return { replayed: false, result: await fn() };
  }

  const cacheKey = `idem:${cleanKey}`;
  const existing = await cacheGet(cacheKey);
  if (existing && existing.done) {
    return { replayed: true, result: existing.result };
  }
  if (existing && existing.in_flight) {
    const err = new Error("A request with this Idempotency-Key is already in progress");
    err.status = 409;
    err.code = "IDEMPOTENCY_IN_FLIGHT";
    throw err;
  }

  await cacheSet(cacheKey, { in_flight: true, started_at: Date.now() }, 60);
  try {
    const result = await fn();
    await cacheSet(cacheKey, { done: true, result, completed_at: Date.now() }, ttlSeconds);
    return { replayed: false, result };
  } catch (err) {
    await cacheSet(cacheKey, { failed: true, at: Date.now() }, 5);
    throw err;
  }
}

module.exports = { runIdempotent };
