-- MallMaze Production Scale Schema (PostgreSQL 15+ / Cloud SQL / Supabase)
-- Designed for lakhs of users: normalized tables, strict constraints,
-- partial/composite indexes, PostGIS geo discovery, and trigram fuzzy search.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Core Identity & Auth
CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  email text UNIQUE,
  phone text UNIQUE,
  password_hash text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'shop', 'rider', 'admin')),
  token_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'user',
  channel text NOT NULL DEFAULT 'otp',
  user_agent text,
  revoked_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id, expires_at) WHERE revoked_at IS NULL;

-- 2. Stores & Branded Storefronts
CREATE TABLE IF NOT EXISTS stores (
  id text PRIMARY KEY,
  owner_user_id text REFERENCES users(id),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  category text,
  description text,
  address text,
  area text,
  city text NOT NULL DEFAULT 'Hyderabad',
  state text NOT NULL DEFAULT 'Telangana',
  pincode text,
  location geography(Point, 4326),
  phone text,
  hours text DEFAULT '10:00 AM - 9:00 PM',
  brand_color text DEFAULT '#d91f26',
  style_preset text DEFAULT 'bold' CHECK (style_preset IN ('bold', 'elegant', 'fresh')),
  logo_url text,
  banner_url text,
  phone_banner_url text,
  headline text,
  cta_text text,
  offers_delivery boolean NOT NULL DEFAULT true,
  offers_reserve boolean NOT NULL DEFAULT true,
  offers_scan_go boolean NOT NULL DEFAULT true,
  show_hours boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT true,
  is_open boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'active',
  verification_status text NOT NULL DEFAULT 'pending',
  payout_account_ref text,
  payout_status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Backfill columns when upgrading an existing Supabase stores table
ALTER TABLE stores ADD COLUMN IF NOT EXISTS owner_user_id text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS slug text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS address text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS area text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Hyderabad';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'Telangana';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS pincode text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS location geography(Point, 4326);
ALTER TABLE stores ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS hours text DEFAULT '10:00 AM - 9:00 PM';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS brand_color text DEFAULT '#d91f26';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS style_preset text DEFAULT 'bold';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS logo_url text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS banner_url text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS phone_banner_url text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS headline text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS cta_text text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS offers_delivery boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS offers_reserve boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS offers_scan_go boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS show_hours boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS is_open boolean NOT NULL DEFAULT true;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'pending';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS payout_account_ref text;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS payout_status text NOT NULL DEFAULT 'pending';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_stores_city_status ON stores(city, status, verification_status) WHERE is_published = true;
CREATE INDEX IF NOT EXISTS idx_stores_geo ON stores USING GIST(location);
CREATE INDEX IF NOT EXISTS idx_stores_name_trgm ON stores USING GIN(name gin_trgm_ops);

-- 3. Products & Atomic Inventory
CREATE TABLE IF NOT EXISTS products (
  id text PRIMARY KEY,
  store_id text NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL DEFAULT '',
  price_paise integer NOT NULL CHECK (price_paise >= 0),
  original_price_paise integer CHECK (original_price_paise >= 0),
  stock_count integer NOT NULL DEFAULT 0 CHECK (stock_count >= 0),
  image_url text,
  sizes jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Backfill columns when upgrading an existing Supabase products table
ALTER TABLE products ADD COLUMN IF NOT EXISTS store_id text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN IF NOT EXISTS price_paise integer NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS original_price_paise integer;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_count integer NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url text;
ALTER TABLE products ADD COLUMN IF NOT EXISTS sizes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_products_store_active ON products(store_id, category) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_products_price ON products(price_paise) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING GIN(name gin_trgm_ops);

-- 4. Durable Idempotency Keys (multi-instance safe)
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('in_flight', 'completed', 'failed')),
  response_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

-- 5. Orders & Line Items
CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES users(id),
  source text NOT NULL DEFAULT 'online_delivery',
  status text NOT NULL DEFAULT 'pending_payment',
  payment_status text NOT NULL DEFAULT 'pending',
  razorpay_order_id text UNIQUE,
  razorpay_payment_id text,
  subtotal_paise integer NOT NULL DEFAULT 0,
  platform_fee_paise integer NOT NULL DEFAULT 0,
  delivery_fee_paise integer NOT NULL DEFAULT 0,
  tax_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL DEFAULT 0,
  delivery_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
-- Backfill columns when upgrading an existing Supabase orders table
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'online_delivery';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending_payment';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS razorpay_order_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS razorpay_payment_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal_paise integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS platform_fee_paise integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_fee_paise integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_paise integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_paise integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_json jsonb;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id bigserial PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id text REFERENCES products(id),
  store_id text NOT NULL REFERENCES stores(id),
  name text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  unit_amount_paise integer NOT NULL CHECK (unit_amount_paise >= 0),
  line_total_paise integer NOT NULL CHECK (line_total_paise >= 0)
);
-- Backfill columns when upgrading an existing Supabase order_items table
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS order_id text;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS product_id text;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS store_id text;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS qty integer NOT NULL DEFAULT 1;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS unit_amount_paise integer NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS line_total_paise integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_store ON order_items(store_id);

-- 6. Reservations & Immutable Stock Ledger
CREATE TABLE IF NOT EXISTS reservations (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES users(id),
  store_id text NOT NULL REFERENCES stores(id),
  product_id text NOT NULL REFERENCES products(id),
  qty integer NOT NULL CHECK (qty > 0),
  total_paise integer NOT NULL CHECK (total_paise >= 0),
  token_paise integer NOT NULL CHECK (token_paise >= 0),
  otp_code text NOT NULL,
  status text NOT NULL DEFAULT 'ready_for_pickup',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
-- Backfill columns when upgrading an existing Supabase reservations table
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS customer_id text;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS store_id text;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS product_id text;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS qty integer NOT NULL DEFAULT 1;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS total_paise integer NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS token_paise integer NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS otp_code text NOT NULL DEFAULT '';
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ready_for_pickup';
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_reservations_customer ON reservations(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reservations_store_status ON reservations(store_id, status);

CREATE TABLE IF NOT EXISTS stock_events (
  id text PRIMARY KEY,
  store_id text NOT NULL,
  product_id text NOT NULL,
  event_type text NOT NULL,
  qty_delta integer NOT NULL,
  stock_after integer NOT NULL CHECK (stock_after >= 0),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Backfill columns when upgrading an existing Supabase stock_events table
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS store_id text;
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS product_id text;
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'adjustment';
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS qty_delta integer NOT NULL DEFAULT 0;
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS stock_after integer NOT NULL DEFAULT 0;
ALTER TABLE stock_events ADD COLUMN IF NOT EXISTS reason text;

CREATE INDEX IF NOT EXISTS idx_stock_events_product_time ON stock_events(product_id, created_at DESC);

-- 7. Security & Financial Audit Log (append-only)
CREATE TABLE IF NOT EXISTS audit_logs (
  id bigserial PRIMARY KEY,
  actor_id text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  request_id text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id, created_at DESC);
