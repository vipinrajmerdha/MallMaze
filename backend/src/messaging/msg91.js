"use strict";

const https = require("https");

/**
 * MSG91 production adapter for Indian DLT SMS OTP & WhatsApp order alerts.
 * Claim 6 months free on T-Hub Outpost, then configure:
 *   MSG91_AUTH_KEY
 *   MSG91_TEMPLATE_ID
 *   MSG91_SENDER_ID      (optional, defaults to MLLMZE)
 */
function getMsg91Config() {
  const authKey = String(process.env.MSG91_AUTH_KEY || "").trim();
  const templateId = String(process.env.MSG91_TEMPLATE_ID || "").trim();
  const senderId = String(process.env.MSG91_SENDER_ID || "MLLMZE").trim();
  return {
    enabled: Boolean(authKey && templateId),
    authKey,
    templateId,
    senderId
  };
}

function normalizeIndianMobile(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits;
}

function buildOtpPayload({ phone, otp, templateId, senderId }) {
  return {
    template_id: templateId,
    short_url: "0",
    sender: senderId || "MLLMZE",
    recipients: [
      {
        mobiles: normalizeIndianMobile(phone),
        otp: String(otp || ""),
        var: String(otp || "")
      }
    ]
  };
}

function sendMsg91Otp({ phone, otp }) {
  const cfg = getMsg91Config();
  if (!cfg.enabled) {
    return Promise.reject(new Error("MSG91 is not configured (set MSG91_AUTH_KEY and MSG91_TEMPLATE_ID)"));
  }
  const body = JSON.stringify(buildOtpPayload({
    phone,
    otp,
    templateId: cfg.templateId,
    senderId: cfg.senderId
  }));

  return new Promise((resolve, reject) => {
    const req = https.request(
      "https://control.msg91.com/api/v5/flow/",
      {
        method: "POST",
        headers: {
          authkey: cfg.authKey,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: 10_000
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ ok: true, provider: "msg91", status: res.statusCode, response: text.slice(0, 200) });
          } else {
            reject(new Error(`MSG91 HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("MSG91 request timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

module.exports = { getMsg91Config, normalizeIndianMobile, buildOtpPayload, sendMsg91Otp };
