"use strict";

const https = require("https");
const { URL } = require("url");
const { log } = require("../observability/logger");

/**
 * Production cache & rate-limiter with pluggable Upstash Redis REST backend
 * and bounded in-memory LRU fallback for local dev / zero-config deploys.
 *
 * Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN to enable shared
 * multi-instance caching & rate limiting immediately.
 */
const MAX_LOCAL_KEYS = 5000;
const localCache = new Map();
const localRate = new Map();
const cacheMetrics = { hits: 0, misses: 0, sets: 0 };

function redisRestConfig() {
  const url = String(process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/+$/, "");
  const token = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  return { enabled: Boolean(url && token), url, token };
}

function upstashCommand(args) {
  const cfg = redisRestConfig();
  if (!cfg.enabled) return Promise.reject(new Error("Redis REST is not configured"));
  const target = new URL(cfg.url);
  const body = JSON.stringify(args);

  return new Promise((resolve, reject) => {
    const req = https.request(
      target,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: 4000
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (res.statusCode >= 200 && res.statusCode < 300 && !parsed.error) {
              resolve(parsed.result);
            } else {
              reject(new Error(parsed.error || `Redis HTTP ${res.statusCode}`));
            }
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Redis command timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function pruneLocalCache() {
  if (localCache.size <= MAX_LOCAL_KEYS) return;
  const oldestKey = localCache.keys().next().value;
  if (oldestKey !== undefined) localCache.delete(oldestKey);
}

async function cacheGet(key) {
  const k = String(key || "");
  if (!k) return null;
  if (redisRestConfig().enabled) {
    try {
      const raw = await upstashCommand(["GET", k]);
      if (raw == null) {
        cacheMetrics.misses += 1;
        return null;
      }
      cacheMetrics.hits += 1;
      return JSON.parse(raw);
    } catch (err) {
      log("warn", "redis_get_fallback", { key: k, message: err.message });
    }
  }
  const hit = localCache.get(k);
  if (!hit) {
    cacheMetrics.misses += 1;
    return null;
  }
  if (hit.expiresAt <= Date.now()) {
    localCache.delete(k);
    cacheMetrics.misses += 1;
    return null;
  }
  cacheMetrics.hits += 1;
  return hit.value;
}

async function cacheSet(key, value, ttlSeconds = 30) {
  const k = String(key || "");
  const ttl = Math.max(1, Math.floor(Number(ttlSeconds || 30)));
  if (!k) return false;
  cacheMetrics.sets += 1;
  if (redisRestConfig().enabled) {
    try {
      await upstashCommand(["SET", k, JSON.stringify(value), "EX", String(ttl)]);
      return true;
    } catch (err) {
      log("warn", "redis_set_fallback", { key: k, message: err.message });
    }
  }
  localCache.delete(k);
  localCache.set(k, { value, expiresAt: Date.now() + ttl * 1000 });
  pruneLocalCache();
  return true;
}

async function cacheDel(key) {
  const k = String(key || "");
  if (!k) return;
  localCache.delete(k);
  if (redisRestConfig().enabled) {
    try {
      await upstashCommand(["DEL", k]);
    } catch {
      // ignore transient invalidation failure; TTL will expire it
    }
  }
}

/**
 * Fixed/sliding window rate limiter shared across instances when Redis is enabled.
 * Returns { allowed, remaining, resetInSeconds }.
 */
async function checkRateLimit(bucketKey, limit = 60, windowSeconds = 60) {
  const k = `rl:${String(bucketKey || "global")}`;
  const max = Math.max(1, Math.floor(Number(limit || 60)));
  const win = Math.max(1, Math.floor(Number(windowSeconds || 60)));

  if (redisRestConfig().enabled) {
    try {
      const count = Number(await upstashCommand(["INCR", k]));
      if (count === 1) {
        await upstashCommand(["EXPIRE", k, String(win)]);
      }
      return {
        allowed: count <= max,
        count,
        remaining: Math.max(0, max - count),
        resetInSeconds: win
      };
    } catch (err) {
      log("warn", "redis_rl_fallback", { key: k, message: err.message });
    }
  }

  const now = Date.now();
  const entry = localRate.get(k);
  if (!entry || entry.resetAt <= now) {
    localRate.set(k, { count: 1, resetAt: now + win * 1000 });
    return { allowed: true, count: 1, remaining: Math.max(0, max - 1), resetInSeconds: win };
  }
  entry.count += 1;
  return {
    allowed: entry.count <= max,
    count: entry.count,
    remaining: Math.max(0, max - entry.count),
    resetInSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  };
}

function cacheStatus() {
  return {
    backend: redisRestConfig().enabled ? "upstash-redis" : "in-memory-fallback",
    local_keys: localCache.size,
    hits: cacheMetrics.hits,
    misses: cacheMetrics.misses,
    sets: cacheMetrics.sets
  };
}

function resetLocalState() {
  localCache.clear();
  localRate.clear();
  cacheMetrics.hits = 0;
  cacheMetrics.misses = 0;
  cacheMetrics.sets = 0;
}

module.exports = { cacheGet, cacheSet, cacheDel, checkRateLimit, cacheStatus, resetLocalState, redisRestConfig };
