"use strict";

const https = require("https");
const { URL } = require("url");
const { log } = require("./logger");

/**
 * Zero-dependency Sentry error reporter using Sentry's Store/Envelope API.
 * Set SENTRY_DSN in Render / GCP Secret Manager to receive instant crash & 500 alerts.
 */
function parseSentryDsn(dsn = process.env.SENTRY_DSN) {
  const raw = String(dsn || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const publicKey = u.username;
    const projectId = u.pathname.replace(/^\/+/, "");
    if (!publicKey || !projectId) return null;
    return {
      dsn: raw,
      publicKey,
      projectId,
      storeUrl: `${u.protocol}//${u.host}/api/${projectId}/store/`
    };
  } catch {
    return null;
  }
}

function captureException(err, context = {}) {
  const parsed = parseSentryDsn();
  if (!parsed) return Promise.resolve({ sent: false, reason: "not_configured" });

  const errorObj = err instanceof Error ? err : new Error(String(err || "Unknown error"));
  const payload = JSON.stringify({
    event_id: require("crypto").randomBytes(16).toString("hex"),
    timestamp: Math.floor(Date.now() / 1000),
    platform: "node",
    level: "error",
    server_name: process.env.RENDER_SERVICE_NAME || "mallmaze-api",
    environment: process.env.NODE_ENV || "production",
    exception: {
      values: [
        {
          type: errorObj.name || "Error",
          value: errorObj.message || "Error",
          stacktrace: {
            frames: String(errorObj.stack || "")
              .split("\n")
              .slice(1, 12)
              .map((line) => ({ filename: line.trim() }))
          }
        }
      ]
    },
    extra: context
  });

  return new Promise((resolve) => {
    const req = https.request(
      parsed.storeUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
          "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=mallmaze-node/1.0, sentry_key=${parsed.publicKey}`
        },
        timeout: 4000
      },
      (res) => {
        res.resume();
        resolve({ sent: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ sent: false, reason: "timeout" });
    });
    req.on("error", (e) => {
      log("warn", "sentry_send_failed", { message: e.message });
      resolve({ sent: false, reason: e.message });
    });
    req.write(payload);
    req.end();
  });
}

module.exports = { parseSentryDsn, captureException };
