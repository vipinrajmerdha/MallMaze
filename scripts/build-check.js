const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const requiredFiles = [
  "index.html",
  "shop.html",
  "signin.html",
  "products.html",
  "login.html",
  "cart.html",
  "assets/js/config.js",
  "assets/js/api-client.js",
  "assets/js/runtime-guard.js",
  "assets/js/product-reviews.js",
  "assets/css/product-reviews.css",
  "backend/migrations/005_product_reviews.sql",
  "backend/migrations/006_store_verification_views.sql",
  "assets/js/main.js",
  "assets/js/landing-page.js",
  "assets/css/landing-page.css",
  "assets/css/signin-page.css",
  "backend/server.js",
  "scripts/static-server.js"
];

function fail(message) {
  console.error(`Build check failed: ${message}`);
  process.exitCode = 1;
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

for (const file of requiredFiles) {
  if (!fs.existsSync(path.join(root, file))) fail(`Missing ${file}`);
}

for (const file of ["assets/js/config.js", "assets/js/api-client.js", "assets/js/runtime-guard.js", "assets/js/product-reviews.js", "assets/js/main.js", "backend/server.js", "scripts/static-server.js", "scripts/dev.js"]) {
  if (!fs.existsSync(path.join(root, file))) continue;
  try {
    new Function(read(file));
  } catch (error) {
    fail(`${file} has a JavaScript parse error: ${error.message}`);
  }
}

const htmlFiles = fs.readdirSync(root).filter((name) => name.endsWith(".html"));
for (const file of htmlFiles) {
  const html = read(file);
  const activeHtml = html.replace(/<!--[\s\S]*?-->/g, '');

  if (!activeHtml.includes('assets/js/api-client.js') && !["offline.html", "sw-reset.html", "login.html"].includes(file)) {
    fail(`${file} is missing active assets/js/api-client.js`);
  }
  if (!activeHtml.includes('favicon.ico')) {
    fail(`${file} is missing favicon link`);
  }
  if (!activeHtml.includes('name="description"') && !activeHtml.includes("name='description'")) {
    fail(`${file} is missing meta description`);
  }

  // Supabase Auth and PostgreSQL enabled as standard auth stack
  const inlineScripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .map((match) => ({ attrs: match[1] || "", body: match[2] || "" }))
    .filter((script) => script.body.trim())
    .filter((script) => !/type=["']application\/ld\+json["']/i.test(script.attrs));
  for (const script of inlineScripts) {
    try {
      new Function(script.body);
    } catch (error) {
      fail(`${file} has an inline script parse error: ${error.message}`);
    }
  }
}

if (!process.exitCode) {
  console.log(`Build check passed: ${htmlFiles.length} HTML files and ${requiredFiles.length} required assets verified with favicons and metadata.`);
}
