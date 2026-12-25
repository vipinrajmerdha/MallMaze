"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "dist-pages");
const MAX_BYTES = 24 * 1024 * 1024; // Stay safely under Cloudflare Pages 25 MiB per-file limit

function copyFile(src, relDest) {
  const stat = fs.statSync(src);
  if (stat.size > MAX_BYTES) {
    console.log(`SKIP (>24MB, proxied via Pages Function): ${relDest} (${(stat.size / 1048576).toFixed(2)} MB)`);
    return 0;
  }
  const dest = path.join(OUT, relDest);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return 1;
}

function copyDir(srcDir, relBase) {
  if (!fs.existsSync(srcDir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const rel = path.posix.join(relBase, entry.name);
    if (entry.isDirectory()) count += copyDir(src, rel);
    else if (entry.isFile()) count += copyFile(src, rel);
  }
  return count;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

let copied = 0;
for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith(".html")) {
    copied += copyFile(path.join(ROOT, entry.name), entry.name);
  }
}

for (const name of ["service-worker.js", "manifest.webmanifest", "robots.txt", "sitemap.xml", "_redirects", "_headers"]) {
  const src = path.join(ROOT, name);
  if (fs.existsSync(src)) copied += copyFile(src, name);
}

copied += copyDir(path.join(ROOT, "assets"), "assets");
copied += copyDir(path.join(ROOT, "data"), "data");

console.log(`Cloudflare Pages bundle ready: ${copied} files in ${OUT}`);
