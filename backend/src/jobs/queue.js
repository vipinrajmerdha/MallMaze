"use strict";

const { log } = require("../observability/logger");

/**
 * Lightweight retry-capable background job queue with exponential backoff.
 * Keeps slow external calls (emails, SMS/WhatsApp, Shiprocket, reconciliation)
 * off user-facing checkout API latency.
 *
 * Swap transport to BullMQ/SQS when running separate worker containers.
 */
function createJobQueue({ maxRetries = 3, baseDelayMs = 200 } = {}) {
  const stats = { enqueued: 0, succeeded: 0, failed: 0, retried: 0 };

  function enqueue(name, handler, payload = {}) {
    stats.enqueued += 1;
    let attempt = 0;

    const run = async () => {
      attempt += 1;
      try {
        await handler(payload);
        stats.succeeded += 1;
      } catch (err) {
        if (attempt <= maxRetries) {
          stats.retried += 1;
          const delay = baseDelayMs * Math.pow(2, attempt - 1);
          log("warn", "job_retry", { job: name, attempt, delay_ms: delay, message: err.message });
          setTimeout(run, delay).unref?.();
        } else {
          stats.failed += 1;
          log("error", "job_failed", { job: name, attempts: attempt, message: err.message });
        }
      }
    };

    setImmediate(run);
    return { queued: true, job: name };
  }

  return { enqueue, getStats: () => ({ ...stats }) };
}

const defaultQueue = createJobQueue();

module.exports = { createJobQueue, defaultQueue };
