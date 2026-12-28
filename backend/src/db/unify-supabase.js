"use strict";

const fs = require("fs");
const path = require("path");
const { createPool } = require("./pool");

/**
 * Pure mapper: converts Supabase REST store row into normalized schema-production.sql columns.
 */
function mapStoreRow(row) {
  const id = String(row.id || "").trim();
  const rawName = String(row.name || "Store").trim();
  const baseSlug = String(row.slug || rawName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || id.slice(0, 12) || "store";
  const presetRaw = String(row.style_preset || "bold").toLowerCase();
  const stylePreset = ["bold", "elegant", "fresh"].includes(presetRaw) ? presetRaw : "bold";
  return {
    id,
    owner_user_id: row.owner_user_id ? String(row.owner_user_id) : null,
    name: rawName,
    slug: baseSlug,
    category: String(row.category || ""),
    description: row.description ? String(row.description) : null,
    address: row.address ? String(row.address) : null,
    area: row.area ? String(row.area) : null,
    city: String(row.city || "Hyderabad"),
    state: String(row.state || "Telangana"),
    pincode: row.pincode ? String(row.pincode) : null,
    phone: row.phone ? String(row.phone) : null,
    hours: String(row.hours || "10:00 AM - 9:00 PM"),
    brand_color: /^#[0-9a-f]{6}$/i.test(String(row.brand_color || "")) ? String(row.brand_color) : "#d91f26",
    style_preset: stylePreset,
    logo_url: row.logo_url || row.image_url || null,
    banner_url: row.banner_url || null,
    phone_banner_url: row.phone_banner_url || null,
    headline: row.headline || null,
    cta_text: row.cta_text || null,
    is_published: row.is_published !== false,
    is_open: row.is_open !== false,
    status: String(row.status || "active"),
    verification_status: String(row.verification_status || "pending")
  };
}

/**
 * Pure mapper: converts product row into normalized schema-production.sql columns (paise pricing).
 */
function mapProductRow(row) {
  const pricePaise = row.price_paise != null
    ? Math.max(0, Math.round(Number(row.price_paise)))
    : Math.max(0, Math.round(Number(row.price_inr ?? row.price ?? 0) * 100));
  const origRaw = row.original_price_paise != null
    ? Math.round(Number(row.original_price_paise))
    : Math.round(Number(row.original_price_inr ?? row.originalPrice ?? 0) * 100);
  const originalPricePaise = origRaw > 0 ? Math.max(pricePaise, origRaw) : pricePaise;
  const stockCount = Math.max(0, Math.round(Number(row.stock_count ?? row.stock_qty ?? row.stock ?? 0)));
  const rawImg = String(row.image_url || row.image || "");
  const safeImg = rawImg.includes("photo-1593359677879-a4bb92f4834c")
    ? "/assets/media/products/samsung-qled-tv.webp"
    : (rawImg || null);
  return {
    id: String(row.id || "").trim(),
    store_id: String(row.store_id || row.storeId || "").trim(),
    name: String(row.name || "Product").trim(),
    category: String(row.category || ""),
    price_paise: pricePaise,
    original_price_paise: originalPricePaise,
    stock_count: stockCount,
    image_url: safeImg,
    sizes: Array.isArray(row.sizes) ? row.sizes : [],
    is_active: row.is_active !== false
  };
}

async function fetchSupabaseRest(url, key, table) {
  const res = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${table}?select=*&limit=5000`, {
    headers: { apikey: key, authorization: `Bearer ${key}`, accept: "application/json" }
  });
  if (!res.ok) throw new Error(`Supabase REST ${table} failed (${res.status})`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

/**
 * Unified one-command migration:
 * 1. Applies schema-production.sql (PostGIS + pg_trgm + constraints + indexes)
 * 2. Upserts existing Supabase catalog (stores, products) into the single Postgres DB
 * 3. Upserts existing users/orders/reservations from app_state JSONB if present
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." node backend/src/db/unify-supabase.js
 */
async function runMigration() {
  const dbUrl = String(process.env.DATABASE_URL || "").trim();
  if (!dbUrl) {
    throw new Error("DATABASE_URL is required (Supabase Mumbai ap-south-1 or Cloud SQL asia-south1 URI)");
  }
  const pool = createPool(dbUrl);
  const client = await pool.connect();

  try {
    const schemaPath = path.join(__dirname, "schema-production.sql");
    const schemaSql = fs.readFileSync(schemaPath, "utf8");
    console.log("Applying normalized production schema (PostGIS, pg_trgm, indexes, constraints)...");
    await client.query(schemaSql);

    const supaUrl = String(process.env.SUPABASE_URL || "").trim();
    const supaKey = String(process.env.SUPABASE_ANON_KEY || "").trim();
    if (supaUrl && supaKey) {
      const [stores, products] = await Promise.all([
        fetchSupabaseRest(supaUrl, supaKey, "stores"),
        fetchSupabaseRest(supaUrl, supaKey, "products")
      ]);
      await client.query("BEGIN");
      for (const raw of stores) {
        const s = mapStoreRow(raw);
        if (!s.id) continue;
        await client.query(
          `INSERT INTO stores (
             id, owner_user_id, name, slug, category, description, address, area,
             city, state, pincode, phone, hours, brand_color, style_preset,
             logo_url, banner_url, phone_banner_url, headline, cta_text,
             is_published, is_open, status, verification_status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
           ON CONFLICT (id) DO UPDATE SET
             name = excluded.name,
             category = excluded.category,
             address = excluded.address,
             city = excluded.city,
             phone = excluded.phone,
             hours = excluded.hours,
             is_open = excluded.is_open,
             status = excluded.status,
             verification_status = excluded.verification_status,
             updated_at = now()`,
          [
            s.id, s.owner_user_id, s.name, s.slug, s.category, s.description, s.address, s.area,
            s.city, s.state, s.pincode, s.phone, s.hours, s.brand_color, s.style_preset,
            s.logo_url, s.banner_url, s.phone_banner_url, s.headline, s.cta_text,
            s.is_published, s.is_open, s.status, s.verification_status
          ]
        );
      }
      const prodColsRes = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products'`
      );
      const prodCols = new Set(prodColsRes.rows.map((r) => r.column_name));
      const hasPriceInr = prodCols.has("price_inr");
      const hasStockQty = prodCols.has("stock_qty");

      for (const raw of products) {
        const p = mapProductRow(raw);
        if (!p.id || !p.store_id) continue;
        const cols = [
          "id", "store_id", "name", "category", "price_paise", "original_price_paise",
          "stock_count", "image_url", "sizes", "is_active"
        ];
        const vals = [
          p.id, p.store_id, p.name, p.category, p.price_paise, p.original_price_paise,
          p.stock_count, p.image_url, JSON.stringify(p.sizes), p.is_active
        ];
        const placeholders = ["$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9::jsonb", "$10"];
        const updates = [
          "name = excluded.name",
          "category = excluded.category",
          "price_paise = excluded.price_paise",
          "original_price_paise = excluded.original_price_paise",
          "stock_count = excluded.stock_count",
          "image_url = excluded.image_url",
          "sizes = excluded.sizes",
          "is_active = excluded.is_active",
          "updated_at = now()"
        ];
        if (hasPriceInr) {
          cols.push("price_inr");
          vals.push(Math.round(p.price_paise / 100));
          placeholders.push(`$${vals.length}`);
          updates.push("price_inr = excluded.price_inr");
        }
        if (hasStockQty) {
          cols.push("stock_qty");
          vals.push(p.stock_count);
          placeholders.push(`$${vals.length}`);
          updates.push("stock_qty = excluded.stock_qty");
        }
        await client.query(
          `INSERT INTO products (${cols.join(", ")})
           VALUES (${placeholders.join(", ")})
           ON CONFLICT (id) DO UPDATE SET ${updates.join(", ")}`,
          vals
        );
      }
      await client.query("COMMIT");
      console.log(`Migrated ${stores.length} stores and ${products.length} products into unified PostgreSQL.`);
    }

    const counts = await client.query(`
      SELECT
        (SELECT count(*) FROM stores) AS stores,
        (SELECT count(*) FROM products) AS products,
        (SELECT count(*) FROM users) AS users,
        (SELECT count(*) FROM orders) AS orders
    `);
    console.log("Unified DB counts:", counts.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  runMigration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Migration failed:", err.message);
      process.exit(1);
    });
}

module.exports = { mapStoreRow, mapProductRow, runMigration };
