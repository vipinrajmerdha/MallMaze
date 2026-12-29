"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { validateImageBuffer, stripGpsExif } = require("./image-service");
const { getR2Config, putObjectToR2 } = require("./src/storage/r2");

let sharp = null;
try {
  sharp = require("sharp");
} catch {
  sharp = null;
}

const KIND_SPECS = {
  banner: { width: 2400, height: 1000, fit: "cover", quality: 82 },
  phone_banner: { width: 1080, height: 1350, fit: "cover", quality: 82 },
  logo: { width: 512, height: 512, fit: "cover", quality: 86 },
  store_photos: { width: 1600, height: 1200, fit: "inside", quality: 82, withoutEnlargement: true },
  products: { width: 1000, height: 1000, fit: "inside", quality: 82, withoutEnlargement: true }
};

function uploadsRoot(root) {
  const override = String(process.env.UPLOADS_DIR || "").trim();
  return override ? path.resolve(override) : path.join(root, "uploads");
}

function ensureUploadsDir(root) {
  const dir = uploadsRoot(root);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function parseDataUrl(dataUrl) {
  const raw = String(dataUrl || "");
  const match = raw.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 10 * 1024 * 1024) throw new Error("Image too large (max 10MB)");

  const validated = validateImageBuffer(buffer);
  return { mime: validated.mime, buffer, ext: validated.ext };
}

function safeSegment(value) {
  return String(value || "misc").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "misc";
}

async function processWithSharp(buffer, kind, fallbackMime, fallbackExt) {
  if (!sharp) {
    return { buffer: stripGpsExif(buffer), mime: fallbackMime, ext: fallbackExt };
  }
  const spec = KIND_SPECS[kind] || null;
  try {
    let pipeline = sharp(buffer).rotate();
    if (spec) {
      pipeline = pipeline.resize(spec.width, spec.height, {
        fit: spec.fit,
        position: "centre",
        withoutEnlargement: Boolean(spec.withoutEnlargement)
      });
    }
    const quality = spec?.quality || 82;
    const outBuffer = await pipeline.webp({ quality }).toBuffer();
    return { buffer: outBuffer, mime: "image/webp", ext: ".webp" };
  } catch (err) {
    throw new Error(`Image processing failed: ${err.message || "invalid image"}`);
  }
}

async function saveUpload(root, { dataUrl, originalDataUrl, storeId, productId, kind, filename }) {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error("Invalid image data");

  const safeStore = safeSegment(storeId || "general");
  const safeKind = safeSegment(kind || "products");
  const safeProd = productId ? safeSegment(productId) : null;

  const processed = await processWithSharp(parsed.buffer, safeKind, parsed.mime, parsed.ext);
  const cleanBuffer = processed.buffer;

  const uniqueId = crypto.randomBytes(6).toString("hex");
  const rawBaseName = filename ? path.basename(String(filename), path.extname(String(filename))).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) : "";
  const name = `${rawBaseName || "media"}-${Date.now()}-${uniqueId}${processed.ext}`;

  const r2 = getR2Config();
  if (r2.enabled) {
    const objectKey = safeProd
      ? `stores/${safeStore}/${safeKind}/${safeProd}/processed/${name}`
      : `stores/${safeStore}/${safeKind}/${name}`;
    const uploaded = await putObjectToR2({
      key: objectKey,
      body: cleanBuffer,
      contentType: processed.mime
    });
    return {
      url: uploaded.url,
      originalUrl: uploaded.url,
      bytes: cleanBuffer.length,
      mime: processed.mime,
      kind: safeKind,
      storage: "r2",
      compressed: Boolean(sharp)
    };
  }

  const base = ensureUploadsDir(root);
  let folder;
  let relativeBase;
  if (safeProd) {
    folder = path.join(base, "stores", safeStore, safeKind, safeProd, "processed");
    relativeBase = `/uploads/stores/${safeStore}/${safeKind}/${safeProd}/processed`;
  } else {
    folder = path.join(base, "stores", safeStore, safeKind);
    relativeBase = `/uploads/stores/${safeStore}/${safeKind}`;
  }
  fs.mkdirSync(folder, { recursive: true });

  const target = path.join(folder, name);
  fs.writeFileSync(target, cleanBuffer);
  const relative = `${relativeBase}/${name}`;

  let originalRelative = null;
  if (originalDataUrl && originalDataUrl !== dataUrl) {
    try {
      const parsedOrig = parseDataUrl(originalDataUrl);
      if (parsedOrig) {
        const origFolder = safeProd
          ? path.join(base, "stores", safeStore, safeKind, safeProd, "original")
          : path.join(base, "stores", safeStore, safeKind, "original");
        fs.mkdirSync(origFolder, { recursive: true });
        const origName = `${rawBaseName || "media"}-${Date.now()}-${uniqueId}${parsedOrig.ext}`;
        fs.writeFileSync(path.join(origFolder, origName), stripGpsExif(parsedOrig.buffer));
        originalRelative = safeProd
          ? `/uploads/stores/${safeStore}/${safeKind}/${safeProd}/original/${origName}`
          : `/uploads/stores/${safeStore}/${safeKind}/original/${origName}`;
      }
    } catch {
      // ignore original save errors
    }
  }

  return {
    url: relative,
    originalUrl: originalRelative || relative,
    bytes: cleanBuffer.length,
    mime: processed.mime,
    kind: safeKind,
    compressed: Boolean(sharp)
  };
}

function uploadStaticTarget(root, urlPath) {
  if (!urlPath.startsWith("/uploads/")) return null;
  const subPath = urlPath.slice("/uploads/".length);
  const rootDir = uploadsRoot(root);
  const target = path.resolve(rootDir, subPath);
  if (!target.startsWith(rootDir)) return null;
  return fs.existsSync(target) && !fs.statSync(target).isDirectory() ? target : null;
}

module.exports = { saveUpload, uploadStaticTarget, ensureUploadsDir, parseDataUrl, uploadsRoot, KIND_SPECS };
