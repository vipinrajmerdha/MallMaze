"use strict";

const { log } = require("../observability/logger");

/**
 * Circuit Breaker pattern for external dependencies (Razorpay, Shiprocket, MSG91, Supabase).
 * Prevents cascading timeouts: when a dependency fails repeatedly, fast-fails
 * requests during cooldown and probes recovery cleanly in HALF_OPEN state.
 */
class CircuitBreaker {
  constructor(name, { failureThreshold = 5, resetTimeoutMs = 30_000 } = {}) {
    this.name = String(name || "external");
    this.failureThreshold = Math.max(1, Number(failureThreshold || 5));
    this.resetTimeoutMs = Math.max(10, Number(resetTimeoutMs || 30_000));
    this.state = "CLOSED"; // CLOSED | OPEN | HALF_OPEN
    this.failures = 0;
    this.lastFailureAt = 0;
    this.stats = { calls: 0, successes: 0, failures: 0, rejected: 0 };
  }

  canExecute() {
    if (this.state === "CLOSED") return true;
    if (this.state === "OPEN") {
      if (Date.now() - this.lastFailureAt >= this.resetTimeoutMs) {
        this.state = "HALF_OPEN";
        return true;
      }
      return false;
    }
    return true; // HALF_OPEN allows probe
  }

  async execute(fn) {
    this.stats.calls += 1;
    if (!this.canExecute()) {
      this.stats.rejected += 1;
      const err = new Error(`Circuit breaker OPEN for ${this.name}`);
      err.code = "CIRCUIT_OPEN";
      err.status = 503;
      throw err;
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure(err);
      throw err;
    }
  }

  onSuccess() {
    this.stats.successes += 1;
    if (this.state !== "CLOSED") {
      log("info", "circuit_closed", { breaker: this.name });
    }
    this.state = "CLOSED";
    this.failures = 0;
  }

  onFailure(err) {
    this.stats.failures += 1;
    this.failures += 1;
    this.lastFailureAt = Date.now();
    if (this.failures >= this.failureThreshold || this.state === "HALF_OPEN") {
      if (this.state !== "OPEN") {
        log("warn", "circuit_opened", { breaker: this.name, failures: this.failures, message: err?.message });
      }
      this.state = "OPEN";
    }
  }

  snapshot() {
    return {
      name: this.name,
      state: this.state,
      failures: this.failures,
      ...this.stats
    };
  }
}

module.exports = { CircuitBreaker };
