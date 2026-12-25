"use strict";

const crypto = require("crypto");
const https = require("https");
const { URL } = require("url");

/**
 * Zero-dependency S3-compatible Cloudflare R2 uploader using AWS Signature V4.
 * Configured via environment variables:
 *   R2_ACCOUNT_ID          (or full R2_ENDPOINT like https://<id>.r2.cloudflarestorage.com)
 *   R2_BUCKET              (e.g. mallmaze-media)
 *   R2_ACCESS_KEY_ID
 *   R2_SECRET_ACCESS_KEY
 *   R2_PUBLIC_URL          (e.g. https://media.mallmaze.in or https://pub-xxx.r2.dev)
 */
function getR2Config() {
  const bucket = String(process.env.R2_BUCKET || "").trim();
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const publicUrl = String(process.env.R2_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  const accountId = String(process.env.R2_ACCOUNT_ID || "").trim();
  const endpointRaw = String(process.env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "")).trim().replace(/\/+$/, "");
  const enabled = Boolean(bucket && accessKeyId && secretAccessKey && endpointRaw && publicUrl);
  return { enabled, bucket, accessKeyId, secretAccessKey, endpoint: endpointRaw, publicUrl };
}

function hmac(key, str, enc) {
  return crypto.createHmac("sha256", key).update(str, "utf8").digest(enc);
}

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function encodeS3Key(key) {
  return String(key || "")
    .replace(/^\/+/, "")
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function signPutRequest({ endpoint, bucket, key, contentType, body, accessKeyId, secretAccessKey }) {
  const url = new URL(`${endpoint}/${bucket}/${encodeS3Key(key)}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = "auto";
  const service = "s3";
  const payloadHash = sha256Hex(body);
  const host = url.host;

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    "PUT",
    url.pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join("\n");

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign, "hex");

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      Host: host,
      "Content-Type": contentType,
      "Content-Length": body.length,
      "Cache-Control": "public, max-age=31536000, immutable",
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization
    }
  };
}

function putObjectToR2({ key, body, contentType }) {
  const cfg = getR2Config();
  if (!cfg.enabled) {
    return Promise.reject(new Error("Cloudflare R2 is not configured"));
  }
  const signed = signPutRequest({
    endpoint: cfg.endpoint,
    bucket: cfg.bucket,
    key,
    contentType: contentType || "application/octet-stream",
    body,
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey
  });

  return new Promise((resolve, reject) => {
    const req = https.request(
      signed.url,
      { method: "PUT", headers: signed.headers, timeout: 15000 },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const cleanKey = String(key).replace(/^\/+/, "");
            resolve({
              key: cleanKey,
              url: `${cfg.publicUrl}/${cleanKey}`,
              etag: String(res.headers.etag || "").replace(/"/g, ""),
              status: res.statusCode
            });
          } else {
            const detail = Buffer.concat(chunks).toString("utf8").slice(0, 300);
            reject(new Error(`R2 upload failed (HTTP ${res.statusCode}): ${detail}`));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("R2 upload timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

module.exports = { getR2Config, putObjectToR2, encodeS3Key, signPutRequest };
