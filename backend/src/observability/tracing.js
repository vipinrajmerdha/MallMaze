"use strict";

const crypto = require("crypto");

/**
 * Lightweight OpenTelemetry-compatible W3C Trace Context (traceparent)
 * and rolling p50/p95/p99 API latency histogram tracker.
 */
const MAX_SAMPLES = 500;
const samples = [];
let totalRequests = 0;
let totalErrors = 0;

function parseOrCreateTraceparent(headerValue) {
  const raw = String(headerValue || "").trim();
  const match = raw.match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i);
  const traceId = match ? match[1].toLowerCase() : crypto.randomBytes(16).toString("hex");
  const parentSpanId = match ? match[2].toLowerCase() : "";
  const spanId = crypto.randomBytes(8).toString("hex");
  const flags = match ? match[3].toLowerCase() : "01";
  return {
    traceId,
    parentSpanId,
    spanId,
    traceparent: `00-${traceId}-${spanId}-${flags}`
  };
}

function recordLatency(durationMs, statusCode) {
  const ms = Math.max(0, Number(durationMs || 0));
  totalRequests += 1;
  if (Number(statusCode || 200) >= 500) totalErrors += 1;
  samples.push(ms);
  if (samples.length > MAX_SAMPLES) samples.shift();
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

function getLatencySnapshot() {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    total_requests: totalRequests,
    error_5xx: totalErrors,
    error_rate: totalRequests ? Math.round((totalErrors / totalRequests) * 10000) / 10000 : 0,
    window_samples: sorted.length,
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95),
    p99_ms: percentile(sorted, 99)
  };
}

function resetTracingMetrics() {
  samples.length = 0;
  totalRequests = 0;
  totalErrors = 0;
}

module.exports = {
  parseOrCreateTraceparent,
  recordLatency,
  getLatencySnapshot,
  resetTracingMetrics
};
