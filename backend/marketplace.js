"use strict";

const COLORS = ["blue", "black", "white", "red", "green", "navy", "grey", "gray", "brown", "beige", "pink", "yellow", "orange", "purple", "maroon", "cream", "tan"];
const SIZES = ["xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl", "28", "30", "32", "34", "36", "38", "40", "42", "7", "8", "9", "10", "11", "12"];
const FITS = ["slim", "regular", "relaxed", "oversized", "tailored", "athletic"];

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function editDistanceAtMost(a, b, maxDist = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const curr = [i];
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[lb];
}

function fuzzyMatchToken(queryToken, hayTokens) {
  if (!queryToken || queryToken.length < 3) return false;
  const maxDist = queryToken.length >= 6 ? 2 : 1;
  return hayTokens.some((ht) => ht.startsWith(queryToken) || editDistanceAtMost(queryToken, ht, maxDist) <= maxDist);
}

function parseSearchIntent(query) {
  const tokens = tokenize(query);
  const intent = { raw: String(query || "").trim(), tokens, color: "", size: "", fit: "", category: "" };
  for (const t of tokens) {
    if (!intent.color && COLORS.includes(t)) intent.color = t;
    if (!intent.size && SIZES.includes(t)) intent.size = t.toUpperCase();
    if (!intent.fit && FITS.includes(t)) intent.fit = t;
  }
  const joined = tokens.join(" ");
  if (joined.includes("blazer") || joined.includes("jacket")) intent.category = "blazer";
  else if (joined.includes("shirt")) intent.category = "shirt";
  else if (joined.includes("shoe") || joined.includes("sneaker")) intent.category = "footwear";
  else if (joined.includes("gym") || joined.includes("dumbbell") || joined.includes("equipment")) intent.category = "gym";
  return intent;
}

function productAttrs(product) {
  const name = String(product.name || "").toLowerCase();
  const color = String(product.color || product.attributes?.color || "").toLowerCase()
    || COLORS.find((c) => name.includes(c)) || "";
  const size = String(product.size || product.attributes?.size || "").toUpperCase()
    || (Array.isArray(product.variants) ? String(product.variants[0] || "") : "")
    || (Array.isArray(product.sizes) ? String(product.sizes[0] || "") : "");
  const fit = String(product.fit || product.attributes?.fit || "").toLowerCase()
    || FITS.find((f) => name.includes(f)) || "regular";
  const quality = Math.min(100, Math.max(0, Number(product.quality_score ?? product.qualityScore ?? (Number(product.rating || 0) * 20))));
  return { color, size, fit, quality };
}

function matchScore(product, intent) {
  const hay = `${product.name} ${product.category} ${product.store_name || product.storeName || ""}`.toLowerCase();
  const hayTokens = tokenize(hay);
  const attrs = productAttrs(product);
  let score = 0;
  const reasons = [];

  for (const t of intent.tokens) {
    if (hay.includes(t)) {
      score += 12;
    } else if (fuzzyMatchToken(t, hayTokens)) {
      score += 8;
    }
  }

  if (intent.color) {
    if (attrs.color === intent.color || hay.includes(intent.color)) {
      score += 28;
      reasons.push(`Color match: ${intent.color}`);
    } else score -= 18;
  }

  if (intent.size) {
    const sizes = [attrs.size, ...(Array.isArray(product.variants) ? product.variants : []), ...(Array.isArray(product.sizes) ? product.sizes : [])]
      .map((s) => String(s).toUpperCase());
    if (sizes.includes(intent.size)) {
      score += 22;
      reasons.push(`Size ${intent.size} available`);
    } else if (sizes.length) score -= 8;
  }

  if (intent.fit && (attrs.fit === intent.fit || hay.includes(intent.fit))) {
    score += 14;
    reasons.push(`Fit: ${intent.fit}`);
  }

  const price = Number(product.price_inr ?? product.price ?? 0);
  const rating = Number(product.rating || 0);
  const stock = Math.max(0, Number(product.stock_qty ?? product.stockCount ?? product.stock ?? 0));
  const discount = Math.max(0, Number(product.original_price_inr ?? product.originalPrice ?? price) - price);

  score += Math.min(18, rating * 3.5);
  score += Math.min(12, discount / 400);
  score += Math.min(10, stock / 3);
  score += Math.min(15, attrs.quality / 7);

  if (stock <= 0) score -= 40;

  return {
    score,
    reasons,
    attrs,
    breakdown: {
      price_score: Math.max(0, 100 - Math.min(100, Math.round(price / 500))),
      quality_score: attrs.quality,
      fit_score: intent.fit && attrs.fit === intent.fit ? 92 : attrs.fit === "regular" ? 78 : 70,
      size_score: intent.size && [attrs.size, ...(product.variants || [])].map(String).map((s) => s.toUpperCase()).includes(intent.size) ? 95 : 72,
      rating,
      stock
    }
  };
}

function smartSearchClassify(catalog, query, options = {}) {
  const limit = Math.max(4, Math.min(8, Number(options.limit || 6)));
  const city = String(options.city || "").trim().toLowerCase();
  const intent = parseSearchIntent(query);
  const stores = Array.isArray(catalog.stores) ? catalog.stores : [];
  const storeById = new Map(stores.map((s) => [String(s.id), s]));

  let products = (Array.isArray(catalog.products) ? catalog.products : [])
    .filter((p) => p.is_active !== false);

  if (city) {
    products = products.filter((p) => {
      const store = storeById.get(String(p.store_id || p.storeId || ""));
      const loc = `${store?.city || ""} ${store?.address || ""} ${p.city || ""}`.toLowerCase();
      return loc.includes(city);
    });
  }

  let scored = products.map((product) => {
    const store = storeById.get(String(product.store_id || product.storeId || ""));
    const enriched = {
      ...product,
      store_name: product.store_name || product.storeName || store?.name || "Local Store",
      city: store?.city || product.city || ""
    };
    const result = matchScore(enriched, intent);
    return { product: enriched, ...result };
  }).filter((row) => row.score > 0);

  if (intent.category === "blazer") {
    scored = scored.filter((row) => String(row.product.name || "").toLowerCase().includes("blazer"));
  } else if (intent.category === "footwear") {
    scored = scored.filter((row) => /shoe|sneaker|footwear|boot/i.test(String(row.product.name || "")));
  } else if (intent.category === "gym") {
    scored = scored.filter((row) => /gym|dumbbell|treadmill|equipment|yoga/i.test(String(row.product.name || "")));
  }

  scored.sort((a, b) => b.score - a.score);

  const pool = scored.slice(0, Math.max(limit + 2, 8));
  const filtered = [];
  const seenStore = new Set();

  for (const row of pool) {
    const sid = String(row.product.store_id || row.product.storeId || "");
    if (seenStore.has(sid) && filtered.length >= 2) continue;
    filtered.push(row);
    seenStore.add(sid);
    if (filtered.length >= limit) break;
  }

  const final = filtered.length >= 4 ? filtered.slice(0, Math.min(limit, filtered.length)) : pool.slice(0, limit);

  return {
    query: intent.raw,
    intent,
    total_found: scored.length,
    picks: final.map((row, idx) => ({
      rank: idx + 1,
      product_id: row.product.id,
      name: row.product.name,
      store_name: row.product.store_name,
      price_inr: Number(row.product.price_inr ?? row.product.price ?? 0),
      image_url: row.product.image_url || row.product.image || "",
      score: Math.round(row.score),
      reasons: row.reasons.slice(0, 4),
      breakdown: row.breakdown,
      attrs: row.attrs,
      badge: idx === 0 ? "Best overall" : idx === 1 ? "Best value" : idx === 2 ? "Best fit" : "Good option"
    }))
  };
}

function storeAnalytics(db, storeId) {
  const orders = (db.orders || []).filter((o) => (o.items || []).some((it) => String(it.store_id) === String(storeId)));
  const reservations = (db.reservations || []).filter((r) => String(r.store_id) === String(storeId));
  const products = (db.products || []).filter((p) => String(p.store_id) === String(storeId));

  let revenuePaise = 0;
  let cogsPaise = 0;
  const productSales = new Map();

  for (const o of orders) {
    for (const it of o.items || []) {
      if (String(it.store_id) !== String(storeId)) continue;
      const key = String(it.product_id || it.name);
      const qty = Math.max(1, Number(it.qty || 1));
      productSales.set(key, (productSales.get(key) || 0) + qty);

      const lineTotalPaise = Number(it.line_total_paise || (Number(it.price_inr || 0) * 100 * qty));
      revenuePaise += lineTotalPaise;

      const prod = products.find((p) => String(p.id) === key);
      const costPaise = Number(it.cost_price_paise || (Number(prod?.cost_price_inr ?? Math.round(Number(prod?.price_inr || 0) * 0.65)) * 100));
      cogsPaise += costPaise * qty;
    }
  }

  const revenueInr = Math.round(revenuePaise / 100);
  const cogsInr = Math.round(cogsPaise / 100);
  const grossProfitInr = revenueInr - cogsInr;
  const profitMarginPct = revenueInr > 0 ? Math.round((grossProfitInr / revenueInr) * 100) : 0;

  let totalRetailValueInr = 0;
  let totalCostValueInr = 0;
  let inStockCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;

  const productPnlList = products.map((p) => {
    const sellingPrice = Math.max(0, Number(p.price_inr || p.price || 0));
    const costPrice = Math.max(0, Number(p.cost_price_inr ?? p.cost_price ?? Math.round(sellingPrice * 0.65)));
    const stockQty = Math.max(0, Number(p.stock_qty ?? p.stockCount ?? 0));
    const qtySold = productSales.get(String(p.id)) || 0;

    totalRetailValueInr += stockQty * sellingPrice;
    totalCostValueInr += stockQty * costPrice;

    if (stockQty <= 0) outOfStockCount++;
    else if (stockQty <= 3) lowStockCount++;
    else inStockCount++;

    const unitProfit = sellingPrice - costPrice;
    const marginPct = sellingPrice > 0 ? Math.round((unitProfit / sellingPrice) * 100) : 0;
    const prodRevenue = qtySold * sellingPrice;
    const prodCogs = qtySold * costPrice;
    const prodTotalProfit = qtySold * unitProfit;

    return {
      id: p.id,
      name: p.name,
      category: p.category || "General",
      stock_qty: stockQty,
      selling_price_inr: sellingPrice,
      cost_price_inr: costPrice,
      unit_profit_inr: unitProfit,
      margin_pct: marginPct,
      qty_sold: qtySold,
      revenue_inr: prodRevenue,
      cogs_inr: prodCogs,
      total_profit_inr: prodTotalProfit,
      is_loss: costPrice > sellingPrice
    };
  });

  const potentialProfitInr = totalRetailValueInr - totalCostValueInr;

  const topProducts = [...productSales.entries()]
    .map(([id, qty]) => {
      const p = products.find((x) => String(x.id) === id);
      return { product_id: id, name: p?.name || id, qty_sold: qty, price_inr: Number(p?.price_inr || 0) };
    })
    .sort((a, b) => b.qty_sold - a.qty_sold)
    .slice(0, 8);

  return {
    store_id: storeId,
    product_count: products.length,
    active_products: products.filter((p) => p.is_active !== false).length,
    order_count: orders.length,
    reservation_count: reservations.length,
    revenue_inr: revenueInr,
    cogs_inr: cogsInr,
    gross_profit_inr: grossProfitInr,
    profit_margin_pct: profitMarginPct,
    inventory_valuation: {
      total_retail_value_inr: totalRetailValueInr,
      total_cost_value_inr: totalCostValueInr,
      potential_profit_inr: potentialProfitInr
    },
    stock_summary: {
      in_stock_count: inStockCount,
      low_stock_count: lowStockCount,
      out_of_stock_count: outOfStockCount
    },
    product_pnl_list: productPnlList,
    top_products: topProducts,
    low_stock: products.filter((p) => Number(p.stock_qty || 0) > 0 && Number(p.stock_qty || 0) <= 3).slice(0, 10)
  };
}

module.exports = {
  parseSearchIntent,
  smartSearchClassify,
  storeAnalytics,
  productAttrs,
  COLORS,
  SIZES
};
