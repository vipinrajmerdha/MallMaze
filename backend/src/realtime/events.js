"use strict";

const { EventEmitter } = require("events");

/**
 * Real-time event bus for live Swiggy/Zomato-style order tracking
 * and instant Scan & Go / store inventory updates over Server-Sent Events (SSE).
 */
const bus = new EventEmitter();
bus.setMaxListeners(1000);

function emitOrderEvent(customerId, payload) {
  if (!customerId) return;
  bus.emit(`order:${String(customerId)}`, {
    type: "order_updated",
    at: new Date().toISOString(),
    ...payload
  });
}

function emitStoreEvent(storeId, payload) {
  if (!storeId) return;
  bus.emit(`store:${String(storeId)}`, {
    type: "store_updated",
    at: new Date().toISOString(),
    ...payload
  });
}

function subscribeUserOrders(customerId, onEvent) {
  const channel = `order:${String(customerId)}`;
  bus.on(channel, onEvent);
  return () => bus.off(channel, onEvent);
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
