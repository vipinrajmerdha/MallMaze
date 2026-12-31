"use strict";

const sharp = require("sharp");
const { validateImageBuffer } = require("./image-service");

const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const COMMONS_IMAGE_HOST = "upload.wikimedia.org";
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const searchCache = new Map();

function cleanMetadata(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

function safeLicenseUrl(value) {
  try {
    const url = new URL(cleanMetadata(value));
    if (!["http:", "https:"].includes(url.protocol) || !["creativecommons.org", "www.creativecommons.org"].includes(url.hostname)) return "";
    url.protocol = "https:";
    return url.toString().slice(0, 500);
  } catch {
    return "";
  }
}

function reusableLicense(info) {
  const metadata = info?.extmetadata || {};
  const name = cleanMetadata(metadata.LicenseShortName?.value || metadata.License?.value);
  const normalized = name.toLowerCase();
  if (/\bcc0\b|creative commons zero|public domain mark|public domain dedication/.test(normalized)) {
    return { name: name || "CC0 / Public Domain", url: safeLicenseUrl(metadata.LicenseUrl?.value), requiresAttribution: false };
  }
  if (/\bpublic domain\b/.test(normalized)) {
    return { name: name || "Public Domain", url: safeLicenseUrl(metadata.LicenseUrl?.value), requiresAttribution: false };
  }
  return null;
}

function imageMimeAllowed(info) {
  return ["image/jpeg", "image/png", "image/webp"].includes(String(info?.mime || "").toLowerCase());
}

function imageCandidate(page) {
  const info = page?.imageinfo?.[0];
  const license = reusableLicense(info);
  if (!info || !license || !imageMimeAllowed(info) || !info.thumburl || !info.descriptionurl) return null;
  try {
    const preview = new URL(info.thumburl);
    const sourcePage = new URL(info.descriptionurl);
    if (preview.protocol !== "https:" || ![COMMONS_IMAGE_HOST, "thumb.wikimedia.org"].includes(preview.hostname)) return null;
    if (sourcePage.protocol !== "https:" || sourcePage.hostname !== "commons.wikimedia.org") return null;
  } catch {
    return null;
  }
  return {
    title: String(page.title || "").slice(0, 240),
    preview_url: info.thumburl,
    source_page_url: info.descriptionurl,
    creator: cleanMetadata(info.extmetadata?.Artist?.value || info.extmetadata?.Credit?.value),
    license: license.name,
    license_url: license.url,
    requires_attribution: license.requiresAttribution,
    mime: String(info.mime).toLowerCase()
  };
}

async function commonsQuery(params) {
  const url = new URL(COMMONS_API);
  Object.entries({ action: "query", format: "json", formatversion: "2", ...params }).forEach(([key, value]) => {
    url.searchParams.set(key, String(value));
  });
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      accept: "application/json",
      "user-agent": "MallMaze/1.0 (public-domain product image search; https://mallmaze-h0nr.onrender.com/)"
    }
  });
  if (!response.ok) {
    const error = new Error("Wikimedia Commons image search is unavailable right now.");
    error.status = 502;
    throw error;
  }
  const data = await response.json();
  if (data?.error) {
    const busy = data.error.code === "cirrussearch-too-busy-error";
    const error = new Error(busy
      ? "Wikimedia image search is busy. Wait a moment and try again."
      : "Wikimedia Commons could not complete this image search.");
    error.status = busy ? 503 : 502;
    throw error;
  }
  return data;
}

async function searchReusableImages(query, limit = 8) {
  const searchText = String(query || "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
  if (searchText.length < 2) {
    const error = new Error("Enter a product name or model to search.");
    error.status = 400;
    throw error;
  }
  const cacheKey = searchText.toLocaleLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.matches;
  if (cached) searchCache.delete(cacheKey);
  const data = await commonsQuery({
    generator: "search",
    gsrsearch: searchText,
    gsrnamespace: "6",
    gsrlimit: "18",
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "480"
  });
  const pages = Array.isArray(data?.query?.pages) ? data.query.pages : [];
  const matches = pages.map(imageCandidate).filter(Boolean).slice(0, Math.max(1, Math.min(8, Number(limit) || 8)));
  if (searchCache.size >= 100) searchCache.delete(searchCache.keys().next().value);
  searchCache.set(cacheKey, { matches, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS });
  return matches;
}

async function downloadCommonsImage(title) {
  const safeTitle = String(title || "").trim().slice(0, 240);
  if (!/^File:/i.test(safeTitle)) {
    const error = new Error("Choose an image from the search results first.");
    error.status = 400;
    throw error;
  }
  const data = await commonsQuery({
    titles: safeTitle,
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "1800"
  });
  const page = (Array.isArray(data?.query?.pages) ? data.query.pages : [])[0];
  const info = page?.imageinfo?.[0];
  const license = reusableLicense(info);
  if (!info || !license || !imageMimeAllowed(info) || !info.url || !info.descriptionurl) {
    const error = new Error("This file is no longer available with a supported reuse license. Search for another image.");
    error.status = 422;
    throw error;
  }

  let sourceUrl;
  try { sourceUrl = new URL(info.url); } catch {
    const error = new Error("The image source could not be verified.");
    error.status = 422;
    throw error;
  }
  if (sourceUrl.protocol !== "https:" || sourceUrl.hostname !== COMMONS_IMAGE_HOST) {
    const error = new Error("This image source is not an approved Commons file.");
    error.status = 422;
    throw error;
  }

  const response = await fetch(sourceUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: "image/jpeg,image/png,image/webp", "user-agent": "MallMaze/1.0 product image import" }
  });
  if (!response.ok || !response.body) {
    const error = new Error("The selected Commons image could not be downloaded.");
    error.status = 502;
    throw error;
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_SOURCE_BYTES) {
    const error = new Error("This source image is too large to import. Choose another file.");
    error.status = 413;
    throw error;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SOURCE_BYTES) {
        await reader.cancel();
        const error = new Error("This source image is too large to import. Choose another file.");
        error.status = 413;
        throw error;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  const input = Buffer.concat(chunks, total);
  validateImageBuffer(input, MAX_SOURCE_BYTES);
  const output = await sharp(input, { failOn: "error", limitInputPixels: 48_000_000 })
    .rotate()
    .resize(1800, 1800, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 86, effort: 4 })
    .toBuffer();
  const creator = cleanMetadata(info.extmetadata?.Artist?.value || info.extmetadata?.Credit?.value);
  return {
    buffer: output,
    mime: "image/webp",
    attribution: {
      source_name: "Wikimedia Commons",
      source_title: String(page.title || safeTitle).slice(0, 240),
      source_page_url: info.descriptionurl,
      creator,
      license: license.name,
      license_url: license.url,
      requires_attribution: license.requiresAttribution
    }
  };
}

module.exports = { searchReusableImages, downloadCommonsImage };
