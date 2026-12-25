"use strict";

const { EventEmitter } = require("events");
const { cacheGet, cacheSet, redisRestConfig } = require("../cache/redis");

/**
 * Multi-instance real-time event bus for live Swiggy/Zomato-style order tracking
 * and instant Scan & Go / store inventory updates over Server-Sent Events (SSE).
 *
 * - Single-instance: instant in-process EventEmitter delivery (0ms).
 * - Multi-instance (Cloud Run / Kubernetes): mirrors latest event into Redis/Upstash
 *   so subscribers connected to any other API replica receive updates cleanly.
 */
const bus = new EventEmitter();
bus.setMaxListeners(2000);

function emitOrderEvent(customerId, payload) {
  if (!customerId) return;
  const event = {
    type: "order_updated",
    event_id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...payload
  };
  bus.emit(`order:${String(customerId)}`, event);
  if (redisRestConfig().enabled) {
    cacheSet(`sse:order:${String(customerId)}`, event, 120).catch(() => {});
  }
}

function emitStoreEvent(storeId, payload) {
  if (!storeId) return;
  const event = {
    type: "store_updated",
    event_id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    ...payload
  };
  bus.emit(`store:${String(storeId)}`, event);
  if (redisRestConfig().enabled) {
    cacheSet(`sse:store:${String(storeId)}`, event, 120).catch(() => {});
  }
}

function subscribeUserOrders(customerId, onEvent) {
  const uid = String(customerId);
  const channel = `order:${uid}`;
  const seen = new Set();

  const deliver = (event) => {
    if (event?.event_id) {
      if (seen.has(event.event_id)) return;
      seen.add(event.event_id);
      if (seen.size > 200) seen.clear();
    }
    onEvent(event);
  };

  bus.on(channel, deliver);

  // Cross-instance Redis bridge (only active when UPSTASH_REDIS_REST_URL is configured)
  let poller = null;
  if (redisRestConfig().enabled) {
    poller = setInterval(async () => {
      try {
        const latest = await cacheGet(`sse:order:${uid}`);
        if (latest && latest.event_id && !seen.has(latest.event_id)) {
          deliver(latest);
        }
      } catch {
        // transient redis error; next tick retries
      }
    }, 3000);
    poller.unref?.();
  }

  return () => {
    bus.off(channel, deliver);
    if (poller) clearInterval(poller);
  };
}

function subscribeStoreEvents(storeId, onEvent) {
  const channel = `store:${String(storeId)}`;
  bus.on(channel, onEvent);
  return () => bus.off(channel, onEvent);
}

module.exports = {
  emitOrderEvent,
  emitStoreEvent,
  subscribeUserOrders,
  subscribeStoreEvents
};
