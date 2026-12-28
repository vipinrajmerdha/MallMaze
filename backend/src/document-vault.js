"use strict";

const crypto = require("crypto");

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

function keyFromSecret(secret) {
  const value = String(secret || "");
  if (value.length < 32) throw new Error("BUSINESS_DOC_ENCRYPTION_KEY must contain at least 32 characters");
  return crypto.createHash("sha256").update(value).digest();
}

function encryptDocument({ dataUrl, name, encryptionSecret }) {
  const match = String(dataUrl || "").match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error("Invalid document data");
  const mime = match[1].toLowerCase();
  if (!ALLOWED_TYPES.has(mime)) throw new Error("Only PDF, JPEG, PNG, and WebP documents are accepted");
  const plain = Buffer.from(match[2], "base64");
  if (!plain.length || plain.length > MAX_DOCUMENT_BYTES) throw new Error("Each document must be 5 MB or smaller");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFromSecret(encryptionSecret), iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return {
    id: `doc-${crypto.randomBytes(12).toString("hex")}`,
    // eslint-disable-next-line no-control-regex
    name: String(name || "business-document").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 120),
    mime,
    size: plain.length,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: encrypted.toString("base64"),
    uploaded_at: new Date().toISOString()
  };
}

function decryptDocument(document, encryptionSecret) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFromSecret(encryptionSecret), Buffer.from(document.iv, "base64"));
  decipher.setAuthTag(Buffer.from(document.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(document.ciphertext, "base64")), decipher.final()]);
}

module.exports = { encryptDocument, decryptDocument, MAX_DOCUMENT_BYTES, ALLOWED_TYPES };
