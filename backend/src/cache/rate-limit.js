"use strict";

const { checkRateLimit: distributedCheck } = require("../cache/redis");

/**
 * Shared edge-style API rate limiter for hot public endpoints.
 * Uses Upstash Redis automatically when configured, falling back cleanly
 * to bounded in-memory sliding windows for local dev.
 */
const ROUTE_LIMITS = [
  { prefix: "/api/auth/otp/request", limit: 15, windowSec: 300 },
  { prefix: "/api/auth/password/login", limit: 30, windowSec: 300 },
  { prefix: "/api/auth/google", limit: 30, windowSec: 300 },
  { prefix: "/api/auth/register", limit: 15, windowSec: 300 },
  { prefix: "/api/product-reviews", limit: 40, windowSec: 60 },
  { prefix: "/api/search/smart", limit: 120, windowSec: 60 },
  { prefix: "/api/catalog", limit: 240, windowSec: 60 },
  { prefix: "/api/stores/by-slug", limit: 240, windowSec: 60 }
];

function matchRouteLimit(pathname) {
  return ROUTE_LIMITS.find((rule) => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)) || null;
}

async function checkPublicApiLimit(pathname, ipAddress) {
  const rule = matchRouteLimit(pathname);
  if (!rule) return { allowed: true, headers: {} };
  const bucket = `${rule.prefix}:${String(ipAddress || "unknown").slice(0, 64)}`;
  const res = await distributedCheck(bucket, rule.limit, rule.windowSec);
  return {
    allowed: res.allowed,
    retryAfter: res.resetInSeconds,
    headers: {
      "X-RateLimit-Limit": String(rule.limit),
      "X-RateLimit-Remaining": String(res.remaining),
      "X-RateLimit-Reset": String(res.resetInSeconds)
    }
  };
}

module.exports = { checkPublicApiLimit, matchRouteLimit, ROUTE_LIMITS };
