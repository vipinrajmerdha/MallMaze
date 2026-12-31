const shiprocket = require("./shiprocket");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const tls = require("tls");
const zlib = require("zlib");
const { URL } = require("url");
const { smartSearchClassify, storeAnalytics } = require("./marketplace");
const { markOrderPaid } = require("./payments");
const {
  attachBankToStore,
  validateBankDetails,
  extractBankFromBody,
  publicStore,
  provisionStorePayout,
  refreshStorePayoutStatus,
  maskAccountNumber,
  computeStoreSplits,
  assertStoresPayoutReady,
  buildOrderTransfers,
  buildDeliveryPartnerTransfer,
  createRazorpayOrderWithTransfers,
  confirmCapturedPayment,
  applyTransferWebhook,
  fetchTransfersForSettlement
} = require("./razorpay-route");
const { saveUpload, uploadStaticTarget, parseDataUrl } = require("./uploads");
const { defaultImageService } = require("./image-service");
const { searchReusableImages, downloadCommonsImage } = require("./product-image-sources");
const { cacheStatus, cacheGet, cacheSet, cacheDel } = require("./src/cache/redis");
const { runIdempotent } = require("./src/db/idempotency");
const { getR2Config } = require("./src/storage/r2");
const { getMsg91Config, sendMsg91Otp } = require("./src/messaging/msg91");
const { defaultQueue } = require("./src/jobs/queue");
const { log } = require("./src/observability/logger");
const { captureException } = require("./src/observability/sentry");
const { emitOrderEvent, subscribeUserOrders } = require("./src/realtime/events");
const { checkPublicApiLimit } = require("./src/cache/rate-limit");
const { parseOrCreateTraceparent, recordLatency, getLatencySnapshot } = require("./src/observability/tracing");
const { CircuitBreaker } = require("./src/resilience/circuit-breaker");
const { isValidGstin, findStoreDuplicates, normalizeBusinessName } = require("./src/business-verification");
const { encryptDocument, decryptDocument } = require("./src/document-vault");

const dbBreaker = new CircuitBreaker("database", { failureThreshold: 4, resetTimeoutMs: 25_000 });
const smsBreaker = new CircuitBreaker("sms_otp", { failureThreshold: 4, resetTimeoutMs: 30_000 });

const ROOT = path.resolve(__dirname, "..");

function loadEnvFile(envPath) {
  if (process.env.JEST_WORKER_ID || process.env.NODE_ENV === "test") return;
  try {
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = val;
    }
  } catch { /* ignore */ }
}

loadEnvFile(path.join(ROOT, ".env"));

const IS_RENDER = String(process.env.RENDER || "").toLowerCase() === "true"
  || Boolean(String(process.env.RENDER_SERVICE_ID || "").trim());
const IS_PRODUCTION = IS_RENDER || String(process.env.NODE_ENV || "").toLowerCase() === "production";
const PORT = Number(process.env.PORT || 4000);
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = process.env.MM_DB_FILE || path.join(DATA_DIR, "app-db.json");
const MOCK_DATA_FILE = path.join(ROOT, "data", "mock-data.json");
const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
  ".webp": "image/webp"
};
let pgPool = null;

const env = {
  isProduction: IS_PRODUCTION,
  appOrigin: process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || "http://localhost:8080",
  jwtSecret: process.env.JWT_SECRET || (IS_PRODUCTION ? "" : "dev-change-me"),
  otpDevMode: !IS_PRODUCTION && String(process.env.OTP_DEV_MODE || "false").toLowerCase() === "true",
  allowDemoLogin: !IS_PRODUCTION && String(process.env.ALLOW_DEMO_LOGIN || "false").toLowerCase() === "true",
  adminEmails: String(process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean),
  adminPhonesRaw: String(process.env.ADMIN_PHONES || "").split(",").map((x) => x.trim()).filter(Boolean),
  otpEmailFrom: process.env.OTP_EMAIL_FROM || "",
  resendApiKey: process.env.RESEND_API_KEY || "",
  googleClientId: String(process.env.GOOGLE_CLIENT_ID || "").trim(),
  sendgridApiKey: process.env.SENDGRID_API_KEY || "",
  brevoApiKey: String(process.env.BREVO_API_KEY || "").trim(),
  smtpHost: String(process.env.SMTP_HOST || "").trim(),
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpUser: String(process.env.SMTP_USER || "").trim(),
  smtpPass: String(process.env.SMTP_PASS || "").trim(),
  smtpSecure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true",
  emailOtpWebhookUrl: process.env.EMAIL_OTP_WEBHOOK_URL || "",
  emailOtpWebhookToken: process.env.EMAIL_OTP_WEBHOOK_TOKEN || "",
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || "",
  twilioVerifyServiceSid: String(process.env.TWILIO_VERIFY_SERVICE_SID || "").trim(),
  fast2SmsApiKey: String(process.env.FAST2SMS_API_KEY || "").trim(),
  msg91AuthKey: String(process.env.MSG91_AUTH_KEY || "").trim(),
  msg91TemplateId: String(process.env.MSG91_TEMPLATE_ID || "").trim(),
  smsOtpWebhookUrl: process.env.SMS_OTP_WEBHOOK_URL || "",
  smsOtpWebhookToken: process.env.SMS_OTP_WEBHOOK_TOKEN || "",
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || "",
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  platformFeePaise: Number(process.env.PLATFORM_FEE_PAISE || 2900),
  deliveryFeePaise: Number(process.env.DELIVERY_FEE_PAISE || 4900),
  taxBps: Number(process.env.TAX_BPS || 1800),
  storeCommissionBps: Number(process.env.STORE_COMMISSION_BPS || 1000),
  payoutHoldHours: Number(process.env.PAYOUT_HOLD_HOURS || 0),
  allowMockPayments: !IS_PRODUCTION && String(process.env.ALLOW_MOCK_PAYMENTS || "false").toLowerCase() === "true",
  shiprocketWebhookSecret: String(process.env.SHIPROCKET_WEBHOOK_SECRET || "").trim(),
  googlePlacesApiKey: String(process.env.GOOGLE_PLACES_API_KEY || "").trim(),
  googleMapsBrowserKey: String(process.env.GOOGLE_MAPS_BROWSER_KEY || "").trim(),
  gstVerificationUrl: String(process.env.GST_VERIFICATION_URL || "").trim(),
  gstVerificationToken: String(process.env.GST_VERIFICATION_TOKEN || "").trim(),
  businessDocEncryptionKey: String(process.env.BUSINESS_DOC_ENCRYPTION_KEY || "")
};

if (env.isProduction && env.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be configured with at least 32 characters in production.");
}
if (!Number.isSafeInteger(env.platformFeePaise) || env.platformFeePaise < 0
  || !Number.isSafeInteger(env.deliveryFeePaise) || env.deliveryFeePaise < 0
  || !Number.isSafeInteger(env.taxBps) || env.taxBps < 0 || env.taxBps > 10000
  || !Number.isSafeInteger(env.storeCommissionBps) || env.storeCommissionBps < 0 || env.storeCommissionBps >= 10000
  || !Number.isSafeInteger(env.payoutHoldHours) || env.payoutHoldHours < 0 || env.payoutHoldHours > 720) {
  throw new Error("Payment allocation settings are invalid. Check platform fee, delivery fee, tax, commission, and payout hold environment values.");
}

function razorpayCreds() {
  return { keyId: env.razorpayKeyId, keySecret: env.razorpayKeySecret };
}

function ensureDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({
      users: [],
      sessions: [],
      otp_challenges: [],
      orders: [],
      payments: [],
      delivery_jobs: [],
      support_tickets: [],
      feedback: [],
      product_reviews: [],
      scan_receipts: [],
      stock_events: [],
      stores: [],
      products: [],
      reservations: [],
      store_payouts: []
    }, null, 2));
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

// -------------------------------------------------
// PostgreSQL mode – the app will use the DATABASE_URL
// environment variable (set in .env) to connect to
// the external PostgreSQL container. All route handlers
// query via getPgPool() and return rows as JSON.
// -------------------------------------------------
function usePostgres() {
  return Boolean(String(process.env.DATABASE_URL || "").trim());
}

async function getPgPool() {
  if (pgPool) return pgPool;
  let Pool;
  try {
    ({ Pool } = require("pg"));
  } catch {
    throw new Error("PostgreSQL mode requires the pg package. Run npm install before deployment.");
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: String(process.env.PGSSLMODE || "").toLowerCase() === "disable" ? false : { rejectUnauthorized: false }
  });
  try {
    await pool.query(`
      create table if not exists app_state (
        id text primary key,
        data jsonb not null,
        updated_at timestamptz not null default now()
      )
    `);
    await pool.query(`
      create table if not exists mm_users (
        id text primary key,
        name text,
        email text,
        phone text,
        role text,
        created_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_stores (
        id text primary key,
        name text not null,
        category text,
        owner_name text,
        phone text,
        address text,
        verification_status text,
        created_at timestamptz,
        updated_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_products (
        id text primary key,
        store_id text,
        name text not null,
        category text,
        price_paise integer not null default 0,
        stock_qty integer not null default 0,
        is_active boolean not null default true,
        created_at timestamptz,
        updated_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_orders (
        id text primary key,
        customer_id text,
        status text,
        payment_status text,
        razorpay_order_id text,
        razorpay_payment_id text,
        subtotal_paise integer not null default 0,
        platform_fee_paise integer not null default 0,
        delivery_fee_paise integer not null default 0,
        tax_paise integer not null default 0,
        total_paise integer not null default 0,
        created_at timestamptz,
        paid_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_scan_receipts (
        id text primary key,
        user_id text,
        store_id text,
        token text unique not null,
        payment_session_id text,
        payment_status text,
        status text,
        total_paise integer not null default 0,
        created_at timestamptz,
        verified_at timestamptz,
        verified_by text,
        raw_data jsonb not null
      );
      create table if not exists mm_stock_events (
        id text primary key,
        store_id text,
        product_id text,
        event_type text,
        qty_delta integer not null default 0,
        stock_after integer not null default 0,
        reason text,
        created_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_delivery_jobs (
        id text primary key,
        order_id text,
        provider text,
        lane text,
        status text,
        estimated_minutes integer,
        provider_tracking_id text,
        created_at timestamptz,
        updated_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_support_tickets (
        id text primary key,
        user_id text,
        order_id text,
        type text,
        refund_percent integer,
        message text,
        status text,
        created_at timestamptz,
        updated_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_feedback (
        id text primary key,
        user_id text,
        email text,
        topic text,
        message text,
        status text,
        created_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_product_reviews (
        id text primary key,
        product_id text not null,
        user_id text not null,
        order_id text not null,
        rating smallint not null check (rating between 1 and 5),
        title text not null default '',
        body text not null,
        status text not null default 'published',
        created_at timestamptz,
        updated_at timestamptz,
        raw_data jsonb not null,
        unique (product_id, user_id)
      );
      create table if not exists mm_otp_challenges (
        id text primary key,
        channel text,
        value text,
        attempts integer not null default 0,
        consumed boolean not null default false,
        expires_at timestamptz,
        created_at timestamptz,
        raw_data jsonb not null
      );
      create table if not exists mm_sessions (
        id text primary key,
        user_id text,
        role text,
        channel text,
        revoked_at timestamptz,
        expires_at timestamptz,
        created_at timestamptz,
        last_seen_at timestamptz,
        raw_data jsonb not null
      );
      create index if not exists idx_mm_sessions_user_id on mm_sessions(user_id);
      create index if not exists idx_mm_products_store_id on mm_products(store_id);
      create index if not exists idx_mm_stock_events_product_id on mm_stock_events(product_id);
      create index if not exists idx_mm_orders_customer_id on mm_orders(customer_id);
      create index if not exists idx_mm_scan_receipts_token on mm_scan_receipts(token);
      create index if not exists idx_mm_support_tickets_user_id on mm_support_tickets(user_id);
      create index if not exists idx_mm_feedback_topic on mm_feedback(topic);
      create index if not exists idx_mm_product_reviews_product on mm_product_reviews(product_id, status, created_at desc);
      create index if not exists idx_mm_product_reviews_user on mm_product_reviews(user_id, updated_at desc);
    `);
    // The application JSONB record is the source of truth. Keep the
    // Supabase-only review views present on every deployment, including
    // existing projects that do not run the standalone migration scripts.
    const storeViewsSql = fs.readFileSync(
      path.join(ROOT, "backend", "migrations", "006_store_verification_views.sql"),
      "utf8"
    );
    await pool.query(storeViewsSql);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
  pgPool = pool;
  return pgPool;
}

function normalizeDb(db) {
  const safe = db && typeof db === "object" ? db : {};
  for (const key of ["users", "sessions", "otp_challenges", "orders", "payments", "delivery_jobs", "support_tickets", "feedback", "product_reviews", "scan_receipts", "stock_events", "stores", "products", "reservations", "visit_requests", "store_payouts", "delivery_partners", "returns"]) {
    if (!Array.isArray(safe[key])) safe[key] = [];
  }
  clearExpiredVisitRequestPhotos(safe);
  if (!safe.user_carts || typeof safe.user_carts !== "object" || Array.isArray(safe.user_carts)) safe.user_carts = {};
  if (!safe.user_wishlists || typeof safe.user_wishlists !== "object" || Array.isArray(safe.user_wishlists)) safe.user_wishlists = {};
  for (const recipient of [...safe.stores, ...safe.delivery_partners]) {
    if (!recipient || typeof recipient !== "object") continue;
    if (recipient.account_number) {
      recipient.bank = recipient.bank || {};
      recipient.bank.account_number_masked = recipient.bank.account_number_masked || maskAccountNumber(recipient.account_number);
    }
    if (recipient.account_number_masked || recipient.ifsc_code) {
      recipient.bank = recipient.bank || {};
      recipient.bank.account_number_masked = recipient.bank.account_number_masked || recipient.account_number_masked;
      recipient.bank.ifsc_code = recipient.bank.ifsc_code || recipient.ifsc_code;
      delete recipient.account_number_masked;
      delete recipient.ifsc_code;
    }
    if (recipient.pan) {
      recipient.bank = recipient.bank || {};
      recipient.bank.pan_last4 = recipient.bank.pan_last4 || String(recipient.pan).slice(-4);
    }
    delete recipient.account_number;
    delete recipient.pan;
    if (recipient?.bank && typeof recipient.bank === "object") {
      const bank = recipient.bank;
      if (bank.account_number) bank.account_number_masked = bank.account_number_masked || maskAccountNumber(bank.account_number);
      if (bank.account_number_masked) bank.account_number_masked = maskAccountNumber(bank.account_number_masked);
      if (bank.pan) bank.pan_last4 = String(bank.pan).slice(-4);
      delete bank.account_number;
      delete bank.pan;
    }
    // Historical records used format checks or demo ids to claim payout readiness.
    // Only a provider-confirmed bank verification can keep an account active.
    if (String(recipient?.bank_verification_status || "").toLowerCase() !== "verified") {
      recipient.payout_status = "pending";
      recipient.bank_verification_status = recipient.bank_verification_status || "pending";
      recipient.payout_verified_at = null;
    }
  }
  for (const payout of safe.store_payouts) {
    for (const key of ["account_number", "account_number_full", "bank_account_number", "bank_account", "bank", "pan", "bank_name", "beneficiary_name", "ifsc_code", "account_number_masked"]) {
      delete payout[key];
    }
    const transferId = String(payout.razorpay_transfer_id || "");
    if (/^trf_(?:rzp|route|mock)_/i.test(transferId) || payout.is_instant === true) {
      payout.is_simulated = true;
      payout.status = "simulated";
      payout.settled_at = null;
    }
  }
  return safe;
}

function clearExpiredVisitRequestPhotos(db, now = Date.now()) {
  const photoCutoff = now - 48 * 60 * 60 * 1000;
  let changed = false;
  for (const request of Array.isArray(db?.visit_requests) ? db.visit_requests : []) {
    if (!request || typeof request !== "object" || !request.photo_data_url) continue;
    const createdAt = Date.parse(request.created_at || "");
    if (!Number.isFinite(createdAt) || createdAt < photoCutoff) {
      request.photo_data_url = "";
      changed = true;
    }
  }
  return changed;
}

function hasExpiredVisitRequestPhotos(db, now = Date.now()) {
  const photoCutoff = now - 48 * 60 * 60 * 1000;
  return (Array.isArray(db?.visit_requests) ? db.visit_requests : []).some((request) => {
    if (!request || typeof request !== "object" || !request.photo_data_url) return false;
    const createdAt = Date.parse(request.created_at || "");
    return !Number.isFinite(createdAt) || createdAt < photoCutoff;
  });
}

function hasPersistedBankSecrets(db) {
  const stores = Array.isArray(db?.stores) ? db.stores : [];
  const partners = Array.isArray(db?.delivery_partners) ? db.delivery_partners : [];
  const payouts = Array.isArray(db?.store_payouts) ? db.store_payouts : [];
  const unmaskedBankDigits = (value) => /^\d{5,20}$/.test(String(value || "").replace(/[\s-]/g, ""));
  return [...stores, ...partners].some((recipient) => Boolean(recipient?.bank?.account_number || recipient?.bank?.pan || recipient?.account_number || recipient?.pan || unmaskedBankDigits(recipient?.bank?.account_number_masked)))
    || payouts.some((payout) => Boolean(payout?.account_number || payout?.account_number_full || payout?.bank_account_number || payout?.bank_account || payout?.bank?.account_number || payout?.bank?.pan || payout?.pan || unmaskedBankDigits(payout?.account_number_masked) || unmaskedBankDigits(payout?.bank?.account_number_masked)));
}

function toPgTime(value) {
  if (!value) return null;
  const raw = Number(value);
  const date = Number.isFinite(raw) && String(value).trim() !== "" ? new Date(raw) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function productPricePaise(product) {
  if (product.price_paise != null) return Math.max(0, Math.round(Number(product.price_paise || 0)));
  return Math.max(0, Math.round(Number(product.price_inr || product.price || 0) * 100));
}

function orderTotals(order) {
  const totals = order.totals || {};
  return {
    subtotalPaise: Math.round(Number(totals.subtotalPaise || order.subtotal_paise || 0)),
    platformFeePaise: Math.round(Number(totals.platformFeePaise || order.platform_fee_paise || 0)),
    deliveryFeePaise: Math.round(Number(totals.deliveryFeePaise || order.delivery_fee_paise || 0)),
    taxPaise: Math.round(Number(totals.taxPaise || order.tax_paise || 0)),
    totalPaise: Math.round(Number(totals.totalPaise || order.total_paise || 0))
  };
}

async function pruneProjectionTable(client, tableName, rows) {
  const ids = (rows || []).map((r) => String(r?.id || "")).filter(Boolean);
  if (!ids.length) {
    await client.query(`delete from ${tableName}`);
    return;
  }
  await client.query(`delete from ${tableName} where not (id = any($1::text[]))`, [ids]);
}

function clampInt32(value) {
  const n = Math.round(Number(value || 0));
  if (!Number.isFinite(n)) return 0;
  return Math.max(-2147483648, Math.min(2147483647, n));
}

let lastProjectionError = "";
let pendingPgProjection = null;
let pgProjectionWorker = null;

function queuePgProjectionSync(pool, db) {
  // app_state is the transactional source of truth. The mm_* tables are
  // reporting projections. Keep one worker and coalesce pending snapshots so
  // a burst of sign-ins does not enqueue a full projection per session write.
  pendingPgProjection = { pool, snapshot: JSON.parse(JSON.stringify(db || {})) };
  if (!pgProjectionWorker) {
    pgProjectionWorker = (async () => {
      while (pendingPgProjection) {
        const next = pendingPgProjection;
        pendingPgProjection = null;
        try {
          await syncPgProjection(next.pool, next.snapshot);
          lastProjectionError = "";
        } catch (error) {
          lastProjectionError = error?.message || String(error);
          console.error("[DB PROJECTION ERROR]", lastProjectionError);
        }
      }
    })().finally(() => {
      pgProjectionWorker = null;
      if (pendingPgProjection) queuePgProjectionSync(pendingPgProjection.pool, pendingPgProjection.snapshot);
    });
  }
  return pgProjectionWorker;
}

async function syncPgProjection(pool, db) {
  const data = normalizeDb(db);
  const client = await pool.connect();
  const raw = (value) => JSON.stringify(value || {});
  try {
    await client.query("begin");

    const validUsers = data.users.filter((u) => u && String(u.id || "").trim());
    for (const user of validUsers) {
      await client.query(
        `insert into mm_users (id, name, email, phone, role, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb)
         on conflict (id) do update set
           name = excluded.name,
           email = excluded.email,
           phone = excluded.phone,
           role = excluded.role,
           raw_data = excluded.raw_data`,
        [String(user.id), user.name || "", user.email || "", user.phone || "", user.role || "user", toPgTime(user.created_at), raw(user)]
      );
    }

    const validStores = data.stores.filter((s) => s && String(s.id || "").trim());
    for (const store of validStores) {
      await client.query(
        `insert into mm_stores (id, name, category, owner_name, phone, address, verification_status, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         on conflict (id) do update set
           name = excluded.name,
           category = excluded.category,
           owner_name = excluded.owner_name,
           phone = excluded.phone,
           address = excluded.address,
           verification_status = excluded.verification_status,
           updated_at = excluded.updated_at,
           raw_data = excluded.raw_data`,
        [
          String(store.id),
          store.name || "Store",
          store.category || "",
          store.owner_name || store.owner || "",
          store.phone || "",
          store.address || "",
          store.verification_status || store.status || "pending",
          toPgTime(store.created_at),
          toPgTime(store.updated_at),
          raw(store)
        ]
      );
    }

    const validProducts = data.products.filter((p) => p && String(p.id || "").trim());
    for (const product of validProducts) {
      await client.query(
        `insert into mm_products (id, store_id, name, category, price_paise, stock_qty, is_active, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         on conflict (id) do update set
           store_id = excluded.store_id,
           name = excluded.name,
           category = excluded.category,
           price_paise = excluded.price_paise,
           stock_qty = excluded.stock_qty,
           is_active = excluded.is_active,
           updated_at = excluded.updated_at,
           raw_data = excluded.raw_data`,
        [
          String(product.id),
          product.store_id || product.storeId || "",
          product.name || "Product",
          product.category || "",
          clampInt32(productPricePaise(product)),
          Math.max(0, clampInt32(product.stock_qty || product.stock || 0)),
          product.is_active !== false,
          toPgTime(product.created_at),
          toPgTime(product.updated_at),
          raw(product)
        ]
      );
    }

    for (const order of data.orders) {
      const totals = orderTotals(order);
      await client.query(
        `insert into mm_orders (id, customer_id, status, payment_status, razorpay_order_id, razorpay_payment_id, subtotal_paise, platform_fee_paise, delivery_fee_paise, tax_paise, total_paise, created_at, paid_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)
         on conflict (id) do update set
           customer_id = excluded.customer_id,
           status = excluded.status,
           payment_status = excluded.payment_status,
           razorpay_order_id = excluded.razorpay_order_id,
           razorpay_payment_id = excluded.razorpay_payment_id,
           subtotal_paise = excluded.subtotal_paise,
           platform_fee_paise = excluded.platform_fee_paise,
           delivery_fee_paise = excluded.delivery_fee_paise,
           tax_paise = excluded.tax_paise,
           total_paise = excluded.total_paise,
           paid_at = excluded.paid_at,
           raw_data = excluded.raw_data`,
        [
          order.id,
          order.customer_id || "",
          order.status || "",
          order.payment_status || "",
          order.razorpay_order_id || "",
          order.razorpay_payment_id || "",
          totals.subtotalPaise,
          totals.platformFeePaise,
          totals.deliveryFeePaise,
          totals.taxPaise,
          totals.totalPaise,
          toPgTime(order.created_at),
          toPgTime(order.paid_at),
          raw(order)
        ]
      );
    }

    const seenReceiptTokens = new Set();
    for (const receipt of data.scan_receipts) {
      if (!receipt || !String(receipt.id || "").trim()) continue;
      let token = String(receipt.token || receipt.id).trim();
      if (!token || seenReceiptTokens.has(token)) {
        token = `${token || "rcpt"}-${String(receipt.id)}`;
      }
      seenReceiptTokens.add(token);
      await client.query(
        `insert into mm_scan_receipts (id, user_id, store_id, token, payment_session_id, payment_status, status, total_paise, created_at, verified_at, verified_by, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
         on conflict (id) do update set
           user_id = excluded.user_id,
           store_id = excluded.store_id,
           token = excluded.token,
           payment_session_id = excluded.payment_session_id,
           payment_status = excluded.payment_status,
           status = excluded.status,
           total_paise = excluded.total_paise,
           verified_at = excluded.verified_at,
           verified_by = excluded.verified_by,
           raw_data = excluded.raw_data`,
        [
          String(receipt.id),
          receipt.user_id || "",
          receipt.store_id || "",
          token,
          receipt.payment_session_id || "",
          receipt.payment_status || "",
          receipt.status || "",
          clampInt32(receipt.total_paise || receipt.totalPaise || 0),
          toPgTime(receipt.created_at),
          toPgTime(receipt.verified_at),
          receipt.verified_by || "",
          raw(receipt)
        ]
      );
    }

    for (const event of data.stock_events) {
      await client.query(
        `insert into mm_stock_events (id, store_id, product_id, event_type, qty_delta, stock_after, reason, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         on conflict (id) do update set
           store_id = excluded.store_id,
           product_id = excluded.product_id,
           event_type = excluded.event_type,
           qty_delta = excluded.qty_delta,
           stock_after = excluded.stock_after,
           reason = excluded.reason,
           raw_data = excluded.raw_data`,
        [
          event.id,
          event.store_id || "",
          event.product_id || "",
          event.event_type || event.type || "",
          Math.round(Number(event.qty_delta || 0)),
          Math.round(Number(event.stock_after || 0)),
          event.reason || "",
          toPgTime(event.created_at || event.at),
          raw(event)
        ]
      );
    }

    for (const job of data.delivery_jobs) {
      await client.query(
        `insert into mm_delivery_jobs (id, order_id, provider, lane, status, estimated_minutes, provider_tracking_id, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         on conflict (id) do update set
           order_id = excluded.order_id,
           provider = excluded.provider,
           lane = excluded.lane,
           status = excluded.status,
           estimated_minutes = excluded.estimated_minutes,
           provider_tracking_id = excluded.provider_tracking_id,
           updated_at = excluded.updated_at,
           raw_data = excluded.raw_data`,
        [
          job.id,
          job.order_id || "",
          job.provider || "",
          job.lane || "",
          job.status || "",
          job.estimated_minutes == null ? null : Math.round(Number(job.estimated_minutes || 0)),
          job.provider_tracking_id || "",
          toPgTime(job.created_at),
          toPgTime(job.updated_at),
          raw(job)
        ]
      );
    }

    for (const ticket of data.support_tickets) {
      await client.query(
        `insert into mm_support_tickets (id, user_id, order_id, type, refund_percent, message, status, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
         on conflict (id) do update set
           user_id = excluded.user_id,
           order_id = excluded.order_id,
           type = excluded.type,
           refund_percent = excluded.refund_percent,
           message = excluded.message,
           status = excluded.status,
           updated_at = excluded.updated_at,
           raw_data = excluded.raw_data`,
        [
          ticket.id,
          ticket.user_id || "",
          ticket.order_id || "",
          ticket.type || "other",
          ticket.refund_percent == null ? null : Math.round(Number(ticket.refund_percent || 0)),
          ticket.message || "",
          ticket.status || "",
          toPgTime(ticket.created_at),
          toPgTime(ticket.updated_at),
          raw(ticket)
        ]
      );
    }

    for (const item of data.feedback) {
      await client.query(
        `insert into mm_feedback (id, user_id, email, topic, message, status, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         on conflict (id) do update set
           user_id = excluded.user_id,
           email = excluded.email,
           topic = excluded.topic,
           message = excluded.message,
           status = excluded.status,
           raw_data = excluded.raw_data`,
        [
          item.id,
          item.user_id || "",
          item.email || "",
          item.topic || "general",
          item.message || "",
          item.status || "new",
          toPgTime(item.created_at),
          raw(item)
        ]
      );
    }

    for (const review of data.product_reviews) {
      if (!review || !String(review.id || "").trim()) continue;
      await client.query(
        `insert into mm_product_reviews (id, product_id, user_id, order_id, rating, title, body, status, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
         on conflict (product_id, user_id) do update set
           id = excluded.id,
           order_id = excluded.order_id,
           rating = excluded.rating,
           title = excluded.title,
           body = excluded.body,
           status = excluded.status,
           updated_at = excluded.updated_at,
           raw_data = excluded.raw_data`,
        [
          String(review.id),
          String(review.product_id || ""),
          String(review.user_id || ""),
          String(review.order_id || ""),
          Math.max(1, Math.min(5, Math.round(Number(review.rating || 1)))),
          String(review.title || ""),
          String(review.body || ""),
          review.status || "published",
          toPgTime(review.created_at),
          toPgTime(review.updated_at),
          raw(review)
        ]
      );
    }

    for (const challenge of data.otp_challenges) {
      await client.query(
        `insert into mm_otp_challenges (id, channel, value, attempts, consumed, expires_at, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         on conflict (id) do update set
           channel = excluded.channel,
           value = excluded.value,
           attempts = excluded.attempts,
           consumed = excluded.consumed,
           expires_at = excluded.expires_at,
           raw_data = excluded.raw_data`,
        [
          challenge.id,
          challenge.channel || "",
          challenge.value || challenge.destination || "",
          Math.round(Number(challenge.attempts || 0)),
          Boolean(challenge.consumed),
          toPgTime(challenge.expires_at),
          toPgTime(challenge.created_at),
          raw(challenge)
        ]
      );
    }

    for (const sess of data.sessions) {
      await client.query(
        `insert into mm_sessions (id, user_id, role, channel, revoked_at, expires_at, created_at, last_seen_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         on conflict (id) do update set
           user_id = excluded.user_id,
           role = excluded.role,
           channel = excluded.channel,
           revoked_at = excluded.revoked_at,
           expires_at = excluded.expires_at,
           last_seen_at = excluded.last_seen_at,
           raw_data = excluded.raw_data`,
        [
          sess.id,
          sess.user_id || "",
          sess.role || "user",
          sess.channel || "",
          toPgTime(sess.revoked_at),
          toPgTime(sess.expires_at),
          toPgTime(sess.created_at),
          toPgTime(sess.last_seen_at),
          raw(sess)
        ]
      );
    }

    // Prune deleted records in child-before-parent order without TRUNCATE locks
    await pruneProjectionTable(client, "mm_sessions", data.sessions);
    await pruneProjectionTable(client, "mm_otp_challenges", data.otp_challenges);
    await pruneProjectionTable(client, "mm_feedback", data.feedback);
    await pruneProjectionTable(client, "mm_product_reviews", data.product_reviews);
    await pruneProjectionTable(client, "mm_support_tickets", data.support_tickets);
    await pruneProjectionTable(client, "mm_delivery_jobs", data.delivery_jobs);
    await pruneProjectionTable(client, "mm_stock_events", data.stock_events);
    await pruneProjectionTable(client, "mm_scan_receipts", data.scan_receipts);
    await pruneProjectionTable(client, "mm_orders", data.orders);
    await pruneProjectionTable(client, "mm_products", data.products);
    await pruneProjectionTable(client, "mm_stores", data.stores);
    await pruneProjectionTable(client, "mm_users", data.users);

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

let pgFallbackWarned = false;
function warnPgFallback(err) {
  if (pgFallbackWarned) return;
  pgFallbackWarned = true;
  const msg = err?.message || err?.code || (Array.isArray(err?.errors) ? err.errors.map((e) => e?.message || e?.code).filter(Boolean).join("; ") : "") || "unknown error";
  console.warn(`[DB FALLBACK] PostgreSQL unreachable (${msg}); using ${DB_FILE} until PostgreSQL connects.`);
}

let dbLockChain = Promise.resolve();
function withDbLock(task) {
  const next = dbLockChain.then(() => task(), () => task());
  dbLockChain = next.catch(() => {});
  return next;
}

async function withBusinessRegistrationLock(task) {
  return withDbLock(async () => {
    if (!usePostgres()) return task();
    let client;
    try {
      client = await (await getPgPool()).connect();
      await client.query("select pg_advisory_lock(hashtext('mallmaze:store-registration'))");
    } catch (err) {
      if (client) client.release();
      warnPgFallback(err);
      return task();
    }
    try {
      return await task();
    } finally {
      if (client) {
        try { await client.query("select pg_advisory_unlock(hashtext('mallmaze:store-registration'))"); } catch { /* connection may have failed */ }
        client.release();
      }
    }
  });
}

async function readDb() {
  if (usePostgres()) {
    try {
      const pool = await getPgPool();
      const result = await pool.query("select data from app_state where id = $1", ["default"]);
      if (!result.rows[0]) {
        const empty = normalizeDb({});
        await writeDb(empty);
        return empty;
      }
      const rawData = result.rows[0].data || {};
      const persistedSecrets = hasPersistedBankSecrets(rawData);
      const expiredVisitPhotos = hasExpiredVisitRequestPhotos(rawData);
      const normalized = normalizeDb(rawData);
      if (persistedSecrets || expiredVisitPhotos) await writeDb(normalized);
      return normalized;
    } catch (err) {
      warnPgFallback(err);
    }
  }
  ensureDb();
  const rawData = readJson(DB_FILE, {});
  const persistedSecrets = hasPersistedBankSecrets(rawData);
  const expiredVisitPhotos = hasExpiredVisitRequestPhotos(rawData);
  const normalized = normalizeDb(rawData);
  if (persistedSecrets || expiredVisitPhotos) await writeDb(normalized);
  return normalized;
}

async function writeDb(db, options = {}) {
  const normalized = normalizeDb(db);
  if (usePostgres()) {
    let pool = null;
    try {
      pool = await getPgPool();
      await pool.query(
        `insert into app_state (id, data, updated_at)
         values ($1, $2::jsonb, now())
         on conflict (id) do update set data = excluded.data, updated_at = now()`,
        ["default", JSON.stringify(normalized)]
      );
    } catch (err) {
      warnPgFallback(err);
      ensureDb();
      const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2));
      fs.renameSync(tmpFile, DB_FILE);
      return;
    }
    const projectionTask = queuePgProjectionSync(pool, normalized);
    if (options.waitForProjection === true) {
      try { await projectionTask; } catch { /* app_state remains authoritative */ }
    }
    return;
  }
  ensureDb();
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2));
  fs.renameSync(tmpFile, DB_FILE);
}

function isTrustedCloudflarePagesOrigin(originUrl) {
  if (!originUrl || originUrl.protocol !== "https:") return false;
  const host = String(originUrl.hostname || "").toLowerCase();
  return host === "mallmaze.pages.dev" || host.endsWith(".mallmaze.pages.dev");
}

function configuredTrustedOrigins() {
  const extra = String(process.env.TRUSTED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [
    env.appOrigin,
    process.env.RENDER_EXTERNAL_URL,
    "https://mallmaze.pages.dev",
    ...extra
  ].filter(Boolean);
}

function resolveCorsOrigin(reqOrigin, reqHost = "") {
  if (env.appOrigin === "*") return "*";
  const origin = String(reqOrigin || "").trim();
  if (!origin) return env.appOrigin;
  if (origin === env.appOrigin) return origin;
  try {
    const parsedOrigin = new URL(origin);
    if (isTrustedCloudflarePagesOrigin(parsedOrigin)) return parsedOrigin.origin;
    for (const candidate of configuredTrustedOrigins()) {
      try {
        if (parsedOrigin.origin === new URL(candidate).origin) return parsedOrigin.origin;
      } catch { /* ignore invalid origin */ }
    }
    if (reqHost && parsedOrigin.host === reqHost) return origin;
  } catch { /* ignore invalid origin */ }
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
    return origin;
  }
  return env.appOrigin;
}

function send(res, status, body, headers = {}) {
  const jsonBuf = Buffer.from(JSON.stringify(body), "utf8");
  const acceptEnc = String(res._acceptEncoding || "").toLowerCase();
  let outBuf = jsonBuf;
  let contentEncoding = "";
  if (jsonBuf.length >= 1024 && !headers["content-encoding"]) {
    try {
      if (acceptEnc.includes("br") && typeof zlib.brotliCompressSync === "function") {
        outBuf = zlib.brotliCompressSync(jsonBuf, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
        });
        contentEncoding = "br";
      } else if (acceptEnc.includes("gzip")) {
        outBuf = zlib.gzipSync(jsonBuf);
        contentEncoding = "gzip";
      }
    } catch {
      outBuf = jsonBuf;
      contentEncoding = "";
    }
  }
  const responseHeaders = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "referrer-policy": "strict-origin-when-cross-origin",
    "access-control-allow-origin": resolveCorsOrigin(res._reqOrigin, res._reqHost),
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-razorpay-signature,idempotency-key,x-request-id,traceparent",
    "vary": "Origin, Accept-Encoding",
    "content-length": String(outBuf.length),
    ...(contentEncoding ? { "content-encoding": contentEncoding } : {}),
    ...headers
  };
  if (env.isProduction) responseHeaders["strict-transport-security"] = "max-age=31536000";
  if (status === 401 && res._authCookiePresent && !responseHeaders["set-cookie"]) {
    responseHeaders["set-cookie"] = clearAuthCookieHeader();
  }
  res.writeHead(status, responseHeaders);
  res.end(outBuf);
}

const AUTH_COOKIE_NAME = "__Host-mm_session";
function readAuthCookie(req) {
  const prefix = `${AUTH_COOKIE_NAME}=`;
  const entry = String(req?.headers?.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
  if (!entry) return "";
  try { return decodeURIComponent(entry.slice(prefix.length)); }
  catch { return ""; }
}

function authCookieHeader(token, remember = true) {
  const maxAge = remember ? "; Max-Age=604800" : "";
  return `${AUTH_COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax${maxAge}`;
}

function clearAuthCookieHeader() {
  return `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function requestAuthHeader(req) {
  if (env.isProduction) {
    const token = readAuthCookie(req);
    return token ? `Bearer ${token}` : "";
  }
  return String(req?.headers?.authorization || (readAuthCookie(req) ? `Bearer ${readAuthCookie(req)}` : ""));
}

function sendAuthSuccess(res, status, body, remember = true) {
  if (!env.isProduction || !body?.token) return send(res, status, body, { "cache-control": "no-store" });
  const { token, ...safeBody } = body;
  return send(res, status, safeBody, {
    "cache-control": "no-store",
    "set-cookie": authCookieHeader(token, remember)
  });
}

function isTrustedOrigin(req) {
  const origin = String(req?.headers?.origin || "").replace(/\/$/, "");
  if (!origin) return false;
  try {
    const parsedOrigin = new URL(origin);
    if (isTrustedCloudflarePagesOrigin(parsedOrigin)) return true;
    for (const candidate of configuredTrustedOrigins()) {
      try {
        if (parsedOrigin.origin === new URL(candidate).origin) return true;
      } catch { /* ignore invalid configured origin */ }
    }
    if (IS_RENDER && req?.headers?.host) {
      const host = String(req.headers.host).trim().toLowerCase();
      if (/^[a-z0-9.-]+(:\d+)?$/.test(host) && parsedOrigin.origin === `https://${host}`) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function sendText(res, status, text, headers = {}) {
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    ...headers
  });
  res.end(text);
}

function staticTarget(urlPath) {
  let clean;
  try {
    clean = decodeURIComponent(String(urlPath || "/").split("?")[0]);
  } catch {
    return null;
  }
  if (clean === "/") clean = "/index.html";
  if (clean === "/fast-shopping" || clean.startsWith("/store/")) clean = "/store.html";
  if (clean.startsWith("/scan/store/")) clean = "/scan.html";
  const relative = clean.replace(/^\/+/, "");
  const first = relative.split(/[\\/]/)[0];
  const allowedRootFiles = new Set([
    "index.html",
    "shop.html",
    "signin.html",
    "payments.html",
    "inventory.html",
    "statistic.html",
    "customers.html",
    "reports.html",
    "profit-loss.html",
    "statistics.html",
    "pos-orders.html",
    "pos.html",
    "expenses.html",
    "admin-dashboard.html",
    "admin-stores.html",
    "admin-delivery-partners.html",
    "autoshelf.html",
    "cart.html",
    "checkout-success.html",
    "compare.html",
    "dashboard.html",
    "data-viewer.html",
    "deals.html",
    "feedback.html",
    "login.html",
    "mall.html",
    "malls.html",
    "notifications.html",
    "offline.html",
    "order.html",
    "orders.html",
    "product.html",
    "products.html",
    "queue.html",
    "register-store.html",
    "reservations.html",
    "scan.html",
    "scan-receipt.html",
    "store-dashboard.html",
    "register-store.html",
    "store.html",
    "support.html",
    "sw-reset.html",
    "verify-receipt.html",
    "visit-requests.html",
    "walkthrough.html",
    "wishlist.html",
    "service-worker.js",
    "manifest.webmanifest",
    "robots.txt",
    "sitemap.xml"
  ]);
  if (clean.startsWith("/uploads/")) {
    return uploadStaticTarget(ROOT, clean);
  }
  const allowedDirs = new Set(["assets", "data"]);
  if (!allowedRootFiles.has(relative) && !allowedDirs.has(first)) {
    return null;
  }
  const target = path.resolve(ROOT, relative);
  if (!target.startsWith(ROOT)) return null;
  return target;
}

function serveStatic(req, res, parsed) {
  if (String(process.env.DISABLE_STATIC || "").toLowerCase() === "true") return false;
  if (!["GET", "HEAD"].includes(req.method)) return false;
  const target = staticTarget(parsed.pathname);
  if (!target) return false;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return false;
  const type = STATIC_TYPES[path.extname(target).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "content-type": type,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "referrer-policy": "strict-origin-when-cross-origin",
    ...(env.isProduction ? { "strict-transport-security": "max-age=31536000" } : {}),
    "cache-control": target.endsWith(".html") ? "no-cache" : "public, max-age=3600"
  });
  if (req.method === "HEAD") return res.end(), true;
  fs.createReadStream(target).pipe(res);
  return true;
}

function readBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    let data = "";
    let receivedBytes = 0;
    let rejected = false;
    req.on("data", (chunk) => {
      if (rejected) return;
      receivedBytes += chunk.length;
      if (receivedBytes > maxBytes) {
        rejected = true;
        const error = new Error("Request body too large");
        error.status = 413;
        reject(error);
        return;
      }
      data += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (rejected) return;
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); }
      catch { reject(new Error("Invalid JSON body")); }
    });
    req.on("error", reject);
  });
}

const rateLimitStore = new Map();
function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  if (!rateLimitStore.has(bucketKey) && rateLimitStore.size >= 10000) {
    const retentionMs = 60 * 60 * 1000;
    for (const [key, timestamps] of rateLimitStore.entries()) {
      if (!timestamps.some((timestamp) => now - timestamp < retentionMs)) rateLimitStore.delete(key);
    }
    while (rateLimitStore.size >= 10000) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (!oldestKey) break;
      rateLimitStore.delete(oldestKey);
    }
  }
  const hits = (rateLimitStore.get(bucketKey) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) {
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000));
    return { allowed: false, retryAfter };
  }
  hits.push(now);
  rateLimitStore.set(bucketKey, hits);
  return { allowed: true, retryAfter: 0 };
}

function clientIp(req) {
  const cfClientIp = String(req.headers["cf-connecting-ip"] || "").trim();
  if (net.isIP(cfClientIp)) return cfClientIp;
  if (IS_RENDER) return req.socket?.remoteAddress || "render-proxy";
  const forwardedIps = String(req.headers["x-forwarded-for"] || "").split(",").map((value) => value.trim());
  const forwardedClientIp = forwardedIps.find((value) => net.isIP(value));
  return forwardedClientIp || req.socket?.remoteAddress || "local";
}

function isShopRole(role) {
  const r = String(role || "").toLowerCase();
  return r === "shop" || r === "shop_owner" || r === "merchant" || r === "admin";
}

function isConfiguredAdmin(identity) {
  if (!identity) return false;
  if (identity.channel === "email") {
    return env.adminEmails.includes(String(identity.value || "").toLowerCase());
  }
  if (identity.channel === "phone") {
    const normalized = normalizePhoneValue(identity.value);
    return env.adminPhonesRaw.map(normalizePhoneValue).includes(normalized);
  }
  return false;
}

function tokenFor(user, sessionId = "", ttlSeconds = 60 * 60 * 24 * 30) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: user.id,
    jti: sessionId || undefined,
    tv: Number(user.token_version || 1),
    name: user.name || "",
    email: user.email || "",
    phone: user.phone || "",
    role: user.role || "user",
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", env.jwtSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

function createUserSession(db, user, req, { channel = "otp", remember = true } = {}) {
  const now = Date.now();
  const ttlSeconds = remember === false ? 60 * 60 * 12 : 60 * 60 * 24 * 7;
  const sessionId = `sess-${now}-${crypto.randomBytes(8).toString("hex")}`;
  const session = {
    id: sessionId,
    user_id: user.id,
    role: user.role || "user",
    channel,
    remember: remember !== false,
    user_agent: String(req?.headers?.["user-agent"] || "").slice(0, 180),
    ip: req ? clientIp(req) : "",
    created_at: new Date(now).toISOString(),
    last_seen_at: new Date(now).toISOString(),
    expires_at: now + ttlSeconds * 1000,
    revoked_at: null
  };
  const existing = (db.sessions || []).filter((s) =>
    !s.revoked_at && Number(s.expires_at || 0) > now
  );
  const userSessions = existing.filter((s) => s.user_id === user.id).slice(0, 19);
  const otherSessions = existing.filter((s) => s.user_id !== user.id);
  db.sessions = [session, ...userSessions, ...otherSessions];
  return { session, token: tokenFor(user, sessionId, ttlSeconds) };
}

function revokeAllUserSessions(db, user) {
  const nowIso = new Date().toISOString();
  user.token_version = Number(user.token_version || 1) + 1;
  db.sessions = (db.sessions || []).map((s) =>
    s.user_id === user.id && !s.revoked_at ? { ...s, revoked_at: nowIso } : s
  );
}

function verifyToken(authHeader) {
  const raw = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  if (!header || !payload || !sig) return null;
  const expected = crypto.createHmac("sha256", env.jwtSecret).update(`${header}.${payload}`).digest("base64url");
  if (Buffer.byteLength(sig) !== Buffer.byteLength(expected)) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (Number(data.exp || 0) < Math.floor(Date.now() / 1000)) return null;
  return data;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name || "",
    username: user.username || "",
    email: user.email || "",
    phone: user.phone || "",
    role: user.role || "user",
    has_password: Boolean(user.password_hash),
    email_verified: Boolean(user.email && user.email_verified_at),
    phone_verified: Boolean(user.phone && user.phone_verified_at),
    created_at: user.created_at || ""
  };
}

function otpDigest(challengeId, otp) {
  return crypto.createHmac("sha256", env.jwtSecret)
    .update(`mallmaze:otp:v1:${String(challengeId || "")}:${String(otp || "").trim()}`)
    .digest("hex");
}

function safeHexEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  const leftBuffer = Buffer.from(a, "hex");
  const rightBuffer = Buffer.from(b, "hex");
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function safeStringEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyOtpHash(challenge, otp) {
  const code = String(otp || "").trim();
  if (!/^\d{6}$/.test(code)) return false;
  const stored = String(challenge?.otp_hash || "");
  const prefix = "hmac-sha256$";
  if (stored.startsWith(prefix)) {
    return safeHexEqual(stored.slice(prefix.length), otpDigest(challenge.id, code));
  }
  // Accept pre-upgrade challenges until they expire, while writing only HMAC hashes.
  const legacyDigest = crypto.createHash("sha256").update(code).digest("hex");
  return safeHexEqual(stored, legacyDigest);
}

async function checkChallengeOtp(challenge, otpStr) {
  const code = String(otpStr || "").trim();
  if (challenge?.provider === "twilio_verify" && env.twilioAccountSid && env.twilioAuthToken && env.twilioVerifyServiceSid) {
    if (!/^\d{4,10}$/.test(code)) return false;
    const url = `https://verify.twilio.com/v2/Services/${encodeURIComponent(env.twilioVerifyServiceSid)}/VerificationCheck`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ To: challenge.value, Code: code })
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => null);
    return data?.status === "approved";
  }
  const isDevMatch = env.otpDevMode && !env.isProduction && Boolean(challenge?.raw_otp_dev) && code === String(challenge.raw_otp_dev);
  return isDevMatch || verifyOtpHash(challenge, code);
}

const PASSWORD_SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
function deriveScrypt(password, salt, keyLength, options) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), salt, keyLength, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await deriveScrypt(password, salt, 64, PASSWORD_SCRYPT);
  return `scrypt$${PASSWORD_SCRYPT.N}$${PASSWORD_SCRYPT.r}$${PASSWORD_SCRYPT.p}$${salt}$${derived.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
  const rawHash = String(storedHash || "");
  const parts = rawHash.split("$");
  let salt = "";
  let keyHex = "";
  let options = PASSWORD_SCRYPT;
  if (parts.length === 6 && parts[0] === "scrypt") {
    const [, nText, rText, pText, parsedSalt, parsedKey] = parts;
    if (nText !== String(PASSWORD_SCRYPT.N) || rText !== String(PASSWORD_SCRYPT.r) || pText !== String(PASSWORD_SCRYPT.p)) return false;
    salt = parsedSalt;
    keyHex = parsedKey;
  } else {
    const legacyParts = rawHash.split(":");
    if (legacyParts.length === 2) {
      [salt, keyHex] = legacyParts;
      options = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
    } else return false;
  }
  if (!/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(keyHex)) return false;
  try {
    const storedBuf = Buffer.from(keyHex, "hex");
    const derived = await deriveScrypt(password, salt, storedBuf.length, options);
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

const dummyPasswordHashPromise = hashPassword(crypto.randomBytes(32).toString("hex"));

function normalizePhoneValue(phone) {
  const compact = String(phone || "").replace(/[\s\-()]/g, "");
  if (/^[6-9]\d{9}$/.test(compact)) return `+91${compact}`;
  if (/^91[6-9]\d{9}$/.test(compact)) return `+${compact}`;
  return compact;
}

function normalizeIdentity({ identifier, email, phone } = {}) {
  const rawId = String(identifier || "").trim();
  const emailCandidate = String(email || (rawId.includes("@") ? rawId : "")).trim().toLowerCase();
  if (emailCandidate) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailCandidate)) return null;
    return { channel: "email", value: emailCandidate };
  }
  const phoneRaw = String(phone || rawId).replace(/[\s\-()]/g, "");
  if (!phoneRaw) return null;
  if (/^[6-9]\d{9}$/.test(phoneRaw)) return { channel: "phone", value: `+91${phoneRaw}` };
  if (/^91[6-9]\d{9}$/.test(phoneRaw)) return { channel: "phone", value: `+${phoneRaw}` };
  if (/^\+[1-9]\d{7,14}$/.test(phoneRaw)) return { channel: "phone", value: phoneRaw };
  return null;
}

function normalizeUsername(value) {
  const username = String(value || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._]{2,23}$/.test(username) && /[a-z]/.test(username) && !/[._]{2}/.test(username) && !/[._]$/.test(username)
    ? username
    : "";
}

function passwordIdentity(body = {}) {
  const identity = normalizeIdentity(body);
  if (identity) return identity;
  const username = normalizeUsername(body.username || body.identifier);
  return username ? { channel: "username", value: username } : null;
}

function createUniqueUsername(users, hint) {
  const safeHint = String(hint || "")
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, "")
    .replace(/[._]{2,}/g, "_")
    .replace(/^[^a-z0-9]+|[._]+$/g, "")
    .slice(0, 24);
  const base = normalizeUsername(safeHint) || "mallmazeuser";
  const existingNames = new Set((users || []).map((user) => normalizeUsername(user?.username)).filter(Boolean));
  if (!existingNames.has(base)) return base;
  for (let suffix = 2; suffix < 100000; suffix += 1) {
    const suffixText = String(suffix);
    const candidate = `${base.slice(0, 24 - suffixText.length)}${suffixText}`;
    if (!existingNames.has(candidate)) return candidate;
  }
  return `mm${crypto.randomBytes(8).toString("hex")}`;
}

let googleJwksCache = { keys: [], expiresAt: 0 };
async function loadGoogleJwks(force = false) {
  if (!force && googleJwksCache.expiresAt > Date.now() && googleJwksCache.keys.length) return googleJwksCache.keys;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error("Google key service is unavailable.");
  const data = await response.json();
  const cacheHeader = response.headers.get("cache-control") || "";
  const maxAge = Number(cacheHeader.match(/max-age=(\d+)/i)?.[1] || 3600);
  const keys = Array.isArray(data.keys) ? data.keys : [];
  if (!keys.length) throw new Error("Google returned no signing keys.");
  googleJwksCache = { keys, expiresAt: Date.now() + Math.max(60, Math.min(maxAge, 21600)) * 1000 };
  return keys;
}

async function verifyGoogleCredential(credential, expectedNonce) {
  if (!env.googleClientId) throw new Error("Google sign-in is not configured.");
  const nonce = String(expectedNonce || "").trim();
  if (nonce.length < 22 || nonce.length > 200) throw new Error("Google sign-in nonce is missing or invalid.");
  const raw = String(credential || "").trim();
  if (!raw || raw.length > 12000) throw new Error("Google credential is missing or invalid.");
  const tokenParts = raw.split(".");
  if (tokenParts.length !== 3) throw new Error("Google credential is invalid.");
  let header;
  try { header = JSON.parse(Buffer.from(tokenParts[0], "base64url").toString("utf8")); }
  catch { throw new Error("Google credential is invalid."); }
  if (header.alg !== "RS256" || !header.kid) throw new Error("Google credential signing method is invalid.");

  let keys = await loadGoogleJwks();
  const isSigningKey = (key) => key.kid === header.kid
    && key.kty === "RSA"
    && (!key.use || key.use === "sig")
    && (!key.alg || key.alg === "RS256");
  let jwk = keys.find(isSigningKey);
  if (!jwk) {
    keys = await loadGoogleJwks(true);
    jwk = keys.find(isSigningKey);
  }
  if (!jwk) throw new Error("Google credential signing key is unknown.");

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const signedContent = `${tokenParts[0]}.${tokenParts[1]}`;
  const signature = Buffer.from(tokenParts[2], "base64url");
  if (!signature.length || !crypto.verify("RSA-SHA256", Buffer.from(signedContent), publicKey, signature)) {
    throw new Error("Google credential signature is invalid.");
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(tokenParts[1], "base64url").toString("utf8")); }
  catch { throw new Error("Google credential claims are invalid."); }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const audienceMatches = payload.aud === env.googleClientId
    || (Array.isArray(payload.aud) && payload.aud.includes(env.googleClientId) && payload.azp === env.googleClientId);
  if (!audienceMatches
    || (payload.azp && payload.azp !== env.googleClientId)
    || !["accounts.google.com", "https://accounts.google.com"].includes(payload.iss)
    || !Number.isFinite(Number(payload.exp))
    || Number(payload.exp) < nowSeconds - 60
    || !Number.isFinite(Number(payload.iat))
    || Number(payload.iat) > nowSeconds + 60
    || !String(payload.sub || "").trim()) {
    throw new Error("Google credential claims are invalid.");
  }
  if (!payload || typeof payload !== "object" || !payload.nonce || String(payload.nonce) !== nonce) {
    throw new Error("Google sign-in nonce did not match.");
  }
  const email = String(payload.email || "").trim().toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === "true";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !emailVerified) {
    throw new Error("Google did not verify this email address.");
  }
  return { ...payload, email };
}

function findUserByIdentity(users, identity) {
  if (!identity) return null;
  return (users || []).find((u) => {
    if (identity.channel === "email") {
      return String(u.email || "").trim().toLowerCase() === identity.value;
    }
    if (identity.channel === "phone") {
      return normalizePhoneValue(u.phone) === identity.value;
    }
    if (identity.channel === "username") {
      return normalizeUsername(u.username) === identity.value;
    }
    return false;
  }) || null;
}

function parseEmailSender(value) {
  const rawValue = String(value || "").trim();
  const match = rawValue.match(/^(.*?)\s*<([^>]+)>$/);
  if (!match) return { name: "MallMaze", email: rawValue || "no-reply@mallmaze.in" };
  return { name: match[1].trim() || "MallMaze", email: match[2].trim() };
}

function otpOriginHost() {
  try {
    return new URL(env.appOrigin).hostname || "";
  } catch {
    return "";
  }
}

function otpText(otp) {
  const base = `Your MallMaze security code is ${otp}. It expires in 5 minutes. Do not share this code with anyone.`;
  const host = otpOriginHost();
  return host && host !== "localhost" ? `${base}\n\n@${host} #${otp}` : base;
}

function otpHtml(otp) {
  return `
    <div style="font-family:Inter,Arial,sans-serif;line-height:1.5;color:#0f172a">
      <h2 style="margin:0 0 12px">Your MallMaze OTP</h2>
      <p style="margin:0 0 16px">Use this 6-digit code to verify your MallMaze account action:</p>
      <div style="display:inline-block;font-size:28px;font-weight:800;letter-spacing:8px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px">${otp}</div>
      <p style="margin:16px 0 0;color:#64748b;font-size:13px">This code expires in 5 minutes. Do not share it with anyone.</p>
    </div>
  `;
}

async function postJson(url, payload, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload)
  });
  const body = await response.text().catch(() => "");
  if (!response.ok) throw new Error(`Provider request failed (${response.status}): ${body.slice(0, 180)}`);
  return body;
}

function effectiveEmailSender() {
  if (env.otpEmailFrom) return env.otpEmailFrom;
  if (env.smtpUser && env.smtpUser.includes("@")) return `MallMaze <${env.smtpUser}>`;
  return "MallMaze <no-reply@mallmaze.in>";
}

function hasEmailOtpProvider() {
  return Boolean(
    env.emailOtpWebhookUrl ||
    env.resendApiKey ||
    env.sendgridApiKey ||
    env.brevoApiKey ||
    (env.smtpHost && env.smtpUser && env.smtpPass)
  );
}

function hasSmsOtpProvider() {
  return Boolean(
    env.smsOtpWebhookUrl ||
    (env.twilioAccountSid && env.twilioAuthToken && (env.twilioVerifyServiceSid || env.twilioFromNumber)) ||
    env.fast2SmsApiKey ||
    (env.msg91AuthKey && env.msg91TemplateId)
  );
}

async function sendSmtpMail({ host, port, user, pass, secure, from, to, subject, text, html }) {
  const fromAddr = parseEmailSender(from);
  const useImplicitTls = Boolean(secure || Number(port) === 465);
  const targetPort = Number(port) || (useImplicitTls ? 465 : 587);
  const boundary = `mm-${crypto.randomBytes(12).toString("hex")}`;

  const connectSocket = () => new Promise((resolve, reject) => {
    const sock = useImplicitTls
      ? tls.connect({ host, port: targetPort, servername: host, family: 4 }, () => resolve(sock))
      : net.connect({ host, port: targetPort, family: 4 }, () => resolve(sock));
    sock.setTimeout(10000, () => sock.destroy(new Error(`SMTP connection to ${host}:${targetPort} timed out (outbound SMTP ports may be blocked on free hosting; use BREVO_API_KEY or RESEND_API_KEY over HTTPS).`)));
    sock.once("error", (err) => {
      const detail = err?.message || err?.errors?.[0]?.message || err?.code || "SMTP connection failed";
      reject(new Error(`SMTP error (${host}:${targetPort}): ${detail}`));
    });
  });

  let sock = await connectSocket();
  let buffer = "";
  let currentWaiter = null;

  const attachReader = (targetSocket) => {
    buffer = "";
    targetSocket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      while (currentWaiter) {
        const lines = buffer.split("\r\n");
        if (lines.length < 2) break;
        let complete = false;
        const collected = [];
        for (let i = 0; i < lines.length - 1; i += 1) {
          const line = lines[i];
          collected.push(line);
          if (/^\d{3} /.test(line)) {
            buffer = lines.slice(i + 1).join("\r\n");
            complete = true;
            break;
          }
        }
        if (!complete) break;
        const waiter = currentWaiter;
        currentWaiter = null;
        waiter.resolve(collected.join("\n"));
      }
    });
    targetSocket.once("error", (err) => {
      if (currentWaiter) {
        const waiter = currentWaiter;
        currentWaiter = null;
        waiter.reject(err);
      }
    });
    targetSocket.once("close", () => {
      if (currentWaiter) {
        const waiter = currentWaiter;
        currentWaiter = null;
        waiter.reject(new Error("SMTP connection closed unexpectedly"));
      }
    });
  };

  const readReply = () => new Promise((resolve, reject) => {
    currentWaiter = { resolve, reject };
  });

  const sendCmd = async (cmd, expectedPrefixes) => {
    const replyPromise = readReply();
    sock.write(`${cmd}\r\n`);
    const reply = await replyPromise;
    const code = reply.slice(0, 3);
    if (!expectedPrefixes.includes(code)) {
      throw new Error(`SMTP error on command (${code}): ${reply.slice(0, 140)}`);
    }
    return reply;
  };

  try {
    attachReader(sock);
    const greeting = await readReply();
    if (!greeting.startsWith("220")) throw new Error(`SMTP greeting rejected: ${greeting.slice(0, 120)}`);

    const ehloHost = otpOriginHost() || "localhost";
    const ehloReply = await sendCmd(`EHLO ${ehloHost}`, ["250"]);
    if (!useImplicitTls && /STARTTLS/i.test(ehloReply)) {
      await sendCmd("STARTTLS", ["220"]);
      sock.removeAllListeners("data");
      sock = await new Promise((resolve, reject) => {
        const tlsSock = tls.connect({ socket: sock, servername: host }, () => resolve(tlsSock));
        tlsSock.setTimeout(15000, () => tlsSock.destroy(new Error("SMTP STARTTLS timed out")));
        tlsSock.once("error", reject);
      });
      attachReader(sock);
      await sendCmd(`EHLO ${ehloHost}`, ["250"]);
    }

    await sendCmd("AUTH LOGIN", ["334"]);
    await sendCmd(Buffer.from(user, "utf8").toString("base64"), ["334"]);
    await sendCmd(Buffer.from(pass, "utf8").toString("base64"), ["235"]);
    await sendCmd(`MAIL FROM:<${fromAddr.email}>`, ["250"]);
    await sendCmd(`RCPT TO:<${to}>`, ["250", "251"]);
    await sendCmd("DATA", ["354"]);

    const safeFromName = fromAddr.name.replace(/[\r\n"]/g, "");
    const rawMime = [
      `From: "${safeFromName}" <${fromAddr.email}>`,
      `To: <${to}>`,
      `Subject: ${String(subject || "Your MallMaze OTP").replace(/[\r\n]+/g, " ")}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(text, "utf8").toString("base64").replace(/.{1,76}/g, (m) => `${m}\r\n`).trimEnd(),
      "",
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(html, "utf8").toString("base64").replace(/.{1,76}/g, (m) => `${m}\r\n`).trimEnd(),
      "",
      `--${boundary}--`
    ]
      .join("\r\n")
      .split("\r\n")
      .map((line) => (line.startsWith(".") ? `.${line}` : line))
      .join("\r\n");

    const dataReplyPromise = readReply();
    sock.write(`${rawMime}\r\n.\r\n`);
    const dataReply = await dataReplyPromise;
    if (!dataReply.startsWith("250")) throw new Error(`SMTP DATA rejected: ${dataReply.slice(0, 140)}`);
    await sendCmd("QUIT", ["221"]).catch(() => {});
  } finally {
    sock.destroy();
  }
}

async function sendEmailOtp(to, otp) {
  const sender = effectiveEmailSender();
  const payload = { channel: "email", to, otp, text: otpText(otp), subject: "Your MallMaze OTP", expires_in_seconds: 300 };

  if (env.emailOtpWebhookUrl) {
    const headers = env.emailOtpWebhookToken ? { authorization: `Bearer ${env.emailOtpWebhookToken}` } : {};
    await postJson(env.emailOtpWebhookUrl, payload, headers);
    return { delivered: true, provider: "email_webhook" };
  }

  if (env.resendApiKey) {
    await postJson("https://api.resend.com/emails", {
      from: sender,
      to: [to],
      subject: payload.subject,
      text: payload.text,
      html: otpHtml(otp)
    }, { authorization: `Bearer ${env.resendApiKey}` });
    return { delivered: true, provider: "resend" };
  }

  if (env.sendgridApiKey) {
    const from = parseEmailSender(sender);
    await postJson("https://api.sendgrid.com/v3/mail/send", {
      personalizations: [{ to: [{ email: to }] }],
      from,
      subject: payload.subject,
      content: [
        { type: "text/plain", value: payload.text },
        { type: "text/html", value: otpHtml(otp) }
      ]
    }, { authorization: `Bearer ${env.sendgridApiKey}` });
    return { delivered: true, provider: "sendgrid" };
  }

  if (env.brevoApiKey) {
    const from = parseEmailSender(sender);
    await postJson("https://api.brevo.com/v3/smtp/email", {
      sender: from,
      to: [{ email: to }],
      subject: payload.subject,
      textContent: payload.text,
      htmlContent: otpHtml(otp)
    }, { "api-key": env.brevoApiKey });
    return { delivered: true, provider: "brevo" };
  }

  if (env.smtpHost && env.smtpUser && env.smtpPass) {
    await sendSmtpMail({
      host: env.smtpHost,
      port: env.smtpPort,
      user: env.smtpUser,
      pass: env.smtpPass,
      secure: env.smtpSecure,
      from: sender,
      to,
      subject: payload.subject,
      text: payload.text,
      html: otpHtml(otp)
    });
    return { delivered: true, provider: "smtp" };
  }

  return { delivered: false, provider: "not_configured" };
}

async function sendSmsOtp(to, otp) {
  const payload = { channel: "phone", to, otp, text: otpText(otp), expires_in_seconds: 300 };

  if (env.smsOtpWebhookUrl) {
    const headers = env.smsOtpWebhookToken ? { authorization: `Bearer ${env.smsOtpWebhookToken}` } : {};
    await postJson(env.smsOtpWebhookUrl, payload, headers);
    return { delivered: true, provider: "sms_webhook" };
  }

  if (env.twilioAccountSid && env.twilioAuthToken && env.twilioVerifyServiceSid) {
    const response = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(env.twilioVerifyServiceSid)}/Verifications`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ To: to, Channel: "sms" })
    });
    const body = await response.text().catch(() => "");
    if (!response.ok) throw new Error(`Twilio Verify failed (${response.status}): ${body.slice(0, 180)}`);
    return { delivered: true, provider: "twilio_verify" };
  }

  if (env.twilioAccountSid && env.twilioAuthToken && env.twilioFromNumber) {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.twilioAccountSid)}/Messages.json`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ To: to, From: env.twilioFromNumber, Body: payload.text })
    });
    const body = await response.text().catch(() => "");
    if (!response.ok) throw new Error(`Twilio request failed (${response.status}): ${body.slice(0, 180)}`);
    return { delivered: true, provider: "twilio" };
  }

  if (env.msg91AuthKey && env.msg91TemplateId) {
    await smsBreaker.execute(() => sendMsg91Otp({ phone: to, otp }));
    return { delivered: true, provider: "msg91" };
  }

  if (env.fast2SmsApiKey) {
    const indianMobile = to.replace(/^\+91/, "");
    if (!/^[6-9]\d{9}$/.test(indianMobile)) {
      throw new Error("Fast2SMS supports 10-digit Indian mobile numbers.");
    }
    const callFast2Sms = async (bodyPayload) => {
      const response = await fetch("https://www.fast2sms.com/dev/bulkV2", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: env.fast2SmsApiKey },
        body: JSON.stringify(bodyPayload)
      });
      const raw = await response.text().catch(() => "");
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch { /* ignore */ }
      return { ok: response.ok && parsed?.return !== false, status: response.status, raw, parsed };
    };
    let result = await callFast2Sms({
      route: "otp",
      variables_values: otp,
      numbers: indianMobile
    });
    if (!result.ok && (result.parsed?.status_code === 996 || /website verification/i.test(result.raw))) {
      result = await callFast2Sms({
        route: "q",
        message: payload.text,
        numbers: indianMobile
      });
    }
    if (!result.ok) {
      throw new Error(`Fast2SMS request rejected (${result.status}): ${String(result.parsed?.message || result.raw || "").slice(0, 160)}`);
    }
    return { delivered: true, provider: "fast2sms" };
  }

  return { delivered: false, provider: "not_configured" };
}

async function dispatchOtp(identity, otp) {
  let delivery;
  try {
    delivery = identity.channel === "email"
      ? await sendEmailOtp(identity.value, otp)
      : await sendSmsOtp(identity.value, otp);
  } catch (error) {
    if (!env.otpDevMode) throw error;
    delivery = { delivered: false, provider: "dev_fallback", error: error.message };
  }

  if (!delivery.delivered && !env.otpDevMode) {
    throw new Error(`${identity.channel === "email" ? "Email" : "SMS"} OTP delivery is not configured.`);
  }

  console.log(`[OTP ${delivery.delivered ? "SENT" : "DEV"}] Channel: ${identity.channel.toUpperCase()} | Provider: ${delivery.provider}`);
  return delivery;
}

function verifiedPayoutIdentity(user) {
  const email = String(user?.email || "").trim().toLowerCase();
  if (email && user?.email_verified_at) return { channel: "email", value: email };
  const phone = String(user?.phone || "").trim();
  if (phone && user?.phone_verified_at) return { channel: "phone", value: phone };
  return null;
}

function payoutBankInputFingerprint(entityId, body = {}) {
  const bank = extractBankFromBody(body);
  const identity = {
    email: String(body.email || body.owner_email || "").trim().toLowerCase(),
    phone: String(body.phone || body.owner_phone || "").replace(/[^\d+]/g, "")
  };
  const normalized = JSON.stringify({
    entity_id: String(entityId || ""),
    beneficiary_name: bank.beneficiary_name,
    account_number: bank.account_number,
    ifsc_code: bank.ifsc_code,
    account_type: bank.account_type,
    pan: bank.pan,
    business_name: String(body.name || "").trim(),
    owner_name: String(body.owner_name || "").trim(),
    address: String(body.address || "").trim(),
    city: String(body.city || "").trim(),
    state: String(body.state || "").trim(),
    postal_code: String(body.postal_code || "").trim(),
    email: identity.email,
    phone: identity.phone,
    bank_terms_accepted: body.bank_terms_accepted === true,
    razorpay_terms_accepted: body.razorpay_terms_accepted === true
  });
  return crypto.createHmac("sha256", env.jwtSecret).update(`mallmaze:payout-change:v1:${normalized}`).digest("hex");
}

function payoutContactIdentity(body = {}) {
  const email = String(body.email || body.owner_email || "").trim().toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { channel: "email", value: email };
  const phone = String(body.phone || body.owner_phone || "").replace(/[\s()-]/g, "");
  if (/^\+?[1-9]\d{7,14}$/.test(phone)) return { channel: "phone", value: phone };
  return null;
}

async function issuePayoutOtp(db, req, user, entityId, purpose, options = {}) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret) {
    const error = new Error("Razorpay Route is not configured. MallMaze cannot verify or save payout bank details yet.");
    error.status = 503;
    throw error;
  }
  const identity = options.identity || verifiedPayoutIdentity(user);
  if (!identity) {
    const error = new Error(options.identityRequiredMessage || "Verify your account email or phone before changing payout bank details.");
    error.status = 403;
    throw error;
  }
  const ipLimit = await checkRateLimit(`payout-otp-ip:${clientIp(req)}`, 10, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    const error = new Error(`Too many security-code requests. Try again in ${ipLimit.retryAfter}s.`);
    error.status = 429;
    throw error;
  }
  const identityKey = crypto.createHash("sha256").update(`${identity.channel}:${identity.value}`).digest("hex");
  const identityLimit = await checkRateLimit(`payout-otp-identity:${identityKey}`, 5, 15 * 60 * 1000);
  if (!identityLimit.allowed) {
    const error = new Error(`Too many security codes requested. Try again in ${identityLimit.retryAfter}s.`);
    error.status = 429;
    throw error;
  }
  const now = Date.now();
  const recent = (db.otp_challenges || []).find((challenge) =>
    challenge.purpose === purpose && challenge.user_id === user.id && challenge.entity_id === entityId &&
    challenge.bank_fingerprint === options.bankFingerprint && challenge.value === identity.value &&
    !challenge.consumed && now < Number(challenge.expires_at || 0) &&
    now - new Date(challenge.created_at || 0).getTime() < 30 * 1000
  );
  if (recent) return { challenge_id: recent.id, identity, reused: true };

  for (const challenge of db.otp_challenges || []) {
    if (challenge.user_id === user.id && challenge.purpose === purpose && !challenge.consumed) challenge.consumed = true;
  }
  const otp = String(crypto.randomInt(100000, 999999));
  const delivery = await dispatchOtp(identity, otp);
  const id = `otp-${Date.now()}-${crypto.randomBytes(16).toString("hex")}`;
  const challenge = {
    id,
    channel: identity.channel,
    value: identity.value,
    purpose,
    user_id: user.id,
    entity_id: entityId,
    bank_fingerprint: options.bankFingerprint || "",
    otp_hash: `hmac-sha256$${otpDigest(id, otp)}`,
    raw_otp_dev: env.otpDevMode && !env.isProduction ? otp : undefined,
    expires_at: now + 5 * 60 * 1000,
    attempts: 0,
    consumed: false,
    created_at: new Date(now).toISOString()
  };
  db.otp_challenges = [challenge, ...(db.otp_challenges || [])];
  return { challenge_id: id, identity, delivery, reused: false, dev_otp: env.otpDevMode && !env.isProduction ? otp : undefined };
}

function verifyPayoutOtp(db, challengeId, otp, user, entityId, purpose, expectedBankFingerprint = "") {
  const challenge = (db.otp_challenges || []).find((item) => item.id === String(challengeId || ""));
  if (!challenge || challenge.consumed || Date.now() > Number(challenge.expires_at || 0) ||
      challenge.purpose !== purpose || challenge.user_id !== user.id || challenge.entity_id !== entityId) {
    return { ok: false, error: "Security code expired or does not match this payout change. Request a new code." };
  }
  if (!expectedBankFingerprint || !safeHexEqual(challenge.bank_fingerprint, expectedBankFingerprint)) {
    challenge.consumed = true;
    return { ok: false, error: "Payout details changed after the security code was sent. Request a new code for these details." };
  }
  if (Number(challenge.attempts || 0) >= 5) {
    challenge.consumed = true;
    return { ok: false, error: "Too many incorrect codes. Request a new security code." };
  }
  challenge.attempts = Number(challenge.attempts || 0) + 1;
  const provided = String(otp || "").trim();
  const devMatch = env.otpDevMode && Boolean(challenge.raw_otp_dev) && provided === String(challenge.raw_otp_dev);
  if (!verifyOtpHash(challenge, provided) && !devMatch) {
    if (challenge.attempts >= 5) challenge.consumed = true;
    return { ok: false, error: challenge.consumed ? "Too many incorrect codes. Request a new security code." : "Incorrect security code." };
  }
  challenge.consumed = true;
  challenge.raw_otp_dev = undefined;
  return { ok: true };
}

function computeTotals(items, options = {}) {
  const orderType = String(options.order_type || options.orderType || "delivery").toLowerCase();
  const lineItems = (items || []).map((item) => {
    const qty = Math.max(1, Number(item.qty || item.quantity || 1));
    const unitPaise = Math.max(0, Number(item.unit_amount_paise || Math.round(Number(item.price || 0) * 100)));
    return {
      product_id: String(item.product_id || item.id || ""),
      name: String(item.name || "Product").slice(0, 120),
      qty,
      unit_amount_paise: unitPaise,
      line_total_paise: unitPaise * qty,
      store_id: String(item.store_id || item.storeId || "")
    };
  });
  const subtotalPaise = lineItems.reduce((sum, item) => sum + item.line_total_paise, 0);
  const platformFeePaise = subtotalPaise ? env.platformFeePaise : 0;
  const deliveryFeePaise = subtotalPaise && orderType !== "reserve" ? env.deliveryFeePaise : 0;
  const taxablePaise = subtotalPaise + platformFeePaise + deliveryFeePaise;
  const taxPaise = Math.round((taxablePaise * env.taxBps) / 10000);
  const beforeDiscountPaise = taxablePaise + taxPaise;
  const couponCode = String(options.coupon_code || options.couponCode || "").trim().toUpperCase();
  let couponDiscountPaise = 0;
  if (couponCode === "FIRST50") {
    if (subtotalPaise < 49900) throw new Error("FIRST50 requires a product subtotal of at least ₹499.");
    couponDiscountPaise = 5000;
  } else if (couponCode === "SAVE10") {
    if (subtotalPaise < 99900) throw new Error("SAVE10 requires a product subtotal of at least ₹999.");
    couponDiscountPaise = Math.min(12000, Math.round((beforeDiscountPaise * 0.1) / 100) * 100);
  } else if (couponCode) {
    throw new Error("This coupon is not available.");
  }
  const totalPaise = Math.max(0, beforeDiscountPaise - couponDiscountPaise);
  return { lineItems, subtotalPaise, platformFeePaise, deliveryFeePaise, taxPaise, coupon_code: couponCode, couponDiscountPaise, totalPaise };
}

async function canonicalCheckoutItems(db, requestedItems) {
  if (!Array.isArray(requestedItems) || !requestedItems.length) return [];
  const remote = await readBaseCatalog();
  const mock = readJson(MOCK_DATA_FILE, { products: [] });
  const catalogProducts = mergeById(mock.products, remote.data?.products, db.products);
  const productById = new Map(catalogProducts.map((product) => [String(product.id), product]));
  const quantities = new Map();
  const canonical = requestedItems.map((item) => {
    const productId = String(item.product_id || item.id || "");
    const product = productById.get(productId);
    if (!product || product.is_active === false) throw new Error("A product in your cart is no longer available. Refresh your cart and try again.");
    const qtyRaw = Number(item.qty || item.quantity || 1);
    if (!Number.isInteger(qtyRaw) || qtyRaw < 1 || qtyRaw > 99) throw new Error("Each cart quantity must be between 1 and 99.");
    const storeId = String(product.store_id || product.storeId || "");
    if (!storeId || (item.store_id && String(item.store_id) !== storeId) || (item.storeId && String(item.storeId) !== storeId)) {
      throw new Error("A cart item no longer matches its store. Refresh your cart and try again.");
    }
    const unitPaise = productPricePaise(product);
    if (!Number.isSafeInteger(unitPaise) || unitPaise <= 0) throw new Error(`A valid current price is unavailable for ${product.name || "a cart product"}.`);
    const totalQty = (quantities.get(productId) || 0) + qtyRaw;
    if (totalQty > 99) throw new Error(`${product.name || "A cart product"} quantity cannot exceed 99.`);
    quantities.set(productId, totalQty);
    return {
      product_id: productId,
      name: String(product.name || item.name || "Product").slice(0, 120),
      qty: qtyRaw,
      unit_amount_paise: unitPaise,
      store_id: storeId
    };
  });
  for (const [key, qty] of quantities) {
    const product = productById.get(key);
    const stockValue = product?.stock_qty ?? product?.stock ?? product?.stockCount;
    const available = Number(stockValue);
    if (!Number.isFinite(available) || available < 0) {
      throw new Error(`${product?.name || "A cart product"} inventory could not be confirmed. Refresh and try again.`);
    }
    if (qty > Math.floor(available)) {
      throw new Error(`${product?.name || "A cart product"} has only ${Math.max(0, Math.floor(available))} available.`);
    }
  }
  return canonical;
}

function computeScanTotals(items) {
  const lineItems = (items || []).map((item) => {
    const qty = Math.max(1, Number(item.qty || item.quantity || 1));
    const unitPaise = Math.max(0, Number(item.unit_amount_paise || Math.round(Number(item.price || item.price_inr || 0) * 100)));
    return {
      product_id: String(item.product_id || item.id || ""),
      code: String(item.code || item.product_id || item.id || ""),
      name: String(item.name || "Scanned item").slice(0, 120),
      qty,
      unit_amount_paise: unitPaise,
      line_total_paise: unitPaise * qty
    };
  });
  const subtotalPaise = lineItems.reduce((sum, item) => sum + item.line_total_paise, 0);
  return { lineItems, subtotalPaise, totalPaise: subtotalPaise };
}

function publicScanReceipt(receipt) {
  return {
    ...receipt,
    total_inr: Math.round(Number(receipt.total_paise || 0) / 100)
  };
}

async function createRazorpayOrder({ amount, receipt, notes, transfers }) {
  return createRazorpayOrderWithTransfers({ amount, receipt, notes, transfers, allowMock: env.allowMockPayments }, razorpayCreds());
}

function verifyRazorpaySignature(orderId, paymentId, signature) {
  if (!env.razorpayKeySecret) return String(orderId || "").startsWith("order_mock_");
  const expected = crypto
    .createHmac("sha256", env.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  const actual = Buffer.from(String(signature || ""));
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length) return false;
  return crypto.timingSafeEqual(actual, wanted);
}

function deliveryPlanForOrder(order) {
  const lane = order.totals.totalPaise >= 200000 ? "assisted-handoff" : "standard-local";
  return {
    id: `DEL-${Date.now()}`,
    order_id: order.id,
    provider: process.env.DELIVERY_PROVIDER || "manual_ops",
    lane,
    status: "ready_for_assignment",
    pickup_type: "store_handoff",
    customer_otp_required: true,
    estimated_minutes: lane === "assisted-handoff" ? 75 : 45,
    created_at: new Date().toISOString()
  };
}

function deliveryForOrder(db, orderId) {
  return (db.delivery_jobs || []).find((job) => String(job.order_id) === String(orderId)) || null;
}

function publicOrder(db, order, { includePayout = false } = {}) {
  const delivery = deliveryForOrder(db, order.id);
  const { payout_transfers, payout_splits, payout_allocation, delivery_partner_id, ...safeOrder } = order;
  return {
    ...safeOrder,
    ...(includePayout ? { payout_transfers, payout_splits, payout_allocation, delivery_partner_id } : {}),
    delivery,
    delivery_job_id: delivery?.id || "",
    total_paise: order.totals?.totalPaise || 0
  };
}

function payoutLedgerRecord(payout, recipientName = "") {
  return {
    id: String(payout.id || ""),
    store_id: String(payout.store_id || ""),
    recipient_type: payout.recipient_type === "delivery_partner" ? "delivery_partner" : "store",
    delivery_partner_id: String(payout.delivery_partner_id || ""),
    store_name: String(recipientName || payout.store_name || ""),
    order_id: String(payout.order_id || ""),
    gross_paise: Math.max(0, Math.round(Number(payout.gross_paise || 0))),
    commission_paise: Math.max(0, Math.round(Number(payout.commission_paise || 0))),
    net_payable_paise: Math.max(0, Math.round(Number(payout.net_payable_paise || 0))),
    status: String(payout.status || "pending"),
    razorpay_transfer_id: String(payout.razorpay_transfer_id || ""),
    hold_until: payout.hold_until || null,
    settled_at: payout.settled_at || null,
    created_at: payout.created_at || "",
    updated_at: payout.updated_at || "",
    gross_inr: Number((Number(payout.gross_paise || 0) / 100).toFixed(2)),
    net_inr: Number((Number(payout.net_payable_paise || 0) / 100).toFixed(2)),
    commission_inr: Number((Number(payout.commission_paise || 0) / 100).toFixed(2))
  };
}

function orderEvents(db, order) {
  const events = [];
  const delivery = deliveryForOrder(db, order.id);
  events.push({
    id: `${order.id}-created`,
    order_id: order.id,
    event: "order_created",
    payload: { status: order.status, payment_status: order.payment_status },
    created_at: order.created_at
  });
  if (order.payment_status) {
    events.push({
      id: `${order.id}-payment-${order.payment_status}`,
      order_id: order.id,
      event: `payment_${order.payment_status}`,
      payload: { razorpay_order_id: order.razorpay_order_id, razorpay_payment_id: order.razorpay_payment_id || "" },
      created_at: order.paid_at || order.created_at
    });
  }
  if (delivery) {
    events.push({
      id: `${delivery.id}-delivery`,
      order_id: order.id,
      event: "delivery_ready_for_assignment",
      payload: { provider: delivery.provider, lane: delivery.lane, eta_minutes: delivery.estimated_minutes },
      created_at: delivery.created_at
    });
  }
  return events.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

function requireShopAccess(req, db, storeId) {
  const gate = requireAuth(req, db);
  if (gate.error) return gate;
  const uid = gate.user.sub || gate.user.id;
  const role = String(gate.user.role || "").toLowerCase();
  if (role === "admin" || storeOwnedBy(db, storeId, uid)) return gate;
  return { error: "Store owner access required", status: 403 };
}

function storeIsVerified(store) {
  if (store.mallId || store.mall_id) return true;
  const verification = String(store.verification_status || store.verificationStatus || "").toLowerCase();
  const status = String(store.status || "").toLowerCase();
  if (verification === "verified" || verification === "active" || status === "verified" || status === "active") return true;
  if (!verification && !status) return true;
  return false;
}

function isBusinessRegistrationApplication(store) {
  if (String(store?.registration_source || "") === "business_verification_wizard") return true;
  // Earlier records could lose registration_source during normalization while
  // keeping their application fields. Keep those records on the same review
  // path so a legacy-shaped pending application cannot bypass mobile/GST checks.
  return Boolean(store?.application_status && (
    store?.representative_email || store?.legal_business_name || store?.google_place_id || store?.submitted_at
  ));
}

function isSupabasePostgresUrl() {
  const url = String(process.env.DATABASE_URL || "").toLowerCase();
  return url.includes("supabase.co") || url.includes("supabase.com");
}

async function selectPgCatalogTable(pool, tableName) {
  const allowed = new Set(["stores", "products", "malls"]);
  if (!allowed.has(tableName)) return [];
  try {
    const result = await pool.query(`select * from public.${tableName} limit 1000`);
    return Array.isArray(result.rows) ? result.rows : [];
  } catch (err) {
    // Table may not exist yet on a fresh database (42P01 = undefined_table)
    if (err?.code === "42P01") return [];
    throw err;
  }
}

function mapSupabaseMall(row) {
  return {
    ...row,
    location: row.address || row.city || "",
    image: row.image_url || row.image || ""
  };
}

const DEFAULT_STORE_BRANDING = {
  "23ec95a9-6aa2-4867-a83c-5f9ca80f58b2": {
    slug: "raj-electronics",
    brand_color: "#2545e6",
    style_preset: "bold",
    headline: "Upgrade your sound and screen",
    cta_text: "Shop electronics",
    banner_url: "/assets/media/store-banners/raj-electronics-desktop.webp",
    phone_banner_url: "/assets/media/store-banners/raj-electronics-phone.webp"
  },
  "60938443-df06-425a-8e2f-6a63920dbe58": {
    slug: "trendy-threads",
    brand_color: "#d91f26",
    style_preset: "elegant",
    headline: "Crafted for every occasion",
    cta_text: "Shop collection",
    banner_url: "/assets/media/store-banners/trendy-threads-desktop.webp",
    phone_banner_url: "/assets/media/store-banners/trendy-threads-phone.webp"
  },
  "2bc92aaa-54cc-4bc2-a120-b38c2a7b2fc8": {
    slug: "balaji-super-bazaar",
    brand_color: "#0f766e",
    style_preset: "fresh",
    headline: "Fresh essentials, delivered today",
    cta_text: "Shop groceries",
    banner_url: "/assets/media/store-banners/balaji-super-bazaar-desktop.webp",
    phone_banner_url: "/assets/media/store-banners/balaji-super-bazaar-phone.webp"
  }
};

function applyDefaultStoreBranding(store) {
  if (!store || typeof store !== "object") return store;
  const defaults = DEFAULT_STORE_BRANDING[String(store.id || "").trim()];
  if (!defaults) return store;
  const next = { ...store };
  for (const [k, v] of Object.entries(defaults)) {
    if (!String(next[k] || "").trim()) {
      next[k] = v;
    }
  }
  return next;
}

function mapSupabaseStore(row) {
  const city = String(row.city || "").trim();
  const {
    bank, account_number, pan, owner_email, owner_phone, owner_user_id, payout_account_ref,
    payout_bank_fingerprint, payout_status, bank_verification_status, payout_provider_status,
    payout_verified_at, payout_error, payout_mock, ...publicFields
  } = row;
  return applyDefaultStoreBranding({
    ...publicFields,
    mallId: publicFields.mall_id || publicFields.mallId || "",
    image: publicFields.image_url || publicFields.image || "",
    banner_url: publicFields.banner_url || publicFields.image_url || "",
    address: publicFields.address || [publicFields.area, city, publicFields.state].filter(Boolean).join(", "),
    city
  });
}

function mapSupabaseProduct(row) {
  const stock = row.stock_qty ?? row.stock ?? row.stockCount;
  return {
    ...row,
    mallId: row.mall_id || row.mallId || "",
    storeId: row.store_id || row.storeId || "",
    stock_qty: stock == null || stock === "" ? 25 : stock,
    image: row.image_url || row.image || ""
  };
}

let baseCatalogCache = { at: 0, data: null, error: "" };

async function readBaseCatalog() {
  if (process.env.JEST_WORKER_ID || !usePostgres()) {
    return { data: null, error: "not-configured" };
  }
  const now = Date.now();
  if (now - baseCatalogCache.at < 20000 && (baseCatalogCache.data || baseCatalogCache.error)) {
    return baseCatalogCache;
  }
  try {
    const pool = await getPgPool();
    const [stores, products, malls] = await dbBreaker.execute(() => Promise.all([
      selectPgCatalogTable(pool, "stores"),
      selectPgCatalogTable(pool, "products"),
      selectPgCatalogTable(pool, "malls")
    ]));
    baseCatalogCache = {
      at: now,
      error: "",
      data: {
        stores: stores.map(mapSupabaseStore),
        products: products.map(mapSupabaseProduct),
        malls: malls.map(mapSupabaseMall)
      }
    };
  } catch (err) {
    baseCatalogCache = { at: now, data: null, error: err.message || String(err) };
  }
  return baseCatalogCache;
}

function mergeById(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const item of list || []) {
      if (!item || item.id == null || item.id === "") continue;
      map.set(String(item.id), item);
    }
  }
  return Array.from(map.values());
}

function checkoutStoreRegistry(db, remote) {
  const remoteData = remote?.data;
  const useRemote = Boolean(remoteData && ((remoteData.stores || []).length || (remoteData.products || []).length));
  const mock = useRemote ? { stores: [] } : readJson(MOCK_DATA_FILE, { stores: [] });
  return mergeById(mock.stores, remoteData?.stores, db.stores);
}

function validateCheckoutStoreIds(storeIds, stores) {
  const byId = new Map((stores || []).map((store) => [String(store.id || ""), store]));
  const ids = [...new Set((storeIds || []).map(String).filter(Boolean))];
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) {
    return { ok: false, error: `Unknown store in cart: ${missing.join(", ")}` };
  }
  const unverified = ids
    .map((id) => byId.get(id))
    .filter((store) => store && !storeIsVerified(store));
  if (unverified.length && !isRazorpayTestMode()) {
    return {
      ok: false,
      error: `${unverified.map((s) => s.name || s.id).join(", ")} is pending MallMaze verification before accepting live online orders.`
    };
  }
  return { ok: true };
}

function checkoutPayoutReadiness(db, storeIds, storeRegistry = []) {
  const registeredIds = new Set((db.stores || []).map((store) => String(store.id || "")));
  const catalogById = new Map((storeRegistry || []).map((store) => [String(store.id || ""), store]));
  const missingSetup = [...new Set((storeIds || []).map(String).filter(Boolean))].filter((id) => !registeredIds.has(id));
  if (missingSetup.length) {
    const names = missingSetup.map((id) => catalogById.get(id)?.name || id);
    return {
      ok: false,
      error: `Store payout setup is incomplete for ${names.join(", ")}. Complete the store's MallMaze payout setup before accepting live payments.`
    };
  }
  return assertStoresPayoutReady(db, storeIds);
}

function isRazorpayTestMode() {
  return /^rzp_test_/i.test(String(env.razorpayKeyId || "").trim());
}

function filterPublicCatalog(stores, products, options = {}) {
  const city = String(options.city || "").trim().toLowerCase();
  const verifiedOnly = options.verifiedOnly !== false;
  let filteredStores = stores.filter((s) => {
    if (verifiedOnly && !storeIsVerified(s)) return false;
    if (city) {
      const loc = `${s.city || ""} ${s.address || ""}`.toLowerCase();
      const mallLoc = String(s.location || "").toLowerCase();
      if (!loc.includes(city) && !mallLoc.includes(city) && !s.mallId) return false;
    }
    return true;
  });
  const storeIds = new Set(filteredStores.map((s) => String(s.id)));
  let filteredProducts = products.filter((p) => {
    const sid = String(p.store_id || p.storeId || "");
    if (sid && storeIds.size && !storeIds.has(sid) && !p.mallId) return false;
    if (city && String(p.city || "").toLowerCase() && !String(p.city || "").toLowerCase().includes(city)) return false;
    return p.is_active !== false;
  });
  return { stores: filteredStores, products: filteredProducts };
}

function publicCatalogStore(store) {
  const {
    bank, account_number, pan, owner_email, owner_phone, owner_user_id, verification_doc,
    business_documents, business_documents_metadata, legal_business_name, business_type, business_email, business_phone,
    gstin, gst_verification_status, gst_verification_checked_at, gst_verification_result, gst_name_match, google_place_id, google_place_name,
    formatted_address, representative_name, representative_email, representative_phone, representative_relationship,
    representative_email_verified, representative_phone_verified, application_status, duplicate_review, potential_duplicates, application_audit,
    access_requests, additional_information_request, rejected_at, rejection_reason, suspended_at, suspension_reason, submitted_at, registration_source,
    payout_account_ref, payout_bank_fingerprint, payout_status, bank_verification_status,
    payout_provider_status, payout_verified_at, payout_error, payout_mock,
    verification_evidence_type, verification_evidence_note, verification_evidence_reviewed_by,
    verification_evidence_reviewed_at, verification_evidence_document_ids, ...publicFields
  } = store || {};
  return applyDefaultStoreBranding({ ...publicFields, offers_reserve: true });
}

async function getCatalogVersion() {
  const v = await cacheGet("catalog:ver");
  return Number(v || 1);
}

async function invalidateCatalogCache(keys = []) {
  baseCatalogCache.at = 0;
  const nextVer = Date.now();
  await cacheSet("catalog:ver", nextVer, 86400);
  for (const key of keys) {
    const clean = String(key || "").trim().toLowerCase();
    if (clean) await cacheDel(`store:by-slug:${clean}`);
  }
}

function productReviewSummary(rows = []) {
  const published = rows.filter((row) => String(row?.status || "published") === "published");
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let total = 0;
  for (const row of published) {
    const rating = Number(row.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) continue;
    distribution[rating] += 1;
    total += rating;
  }
  const count = Object.values(distribution).reduce((sum, value) => sum + value, 0);
  return {
    average_rating: count ? Math.round((total / count) * 10) / 10 : 0,
    review_count: count,
    rating_distribution: distribution
  };
}

function reviewerDisplayName(user) {
  const parts = String(user?.name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "MallMaze shopper";
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

function publicProductReview(review, db) {
  const user = (db.users || []).find((item) => String(item.id) === String(review.user_id));
  return {
    id: String(review.id || ""),
    product_id: String(review.product_id || ""),
    rating: Number(review.rating || 0),
    title: String(review.title || ""),
    body: String(review.body || ""),
    reviewer_name: reviewerDisplayName(user),
    verified_purchase: true,
    created_at: review.created_at || "",
    updated_at: review.updated_at || review.created_at || ""
  };
}

function orderItems(order) {
  return [order?.items, order?.line_items, order?.totals?.lineItems, order?.totals?.line_items]
    .filter(Array.isArray)
    .flat();
}

function itemIncludesProduct(item, productId) {
  return String(item?.product_id || item?.productId || item?.id || "") === String(productId);
}

function verifiedPurchaseForProduct(db, userId, productId) {
  const deliveryJobs = db.delivery_jobs || [];
  for (const order of db.orders || []) {
    if (String(order?.customer_id || order?.user_id || "") !== String(userId)) continue;
    if (!orderItems(order).some((item) => itemIncludesProduct(item, productId))) continue;
    const status = String(order.status || "").toLowerCase();
    const paymentStatus = String(order.payment_status || "").toLowerCase();
    const deliveryStatus = deliveryJobs
      .filter((job) => String(job.order_id || "") === String(order.id || ""))
      .map((job) => String(job.status || "").toLowerCase());
    const received = status === "delivered"
      || deliveryStatus.some((value) => ["delivered", "completed"].includes(value))
      || (status === "completed" && ["paid", "completed", "mock_paid"].includes(paymentStatus));
    const cancelledOrRefunded = ["cancelled", "canceled", "refunded"].includes(status)
      || ["refunded", "fully_refunded"].includes(paymentStatus);
    if (received && !cancelledOrRefunded) return { id: String(order.id || ""), source: "order" };
  }

  return null;
}

async function catalogResponse(options = {}) {
  const cityKey = String(options.city || "").trim().toLowerCase() || "all";
  const verifiedKey = options.verifiedOnly !== false ? "verified" : "all";
  const ver = await getCatalogVersion();
  const cacheKey = `catalog:v${ver}:${cityKey}:${verifiedKey}`;
  const cached = await cacheGet(cacheKey);
  if (cached) return cached;

  const remote = await readBaseCatalog();
  const remoteData = remote.data;
  const useRemote = Boolean(remoteData && ((remoteData.stores || []).length || (remoteData.products || []).length));
  const mock = useRemote
    ? { malls: remoteData.malls || [], stores: [], products: [], categories: [], flashDeals: [] }
    : readJson(MOCK_DATA_FILE, { malls: [], stores: [], products: [], categories: [], flashDeals: [] });
  const db = await readDb();
  const stores = mergeById(mock.stores, remoteData?.stores, db.stores);
  const rawProducts = mergeById(mock.products, remoteData?.products, db.products);
  const reviewsByProduct = new Map();
  for (const review of db.product_reviews || []) {
    if (String(review?.status || "published") !== "published") continue;
    const id = String(review.product_id || "");
    if (!id) continue;
    const current = reviewsByProduct.get(id) || [];
    current.push(review);
    reviewsByProduct.set(id, current);
  }
  const products = rawProducts.map((product) => {
    const normalized = publicCatalogProduct(product, stores);
    const actual = reviewsByProduct.get(String(normalized.id)) || [];
    if (!actual.length) return normalized;
    const summary = productReviewSummary(actual);
    return {
      ...normalized,
      rating: summary.average_rating,
      rating_avg: summary.average_rating,
      ratingCount: summary.review_count,
      reviewCount: summary.review_count,
      review_count: summary.review_count,
      verified_rating_count: summary.review_count
    };
  });
  const filtered = filterPublicCatalog(stores, products, {
    city: options.city || "",
    verifiedOnly: options.verifiedOnly !== false
  });
  const cities = Array.from(new Set(stores.map((s) => String(s.city || cityOfAddress(s.address)).trim()).filter(Boolean))).sort();
  const payload = {
    ...mock,
    malls: useRemote ? (remoteData.malls || []) : (mock.malls || []),
    stores: filtered.stores.map(publicCatalogStore),
    products: filtered.products,
    cities,
    source: useRemote ? (isSupabasePostgresUrl() ? "supabase-postgresql" : "postgresql") : "local"
  };
  await cacheSet(cacheKey, payload, 20);
  return payload;
}

function cityOfAddress(address) {
  const parts = String(address || "").split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

function syncStorePartnerRole(db, user) {
  if (!user) return user;
  const currentRole = String(user.role || "").toLowerCase();
  if (currentRole === "admin" || ["shop", "shop_owner", "merchant"].includes(currentRole)) return user;
  const ownsStore = (db.stores || []).some((store) => storeOwnerMatchesUser(store, user));
  if (ownsStore) user.role = "shop";
  return user;
}

function authUser(req, db) {
  const auth = verifyToken(requestAuthHeader(req));
  if (!auth || !auth.sub) return null;
  const user = (db.users || []).find((item) => item.id === auth.sub);
  if (!user) return null;
  if (Number(auth.tv || 1) !== Number(user.token_version || 1)) return null;
  if (auth.jti) {
    const sess = (db.sessions || []).find((s) => s.id === auth.jti && s.user_id === user.id);
    if (!sess || sess.revoked_at || Date.now() > Number(sess.expires_at || 0)) return null;
  }
  syncStorePartnerRole(db, user);
  return { ...auth, ...user, sub: user.id, session_id: auth.jti || "" };
}

function requireAuth(req, db) {
  const user = authUser(req, db);
  if (!user) return { error: "Login required", status: 401 };
  return { user };
}

function requireAdmin(req, db) {
  const gate = requireAuth(req, db);
  if (gate.error) return gate;
  if (String(gate.user.role || "").toLowerCase() !== "admin") return { error: "Admin access required", status: 403 };
  return gate;
}

function storeOwnedBy(db, storeId, userId) {
  const store = (db.stores || []).find((s) => String(s.id) === String(storeId));
  if (!store) return false;
  const user = (db.users || []).find((item) => String(item.id) === String(userId));
  return storeOwnerMatchesUser(store, user);
}

function orderStoreIds(order) {
  return [...new Set([
    order?.store_id,
    ...(Array.isArray(order?.items) ? order.items.map((item) => item.store_id || item.storeId) : [])
  ].map((id) => String(id || "").trim()).filter(Boolean))];
}

function canAccessOrder(db, user, order) {
  if (!user || !order) return false;
  if (String(user.role || "").toLowerCase() === "admin") return true;
  const userId = String(user.id || user.sub || "");
  if (userId && String(order.customer_id || "") === userId) return true;
  return orderStoreIds(order).some((storeId) => storeOwnedBy(db, storeId, userId));
}

function storeOwnerMatchesUser(store, user) {
  if (!store || !user) return false;
  const userId = String(user.id || user.sub || "");
  const ownerUserId = String(store.owner_user_id || "").trim();
  if (ownerUserId) return ownerUserId === userId;

  // Older store records may have the verified owner contact but no MallMaze
  // user ID. Match only verified account contacts and only the explicit owner
  // fields; public store contact details never grant portal access.
  const ownerEmail = String(store.owner_email || "").trim().toLowerCase();
  const userEmail = String(user.email || "").trim().toLowerCase();
  if (ownerEmail && userEmail && user.email_verified_at && ownerEmail === userEmail) return true;

  const ownerPhone = normalizePhoneValue(store.owner_phone);
  const userPhone = normalizePhoneValue(user.phone);
  return Boolean(ownerPhone && userPhone && user.phone_verified_at && ownerPhone === userPhone);
}

function slugifyName(name, id) {
  const base = String(name || 'store').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return base ? `${base}-${id}` : id;
}

function normalizeStorePayload(input) {
  const now = new Date().toISOString();
  const id = String(input.id || `store-${Date.now()}`);
  const bank = input.bank || {};
  const hasBank = bank.account_number || bank.ifsc_code || bank.beneficiary_name
    || input.account_number || input.ifsc_code || input.beneficiary_name;
  return {
    id,
    slug: String(input.slug || slugifyName(input.name, id)).trim(),
    description: String(input.description || "").trim(),
    address_line: String(input.address_line || input.address || "").trim(),
    area: String(input.area || "").trim(),
    country: String(input.country || "India").trim(),
    postal_code: String(input.postal_code || "").trim(),
    latitude: input.latitude != null && !isNaN(Number(input.latitude)) ? Number(input.latitude) : null,
    longitude: input.longitude != null && !isNaN(Number(input.longitude)) ? Number(input.longitude) : null,
    opening_time: String(input.opening_time || "10:00 AM").trim(),
    closing_time: String(input.closing_time || "10:00 PM").trim(),
    qr_public_token: String(input.qr_public_token || crypto.randomBytes(16).toString("hex")).trim(),
    qr_version: Number(input.qr_version || 1),
    qr_enabled: input.qr_enabled !== false,
    qr_created_at: input.qr_created_at || now,
    qr_updated_at: input.qr_updated_at || now,
    name: String(input.name || "Local Store").trim(),
    category: String(input.category || "Local Store").trim(),
    owner_name: String(input.owner_name || input.owner || "").trim(),
    owner_user_id: String(input.owner_user_id || input.ownerUserId || "").trim(),
    owner_email: String(input.owner_email || "").trim().toLowerCase().slice(0, 254),
    owner_phone: String(input.owner_phone || "").trim().slice(0, 30),
    phone: String(input.phone || "").trim(),
    address: String(input.address || "").trim(),
    city: String(input.city || "Hyderabad").trim(),
    state: String(input.state || input.city || "Telangana").trim(),
    hours: String(input.hours || "10:00 AM - 9:00 PM").trim(),
    banner_url: String(input.banner_url || input.banner || "assets/media/hero-mall.jpg").trim(),
    phone_banner_url: String(input.phone_banner_url || input.phoneBannerUrl || "").trim(),
    logo_url: String(input.logo_url || input.logoUrl || "").trim(),
    store_photos: Array.isArray(input.store_photos)
      ? input.store_photos.slice(0, 4).map((photo) => String(photo || "").trim()).filter(Boolean)
      : [],
    headline: String(input.headline || "").trim().slice(0, 120),
    cta_text: String(input.cta_text || input.ctaText || "Shop new arrivals").trim().slice(0, 40),
    brand_color: /^#[0-9a-fA-F]{6}$/.test(String(input.brand_color || input.brandColor || "").trim())
      ? String(input.brand_color || input.brandColor).trim().toLowerCase()
      : "#d91f26",
    style_preset: ["bold", "elegant", "fresh"].includes(String(input.style_preset || input.stylePreset || "bold").toLowerCase())
      ? String(input.style_preset || input.stylePreset || "bold").toLowerCase()
      : "bold",
    offers_delivery: input.offers_delivery !== false && input.offersDelivery !== false,
    offers_reserve: true,
    offers_scan_go: input.offers_scan_go !== false && input.offersScanGo !== false,
    show_hours: input.show_hours !== false && input.showHours !== false,
    is_published: input.is_published !== undefined ? Boolean(input.is_published) : true,
    published_at: input.published_at || null,
    verification_status: String(input.verification_status || input.status || "pending").trim(),
    verification_doc: String(input.verification_doc || input.verificationDoc || "").trim(),
    verification_photo_url: String(input.verification_photo_url || input.verificationPhoto || "").trim(),
    verified_at: input.verified_at || input.verifiedAt || null,
    rejected_at: input.rejected_at || input.rejectedAt || null,
    bank: hasBank ? {
      beneficiary_name: String(bank.beneficiary_name || input.beneficiary_name || input.owner_name || input.owner || "").trim(),
      account_number_masked: bank.account_number_masked || maskAccountNumber(bank.account_number || input.account_number || ""),
      ifsc_code: String(bank.ifsc_code || input.ifsc_code || input.ifsc || "").trim().toUpperCase(),
      account_type: String(bank.account_type || input.account_type || "current").trim().toLowerCase(),
      pan_last4: bank.pan_last4 || (bank.pan || input.pan ? String(bank.pan || input.pan).slice(-4) : "")
    } : null,
    payout_account_ref: String(input.payout_account_ref || "").trim(),
    payout_status: String(input.bank_verification_status || "").toLowerCase() === "verified" && input.payout_account_ref
      ? "active"
      : "pending",
    bank_verification_status: String(input.bank_verification_status || "pending").toLowerCase(),
    payout_provider_status: String(input.payout_provider_status || "pending").toLowerCase(),
    payout_bank_fingerprint: String(input.payout_bank_fingerprint || ""),
    payout_mock: Boolean(input.payout_mock),
    payout_verified_at: input.payout_verified_at || null,
    payout_error: String(input.payout_error || "").trim(),
    payout_updated_at: input.payout_updated_at || null,
    legal_business_name: String(input.legal_business_name || "").trim().slice(0, 200),
    business_type: String(input.business_type || "").trim().slice(0, 60),
    business_email: String(input.business_email || "").trim().toLowerCase().slice(0, 254),
    business_phone: String(input.business_phone || "").trim().slice(0, 30),
    gstin: String(input.gstin || "").trim().toUpperCase().slice(0, 15) || null,
    gst_verification_status: String(input.gst_verification_status || (input.gstin ? "manual_review_required" : "not_applicable")).trim(),
    gst_verification_checked_at: input.gst_verification_checked_at || null,
    gst_verification_result: input.gst_verification_result && typeof input.gst_verification_result === "object" ? input.gst_verification_result : null,
    gst_name_match: input.gst_name_match === true,
    google_place_id: String(input.google_place_id || "").trim().slice(0, 200) || null,
    google_place_name: String(input.google_place_name || "").trim().slice(0, 200),
    formatted_address: String(input.formatted_address || input.address || "").trim().slice(0, 300),
    representative_name: String(input.representative_name || "").trim().slice(0, 100),
    representative_email: String(input.representative_email || "").trim().toLowerCase().slice(0, 254),
    representative_phone: String(input.representative_phone || "").trim().slice(0, 30),
    representative_relationship: String(input.representative_relationship || "").trim().slice(0, 80),
    representative_email_verified: input.representative_email_verified === true,
    representative_phone_verified: input.representative_phone_verified === true,
    verification_evidence_type: String(input.verification_evidence_type || "").trim().slice(0, 40),
    verification_evidence_note: String(input.verification_evidence_note || "").trim().slice(0, 500),
    verification_evidence_reviewed_by: String(input.verification_evidence_reviewed_by || "").trim().slice(0, 120),
    verification_evidence_reviewed_at: input.verification_evidence_reviewed_at || null,
    verification_evidence_document_ids: Array.isArray(input.verification_evidence_document_ids)
      ? input.verification_evidence_document_ids.map((id) => String(id || "").trim()).filter(Boolean).slice(0, 4)
      : [],
    application_status: String(input.application_status || "").trim(),
    registration_source: String(input.registration_source || "").trim().slice(0, 80),
    submitted_at: input.submitted_at || null,
    additional_information_request: String(input.additional_information_request || "").trim().slice(0, 500),
    rejection_reason: String(input.rejection_reason || "").trim().slice(0, 500),
    suspension_reason: String(input.suspension_reason || "").trim().slice(0, 500),
    suspended_at: input.suspended_at || null,
    access_requests: Array.isArray(input.access_requests) ? input.access_requests.slice(-100) : [],
    duplicate_review: input.duplicate_review === true,
    potential_duplicates: Array.isArray(input.potential_duplicates) ? input.potential_duplicates.slice(0, 20) : [],
    application_audit: Array.isArray(input.application_audit) ? input.application_audit.slice(-100) : [],
    business_documents: Array.isArray(input.business_documents) ? input.business_documents : [],
    business_documents_metadata: Array.isArray(input.business_documents_metadata) ? input.business_documents_metadata.slice(0, 4) : [],
    created_at: input.created_at || now,
    updated_at: now
  };
}

async function provisionStoreBankAccount(store, body, authUser) {
  if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
    const err = new Error("Confirm authority to use this bank account and acceptance of Razorpay Route terms before saving payout details.");
    err.code = "BANK_CONSENT_REQUIRED";
    throw err;
  }
  const bank = attachBankToStore(store, body, store);
  const bankErrors = validateBankDetails(bank);
  if (bankErrors.length) {
    const err = new Error(bankErrors.join(". "));
    err.code = "BANK_VALIDATION";
    throw err;
  }
  const contact = {
    email: String(body.owner_email || body.email || authUser?.email || "").trim().toLowerCase(),
    phone: String(body.owner_phone || body.phone || store.phone || authUser?.phone || "").trim()
  };
  try {
    const payout = await provisionStorePayout(store, bank, contact, razorpayCreds(), {
      allowMock: env.allowMockPayments,
      fingerprintSecret: env.jwtSecret,
      tncAccepted: body.razorpay_terms_accepted === true
    });
    Object.assign(store, payout, {
      bank_authorized_at: new Date().toISOString(),
      bank_authorized_by: String(authUser?.sub || authUser?.id || ""),
      razorpay_terms_accepted_at: new Date().toISOString()
    });
  } catch (error) {
    store.payout_status = "failed";
    store.bank_verification_status = "failed";
    store.payout_error = String(error.message || "Payout account setup failed").slice(0, 220);
    store.payout_updated_at = new Date().toISOString();
    throw error;
  }
  return store;
}

function normalizeProductPayload(input) {
  const now = new Date().toISOString();
  const price = Math.max(0, Math.round(Number(input.price_inr || input.price || 0)));
  const original = Math.max(price, Math.round(Number(input.original_price_inr || input.originalPrice || price)));
  const cost = Math.max(0, Math.round(Number(input.cost_price_inr ?? input.cost_price ?? input.costPrice ?? Math.round(price * 0.65))));
  return {
    id: String(input.id || `prod-${Date.now()}`),
    store_id: String(input.store_id || input.storeId || ""),
    name: String(input.name || "Product").trim(),
    category: String(input.category || "").trim(),
    price_inr: price,
    original_price_inr: original,
    cost_price_inr: cost,
    stock_qty: Math.max(0, Math.round(Number(input.stock_qty || input.stock || 0))),
    image_url: String(input.image_url || input.image || "assets/media/hero-mall.jpg").trim(),
    image_attribution: normalizeProductImageAttribution(input.image_attribution || input.imageAttribution),
    color: String(input.color || input.attributes?.color || "").trim().toLowerCase(),
    size: String(input.size || input.attributes?.size || "").trim().toUpperCase(),
    fit: String(input.fit || input.attributes?.fit || "regular").trim().toLowerCase(),
    brand: String(input.brand || "").trim(),
    quality_score: Math.min(100, Math.max(0, Math.round(Number(input.quality_score ?? input.qualityScore ?? 80)))),
    sizes: Array.isArray(input.sizes) ? input.sizes.map(String) : (Array.isArray(input.variants) ? input.variants.map(String) : []),
    variants: Array.isArray(input.variants) ? input.variants.map(String) : [],
    rating: Number(input.rating || 4.4),
    enhanced: Boolean(input.enhanced),
    is_active: input.is_active !== false,
    created_at: input.created_at || now,
    updated_at: now
  };
}

function normalizeProductImageAttribution(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const sourcePage = String(input.source_page_url || "").trim().slice(0, 500);
  const licenseUrl = String(input.license_url || "").trim().slice(0, 500);
  try {
    const source = new URL(sourcePage);
    if (source.protocol !== "https:" || source.hostname !== "commons.wikimedia.org") return null;
    if (licenseUrl) {
      const license = new URL(licenseUrl);
      if (license.protocol !== "https:" || !["creativecommons.org", "www.creativecommons.org"].includes(license.hostname)) return null;
    }
  } catch { return null; }
  return {
    source_name: "Wikimedia Commons",
    source_title: String(input.source_title || "").trim().slice(0, 240),
    source_page_url: sourcePage,
    creator: String(input.creator || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300),
    license: String(input.license || "Public Domain / CC0").trim().slice(0, 100),
    license_url: licenseUrl,
    requires_attribution: Boolean(input.requires_attribution || /\bcc by\b/i.test(String(input.license || "")))
  };
}

function storesWithProducts(db, { includeBank = false } = {}) {
  const products = db.products || [];
  return (db.stores || []).map((store) => publicStore({
    ...store,
    products: products.filter((product) => product.store_id === store.id && product.is_active !== false)
  }, { includeBank }));
}

function publicCatalogProduct(product, stores = []) {
  const storeId = String(product.store_id || product.storeId || "");
  const store = stores.find((item) => String(item.id) === storeId) || {};
  const price = Math.max(0, Math.round(Number(product.price_inr || product.price || 0)));
  const original = Math.max(price, Math.round(Number(product.original_price_inr || product.originalPrice || price)));
  const stock = Math.max(0, Math.round(Number(product.stock_qty || product.stock || product.stockCount || 0)));
  const rawImg = String(product.image_url || product.image || "assets/media/hero-mall.jpg");
  const safeImg = rawImg.includes("photo-1593359677879-a4bb92f4834c")
    ? "/assets/media/products/samsung-qled-tv.webp"
    : rawImg;
  return {
    id: String(product.id || ""),
    storeId,
    store_id: storeId,
    mallId: product.mallId || store.mallId || "",
    name: String(product.name || "Product"),
    category: String(product.category || ""),
    price,
    price_inr: price,
    originalPrice: original,
    original_price_inr: original,
    stockCount: stock,
    stock_qty: stock,
    inStock: stock > 0,
    image: safeImg,
    image_url: safeImg,
    image_attribution: normalizeProductImageAttribution(product.image_attribution || product.imageAttribution),
    store_name: String(product.store_name || product.storeName || store.name || "Local Store"),
    storeName: String(product.store_name || product.storeName || store.name || "Local Store"),
    mallName: product.mallName || store.mallName || "Local Store",
    city: String(product.city || store.city || ""),
    color: String(product.color || "").toLowerCase(),
    size: String(product.size || "").toUpperCase(),
    fit: String(product.fit || "regular").toLowerCase(),
    brand: String(product.brand || ""),
    quality_score: Number(product.quality_score ?? 80),
    sizes: product.sizes || product.variants || [],
    variants: product.variants || product.sizes || [],
    rating: Number(product.verified_rating_count ? (product.rating || product.rating_avg || 0) : 0),
    ratingCount: Math.max(0, Math.round(Number(product.verified_rating_count || 0))),
    reviewCount: Math.max(0, Math.round(Number(product.verified_rating_count || 0))),
    review_count: Math.max(0, Math.round(Number(product.verified_rating_count || 0))),
    verified_rating_count: Math.max(0, Math.round(Number(product.verified_rating_count || 0))),
    verificationStatus: store.verification_status || "verified",
    virtualSource: Boolean(product.virtualSource || store.virtualSource || !store.mallId),
    is_active: product.is_active !== false
  };
}

function recommendationBuckets(catalog, query = {}) {
  const stores = Array.isArray(catalog.stores) ? catalog.stores : [];
  const products = (Array.isArray(catalog.products) ? catalog.products : [])
    .map((product) => publicCatalogProduct(product, stores))
    .filter((product) => product.is_active);
  const category = String(query.category || "").trim().toLowerCase();
  const search = String(query.search || "").trim().toLowerCase();
  const limit = Math.max(4, Math.min(24, Number(query.limit || 12)));
  const base = products.filter((product) => {
    if (category && String(product.category || "").toLowerCase() !== category) return false;
    if (search) {
      const hay = `${product.name} ${product.category} ${product.store_name}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
  const score = (product) => {
    const discount = Math.max(0, product.original_price_inr - product.price_inr);
    return (Number(product.rating || 0) * 20) + Math.min(40, discount / 50) + Math.min(30, product.stock_qty || 0);
  };
  const sorted = [...base].sort((a, b) => score(b) - score(a));
  const deals = [...base]
    .filter((product) => Number(product.original_price_inr || 0) > Number(product.price_inr || 0))
    .sort((a, b) => (b.original_price_inr - b.price_inr) - (a.original_price_inr - a.price_inr));
  const replenished = [...base].filter((product) => product.stock_qty > 0).sort((a, b) => b.stock_qty - a.stock_qty);
  return {
    recommended: sorted.slice(0, limit),
    deals: deals.slice(0, limit),
    in_stock: replenished.slice(0, limit),
    categories: Array.from(new Set(products.map((product) => product.category).filter(Boolean))).sort()
  };
}

function upsertById(list, row) {
  const arr = Array.isArray(list) ? list : [];
  const idx = arr.findIndex((item) => String(item.id) === String(row.id));
  if (idx >= 0) arr[idx] = { ...arr[idx], ...row };
  else arr.unshift(row);
  return arr;
}

function verifyWebhookSignature(rawBody, signature) {
  if (!env.razorpayWebhookSecret) return false;
  const expected = crypto.createHmac("sha256", env.razorpayWebhookSecret).update(rawBody).digest("hex");
  const actual = Buffer.from(String(signature || ""));
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length) return false;
  return crypto.timingSafeEqual(actual, wanted);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 2_000_000) {
        req.destroy();
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}


function calcHaversineDistance(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const nLat1 = Number(lat1), nLon1 = Number(lon1), nLat2 = Number(lat2), nLon2 = Number(lon2);
  if (isNaN(nLat1) || isNaN(nLon1) || isNaN(nLat2) || isNaN(nLon2)) return null;
  const R = 6371; // km
  const dLat = (nLat2 - nLat1) * (Math.PI / 180);
  const dLon = (nLon2 - nLon1) * (Math.PI / 180);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(nLat1 * (Math.PI / 180)) * Math.cos(nLat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function formatDistLabel(distKm) {
  if (distKm == null || isNaN(distKm)) return "Distance unavailable";
  if (distKm < 0.1) return "Within 100m";
  if (distKm < 1) return `${Math.round(distKm * 1000)}m away`;
  if (distKm <= 10) return `${distKm.toFixed(1)} km away`;
  return `${Math.round(distKm)} km away`;
}

const routes = {
  "GET /api/images/providers": async (_req, res) => {
    send(res, 200, { ok: true, providers: defaultImageService.availableProviders() });
  },
  "GET /api/images/matches": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "").trim();
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const storeGate = requireShopAccess(req, db, storeId);
    if (storeGate.error) return send(res, storeGate.status, { error: storeGate.error });
    const userId = String(gate.user.sub || gate.user.id || "");
    const rate = await checkRateLimit(`product-image-search:${userId}`, 30, 60 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader("retry-after", String(rate.retryAfter));
      return send(res, 429, { error: "Image search limit reached. Try again later." });
    }
    try {
      const matches = await searchReusableImages(parsed.searchParams.get("q"), 8);
      send(res, 200, {
        ok: true,
        matches,
        message: matches.length
          ? "Check the model and variant before using a candidate image."
          : "No public-domain or CC0 match was found. Try a brand, model number, or broader product name, or upload your own product photo."
      });
    } catch (error) {
      send(res, error.status || 502, { error: error.message || "Image search is unavailable right now." });
    }
  },
  "POST /api/images/import": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    let body;
    try { body = await readBody(req, 8_000); }
    catch (error) { return send(res, error.status || 400, { error: error.message || "Invalid request body" }); }
    const storeId = String(body.store_id || "").trim();
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const storeGate = requireShopAccess(req, db, storeId);
    if (storeGate.error) return send(res, storeGate.status, { error: storeGate.error });
    const userId = String(gate.user.sub || gate.user.id || "");
    const rate = await checkRateLimit(`product-image-import:${userId}`, 12, 60 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader("retry-after", String(rate.retryAfter));
      return send(res, 429, { error: "Image import limit reached. Try again later." });
    }
    try {
      const imported = await downloadCommonsImage(body.title);
      send(res, 200, {
        ok: true,
        data_url: `data:${imported.mime};base64,${imported.buffer.toString("base64")}`,
        mime: imported.mime,
        attribution: imported.attribution
      });
    } catch (error) {
      send(res, error.status || 502, { error: error.message || "This image could not be imported." });
    }
  },
  "GET /api/stores/nearby": async (_req, res, parsed) => {
    const db = await readDb();
    const q = parsed.searchParams;
    const lat = q.get("lat") ? Number(q.get("lat")) : null;
    const lng = q.get("lng") ? Number(q.get("lng")) : null;
    const radiusKm = Number(q.get("radius_km") || 35);
    const cityFilter = (q.get("city") || "").trim().toLowerCase();
    const areaFilter = (q.get("area") || "").trim().toLowerCase();
    const categoryFilter = (q.get("category") || "").trim().toLowerCase();
    const openNow = q.get("open_now") === "true";

    // Only active and verified stores appear in public discovery
    let list = (db.stores || []).filter((s) => {
      const isVerified = (s.verification_status || "").toLowerCase() === "verified";
      const isActive = (s.status || "active").toLowerCase() === "active";
      return isVerified && isActive;
    });

    if (cityFilter) {
      list = list.filter((s) => (s.city || "").toLowerCase().includes(cityFilter));
    }
    if (areaFilter) {
      list = list.filter((s) => (s.area || "").toLowerCase().includes(areaFilter));
    }
    if (categoryFilter) {
      list = list.filter((s) => (s.category || "").toLowerCase().includes(categoryFilter));
    }

    const storesWithDist = list.map((st) => {
      let distKm = null;
      if (lat != null && lng != null && st.latitude != null && st.longitude != null) {
        distKm = calcHaversineDistance(lat, lng, st.latitude, st.longitude);
      }
      return {
        ...publicStore(st),
        distance_km: distKm != null ? Number(distKm.toFixed(2)) : null,
        distance_label: formatDistLabel(distKm),
        is_open: true // Can be checked against store hours
      };
    });

    let filtered = storesWithDist;
    if (lat != null && lng != null && radiusKm > 0) {
      // Filter within radius if distance is available, or include nearby city matches
      filtered = storesWithDist.filter((s) => s.distance_km == null || s.distance_km <= radiusKm);
      filtered.sort((a, b) => {
        if (a.distance_km == null && b.distance_km == null) return 0;
        if (a.distance_km == null) return 1;
        if (b.distance_km == null) return -1;
        return a.distance_km - b.distance_km;
      });
    }

    send(res, 200, {
      ok: true,
      count: filtered.length,
      user_location: lat != null && lng != null ? { lat, lng } : null,
      stores: filtered
    });
  },

  "GET /api/stores/qr": async (_req, res, parsed) => {
    const db = await readDb();
    const token = (parsed.searchParams.get("token") || "").trim();
    const storeId = (parsed.searchParams.get("id") || "").trim();
    const slug = (parsed.searchParams.get("slug") || "").trim();

    if (!token && !storeId && !slug) {
      return send(res, 400, { error: "Store QR token, id, or slug is required" });
    }

    const store = (db.stores || []).find((s) => {
      if (token && String(s.qr_public_token || "") === token) return true;
      if (storeId && String(s.id) === storeId) return true;
      if (slug && String(s.slug || "") === slug) return true;
      return false;
    });

    if (!store) {
      return send(res, 404, { error: "Store not found" });
    }

    if ((store.status || "active").toLowerCase() !== "active") {
      return send(res, 400, { error: "This store is currently unavailable on MallMaze." });
    }

    if (store.qr_enabled === false) {
      return send(res, 400, { error: "This store QR code is no longer active or has been revoked." });
    }

    const products = (db.products || []).filter((p) => String(p.store_id || p.storeId) === String(store.id));
    send(res, 200, {
      ok: true,
      store: {
        ...publicStore(store),
        products_count: products.length
      }
    });
  },

  "POST /api/stores/qr/regenerate": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });

    const body = await readBody(req);
    const storeId = String(body.store_id || body.id || "").trim();
    if (!storeId) return send(res, 400, { error: "store_id is required" });

    const store = (db.stores || []).find((s) => String(s.id) === storeId);
    if (!store) return send(res, 404, { error: "Store not found" });

    const uid = gate.user.sub || gate.user.id;
    const isOwner = storeOwnedBy(db, storeId, uid);
    const isAdmin = gate.user.role === "admin";
    if (!isOwner && !isAdmin) {
      return send(res, 403, { error: "Unauthorized. Only the store owner or admin can regenerate this QR code." });
    }

    const newToken = crypto.randomBytes(16).toString("hex");
    store.qr_public_token = newToken;
    store.qr_version = (Number(store.qr_version) || 1) + 1;
    store.qr_enabled = true;
    store.qr_updated_at = new Date().toISOString();
    store.updated_at = new Date().toISOString();

    db.stores = upsertById(db.stores, store);
    await writeDb(db);

    send(res, 200, {
      ok: true,
      message: "Store QR code rotated and regenerated successfully.",
      store_id: store.id,
      qr_public_token: newToken,
      qr_version: store.qr_version,
      qr_updated_at: store.qr_updated_at
    });
  },

  "POST /api/shopping-sessions": async (req, res) => {
    const db = await readDb();
    const auth = verifyToken(requestAuthHeader(req));
    const body = await readBody(req);
    const storeId = String(body.store_id || "").trim();
    if (!storeId) return send(res, 400, { error: "store_id is required" });

    const store = (db.stores || []).find((s) => String(s.id) === storeId);
    if (!store) return send(res, 404, { error: "Store not found" });
    if ((store.status || "active").toLowerCase() !== "active") {
      return send(res, 400, { error: "Cannot start a session for an inactive store." });
    }

    if (!db.store_shopping_sessions) db.store_shopping_sessions = [];

    const now = new Date().toISOString();
    const userId = auth?.sub || auth?.id || null;
    const sessionToken = String(body.session_token || crypto.randomBytes(16).toString("hex"));

    // End any prior active session for this user
    if (userId) {
      db.store_shopping_sessions.forEach((sess) => {
        if (sess.user_id === userId && sess.status === "active") {
          sess.status = "ended";
          sess.ended_at = now;
        }
      });
    }

    const newSession = {
      id: `sess-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      user_id: userId,
      store_id: storeId,
      store_name: store.name,
      session_token: sessionToken,
      status: "active",
      started_at: now,
      last_activity_at: now,
      ended_at: null
    };

    db.store_shopping_sessions.push(newSession);
    await writeDb(db);

    send(res, 200, {
      ok: true,
      session: newSession,
      store: publicStore(store)
    });
  },

  "POST /api/shopping-sessions/end": async (req, res) => {
    const db = await readDb();
    const body = await readBody(req);
    const sessionId = String(body.session_id || "").trim();
    const sessionToken = String(body.session_token || "").trim();

    if (!db.store_shopping_sessions) db.store_shopping_sessions = [];

    const session = db.store_shopping_sessions.find((s) =>
      (sessionId && s.id === sessionId) || (sessionToken && s.session_token === sessionToken)
    );

    if (session) {
      session.status = "ended";
      session.ended_at = new Date().toISOString();
      await writeDb(db);
    }

    send(res, 200, { ok: true, message: "Shopping session ended successfully." });
  },

  "GET /api/shopping-sessions/active": async (req, res, parsed) => {
    const db = await readDb();
    const auth = verifyToken(requestAuthHeader(req));
    const token = (parsed.searchParams.get("token") || "").trim();

    if (!db.store_shopping_sessions) db.store_shopping_sessions = [];

    const userId = auth?.sub || auth?.id;
    let active = null;
    if (userId) {
      active = db.store_shopping_sessions.find((s) => s.user_id === userId && s.status === "active");
    }
    if (!active && token) {
      active = db.store_shopping_sessions.find((s) => s.session_token === token && s.status === "active");
    }

    if (!active) {
      return send(res, 200, { ok: true, active: false, session: null });
    }

    const store = (db.stores || []).find((s) => String(s.id) === String(active.store_id));
    send(res, 200, {
      ok: true,
      active: true,
      session: active,
      store: store ? publicStore(store) : null
    });
  },

  "GET /api/metrics": async (_req, res) => {
    const mem = process.memoryUsage();
    send(res, 200, {
      ok: true,
      service: "mallmaze-api",
      uptime_seconds: Math.round(process.uptime()),
      memory_mb: {
        rss: Math.round(mem.rss / 1048576),
        heap_used: Math.round(mem.heapUsed / 1048576),
        heap_total: Math.round(mem.heapTotal / 1048576)
      },
      latency: getLatencySnapshot(),
      breakers: {
        database: dbBreaker.snapshot(),
        sms_otp: smsBreaker.snapshot()
      },
      cache: cacheStatus(),
      jobs: defaultQueue.getStats(),
      database_mode: usePostgres() ? "postgresql" : "local-json"
    });
  },
  "GET /api/ready": async (_req, res) => {
    const started = Date.now();
    let dbOk = true;
    let dbLatencyMs = 0;
    let dbMode = "local-json";
    if (usePostgres()) {
      dbMode = "postgresql";
      const t0 = Date.now();
      try {
        const pool = await getPgPool();
        await pool.query("SELECT 1");
        dbLatencyMs = Date.now() - t0;
      } catch {
        dbOk = false;
        dbLatencyMs = Date.now() - t0;
      }
    }
    const r2 = getR2Config();
    const msg91 = getMsg91Config();
    const status = dbOk ? 200 : 503;
    send(res, status, {
      ok: dbOk,
      service: "mallmaze-api",
      uptime_seconds: Math.round(process.uptime()),
      check_ms: Date.now() - started,
      components: {
        database: { ok: dbOk, mode: dbMode, latency_ms: dbLatencyMs },
        cache: cacheStatus(),
        object_storage: { provider: r2.enabled ? "cloudflare-r2" : "local-disk", enabled: r2.enabled },
        sms_msg91: { configured: msg91.enabled },
        jobs: defaultQueue.getStats(),
        static_serving: String(process.env.DISABLE_STATIC || "").toLowerCase() !== "true"
      }
    });
  },
  "GET /api/health": async (_req, res) => {
    let dbStatus = "local-json";
    let projection = null;
    if (usePostgres()) {
      try {
        const pool = await getPgPool();
        await pool.query("select 1");
        dbStatus = isSupabasePostgresUrl() ? "supabase-postgresql-connected" : "postgresql-connected";
        try {
          const stats = await pool.query(`
            select
              (select jsonb_build_object(
                'stores', coalesce(jsonb_array_length(data->'stores'), 0),
                'products', coalesce(jsonb_array_length(data->'products'), 0),
                'users', coalesce(jsonb_array_length(data->'users'), 0),
                'orders', coalesce(jsonb_array_length(data->'orders'), 0)
              ) from app_state where id = 'default') as app_state,
              (select count(*)::int from mm_stores) as mm_stores,
              (select count(*)::int from mm_products) as mm_products,
              (select count(*)::int from mm_users) as mm_users,
              (select count(*)::int from mm_orders) as mm_orders,
              (select count(*)::int from mallmaze_admin.unverified_stores) as unverified_stores,
              (select count(*)::int from mallmaze_admin.verified_stores) as verified_stores
          `);
          projection = {
            ok: !lastProjectionError,
            error: lastProjectionError || null,
            counts: stats.rows[0] || null
          };
        } catch (statsErr) {
          projection = { ok: false, error: statsErr?.message || String(statsErr), counts: null };
        }
      } catch (err) {
        const detail = err?.message
          || err?.code
          || (Array.isArray(err?.errors) ? err.errors.map((e) => e?.message || e?.code).filter(Boolean).join("; ") : "")
          || String(err || "unknown error");
        dbStatus = "postgresql-error: " + detail;
      }
    }
    const remote = await readBaseCatalog();
    let catalogStatus = "local-mock";
    if (remote.data) {
      catalogStatus = `connected stores=${remote.data.stores.length} products=${remote.data.products.length} malls=${remote.data.malls.length}`;
    } else if (remote.error && remote.error !== "not-configured") {
      catalogStatus = "error: " + remote.error;
    }
    send(res, 200, { ok: true, service: "mallmaze-api", database: dbStatus, catalog: catalogStatus, projection, time: new Date().toISOString() });
  },
  "GET /api/db/overview": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const tables = ["stores", "products", "orders", "users", "stock_events", "delivery_jobs", "reservations", "support_tickets", "feedback", "product_reviews", "scan_receipts"];
    const counts = {};
    for (const t of tables) counts[t] = Array.isArray(db[t]) ? db[t].length : 0;
    send(res, 200, { ok: true, engine: usePostgres() ? "postgresql" : "local-json", counts });
  },
  "GET /api/db/table": async (req, res, parsed) => {
    const allowed = new Set(["stores", "products", "orders", "users", "stock_events", "delivery_jobs", "reservations", "support_tickets", "feedback", "product_reviews", "scan_receipts"]);
    const name = String(parsed.searchParams.get("name") || "stores").trim();
    if (!allowed.has(name)) return send(res, 400, { error: `Unknown table: ${name}` });
    const db = await readDb();
    if (!["stores", "products"].includes(name)) {
      const gate = requireAdmin(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
    }
    const rawRows = Array.isArray(db[name]) ? db[name] : [];
    const rows = rawRows.slice(0, 200).map((row) => {
      if (!row || typeof row !== "object") return row;
      const copy = { ...row };
      delete copy.password_hash;
      delete copy.otp_hash;
      if (copy.bank && typeof copy.bank === "object") {
        copy.bank = { beneficiary_name: copy.bank.beneficiary_name || "", ifsc_code: copy.bank.ifsc_code || "" };
      }
      return copy;
    });
    send(res, 200, { ok: true, table: name, count: rawRows.length, rows });
  },
  "GET /api/version": async (_req, res) => send(res, 200, { ok: true, service: "mallmaze-api", version: "2.1.0", branch: "main", time: new Date().toISOString() }),
  "GET /api/maps/config": async (_req, res) => send(res, 200, {
    ok: true,
    maps_js_api_key: env.googleMapsBrowserKey,
    maps_configured: Boolean(env.googleMapsBrowserKey),
    places_verification_configured: Boolean(env.googlePlacesApiKey)
  }),
  "GET /api/catalog": async (_req, res, parsed) => {
    const full = await catalogResponse({
      city: parsed.searchParams.get("city") || "",
      verifiedOnly: parsed.searchParams.get("all") !== "1"
    });
    const rawLimit = parsed.searchParams.get("limit");
    const rawPage = parsed.searchParams.get("page");
    if (!rawLimit && !rawPage) {
      return send(res, 200, full);
    }
    const limit = Math.min(100, Math.max(1, Math.floor(Number(rawLimit || 20))));
    const page = Math.max(1, Math.floor(Number(rawPage || 1)));
    const allProducts = Array.isArray(full.products) ? full.products : [];
    const total = allProducts.length;
    const offset = (page - 1) * limit;
    const pagedProducts = allProducts.slice(offset, offset + limit);
    send(res, 200, {
      ...full,
      products: pagedProducts,
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit)),
        has_more: offset + pagedProducts.length < total
      }
    });
  },
  "GET /api/location/cities": async (_req, res) => {
    const catalog = await catalogResponse({ verifiedOnly: false });
    send(res, 200, { cities: catalog.cities || [] });
  },
  "POST /api/location/detect": async (req, res) => {
    const body = await readBody(req);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return send(res, 400, { error: "lat and lng required" });
    const catalog = await catalogResponse({ verifiedOnly: false });
    const cities = catalog.cities || ["Hyderabad", "Mumbai", "Bangalore", "Chennai", "New Delhi", "Pune", "Kolkata"];
    const cityHints = [
      { city: "Hyderabad", lat: 17.385, lng: 78.4867, radius: 1.2 },
      { city: "Mumbai", lat: 19.076, lng: 72.8777, radius: 1.2 },
      { city: "Bangalore", lat: 12.9716, lng: 77.5946, radius: 1.2 },
      { city: "Chennai", lat: 13.0827, lng: 80.2707, radius: 1.2 },
      { city: "New Delhi", lat: 28.6139, lng: 77.209, radius: 1.2 },
      { city: "Pune", lat: 18.5204, lng: 73.8567, radius: 1.0 },
      { city: "Kolkata", lat: 22.5726, lng: 88.3639, radius: 1.2 }
    ];
    let best = cities[0] || "Hyderabad";
    let bestDist = Infinity;
    for (const hint of cityHints) {
      const d = Math.sqrt((lat - hint.lat) ** 2 + (lng - hint.lng) ** 2);
      if (d < bestDist && d <= hint.radius) {
        bestDist = d;
        best = hint.city;
      }
    }
    send(res, 200, { ok: true, city: best, supported_cities: cities });
  },
  "GET /api/auth/session": async (req, res) => {
    const db = await readDb();
    const tokenUser = verifyToken(requestAuthHeader(req), db);
    const activeUser = tokenUser
      ? ((db.users || []).find((u) => u.id === tokenUser.sub) || tokenUser)
      : null;
    if (!activeUser && res._authCookiePresent) {
      return send(
        res,
        200,
        { ok: true, authenticated: false, user: null, session_id: "" },
        { "set-cookie": clearAuthCookieHeader() }
      );
    }
    send(res, 200, {
      ok: true,
      authenticated: Boolean(activeUser),
      user: activeUser ? publicUser(activeUser) : null,
      session_id: tokenUser?.session_id || ""
    });
  },
  "GET /api/auth/me": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    send(res, 200, { ok: true, user: publicUser(gate.user), session_id: gate.user.session_id || "" });
  },
  "GET /api/auth/config": async (_req, res) => {
    send(res, 200, {
      google_client_id: env.googleClientId || "",
      google_enabled: Boolean(env.googleClientId),
      email_otp_enabled: hasEmailOtpProvider() || env.otpDevMode,
      sms_otp_enabled: hasSmsOtpProvider() || env.otpDevMode,
      business_documents_enabled: Boolean(env.businessDocEncryptionKey),
      otp_dev_mode: Boolean(env.otpDevMode && !env.isProduction)
    });
  },
  "POST /api/auth/google/nonce": async (req, res) => {
    if (!env.googleClientId) return send(res, 503, { error: "Google sign-in is not configured yet." });
    const ipLimit = await checkRateLimit(`google-nonce-ip:${clientIp(req)}`, 20, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many Google sign-in requests. Please wait ${ipLimit.retryAfter}s.` });
    }
    const nonce = crypto.randomBytes(32).toString("base64url");
    const nonceHash = crypto.createHmac("sha256", env.jwtSecret).update(`mallmaze:google-nonce:v1:${nonce}`).digest("hex");
    return withDbLock(async () => {
      const db = await readDb();
      const now = Date.now();
      db.google_auth_nonces = (Array.isArray(db.google_auth_nonces) ? db.google_auth_nonces : [])
        .filter((entry) => Number(entry.expires_at || 0) > now)
        .slice(0, 499);
      db.google_auth_nonces.unshift({ nonce_hash: nonceHash, expires_at: now + 5 * 60 * 1000 });
      await writeDb(db);
      send(res, 200, { ok: true, nonce, expires_in_seconds: 300 });
    });
  },
  "POST /api/auth/register": async (req, res) => {
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const username = normalizeUsername(body.username);
    const password = String(body.password || "");
    if (name.length < 2 || name.length > 80) {
      return send(res, 400, { error: "Full name must be between 2 and 80 characters." });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return send(res, 400, { error: "Enter a valid email address." });
    }
    if (!username) {
      return send(res, 400, { error: "Username must be 3–24 characters with at least one letter; use letters, numbers, dots, or underscores." });
    }
    if (password.length < 12 || password.length > 128) {
      return send(res, 400, { error: "Password must be between 12 and 128 characters." });
    }
    const ipLimit = await checkRateLimit(`register-ip:${clientIp(req)}`, 10, 60 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many account creation attempts. Please wait ${ipLimit.retryAfter}s and try again.` });
    }
    const identity = { channel: "email", value: email };
    if (isConfiguredAdmin(identity)) {
      return send(res, 403, { error: "Administrator accounts must use an authorized sign-in method." });
    }

    return withDbLock(async () => {
      const db = await readDb();
      if (findUserByIdentity(db.users, identity)) {
        return send(res, 409, {
          error: "An account already uses this email. Sign in with that account, or choose Continue with Google if you used Google before.",
          conflict: "email"
        });
      }
      if ((db.users || []).some((user) => normalizeUsername(user.username) === username)) {
        return send(res, 409, { error: "That username is already in use. Choose a different username.", conflict: "username" });
      }
      const nowIso = new Date().toISOString();
      const user = {
        id: `usr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        name,
        username,
        email,
        role: "user",
        token_version: 1,
        password_hash: await hashPassword(password),
        created_at: nowIso,
        last_login_at: nowIso
      };
      db.users = [user, ...(db.users || [])];
      const { session, token } = createUserSession(db, user, req, {
        channel: "password_signup",
        remember: body.remember !== false
      });
      await writeDb(db);
      sendAuthSuccess(res, 201, { ok: true, token, session_id: session.id, user: publicUser(user) }, body.remember !== false);
    });
  },
  "GET /api/auth/sessions": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const now = Date.now();
    const sessions = (db.sessions || [])
      .filter((s) => s.user_id === gate.user.id && !s.revoked_at && Number(s.expires_at || 0) > now)
      .map((s) => ({
        id: s.id,
        channel: s.channel || "otp",
        user_agent: s.user_agent || "Browser session",
        created_at: s.created_at,
        last_seen_at: s.last_seen_at,
        expires_at: s.expires_at ? new Date(s.expires_at).toISOString() : "",
        current: s.id === gate.user.session_id
      }));
    send(res, 200, { ok: true, sessions });
  },
  "GET /api/recommendations": async (_req, res, parsed) => {
    const catalog = await catalogResponse();
    send(res, 200, recommendationBuckets(catalog, {
      category: parsed.searchParams.get("category") || "",
      search: parsed.searchParams.get("search") || "",
      limit: parsed.searchParams.get("limit") || ""
    }));
  },
  "GET /api/autoshelf/stores": async (_req, res) => {
    const db = await readDb();
    send(res, 200, { stores: storesWithProducts(db) });
  },
  "GET /api/stores/by-slug": async (req, res, parsed) => {
    const rawKey = String(parsed.searchParams.get("slug") || parsed.searchParams.get("id") || "").trim().toLowerCase();
    if (!rawKey) return send(res, 400, { error: "Store slug or id is required" });
    const db = await readDb();
    const ver = await getCatalogVersion();
    const storeCacheKey = `store:by-slug:v${ver}:${rawKey}`;
    let entry = await cacheGet(storeCacheKey);
    if (!entry) {
      const remote = await readBaseCatalog();
      const useRemote = Boolean(remote?.data && ((remote.data.stores || []).length || (remote.data.products || []).length));
      const mock = useRemote ? { stores: [], products: [] } : readJson(MOCK_DATA_FILE, { stores: [], products: [] });
      const allStores = mergeById(mock.stores, remote?.data?.stores, db.stores);
      const allProducts = mergeById(mock.products, remote?.data?.products, db.products);
      const store = allStores.find((s) =>
        String(s.slug || "").toLowerCase() === rawKey ||
        String(s.id || "").toLowerCase() === rawKey
      );
      if (!store) return send(res, 404, { error: "Store not found" });
      const products = allProducts
        .filter((p) => String(p.store_id || p.storeId || "") === String(store.id) && p.is_active !== false)
        .map((p) => publicCatalogProduct(p, allStores));
      entry = { store: publicCatalogStore(store), products, is_published: store.is_published !== false, store_id: store.id };
      await cacheSet(storeCacheKey, entry, 20);
    }
    const auth = verifyToken(requestAuthHeader(req), db);
    const isOwner = auth && (String(auth.role || "").toLowerCase() === "admin" || storeOwnedBy(db, entry.store_id, auth.sub || auth.id));
    if (!entry.is_published && !isOwner) {
      return send(res, 404, { error: "Store is not published yet" });
    }
    send(res, 200, { ok: true, store: entry.store, products: entry.products, can_edit: Boolean(isOwner) });
  },

  // Legacy direct onboarding bypassed bank verification; clients must use the
  // OTP-protected store registration flow below.
  "POST /api/stores/onboard": async (req, res) => {
    send(res, 410, { ok: false, error: "This onboarding route is retired. Use the verified store registration page." });
  },
  "POST /api/business/places/autocomplete": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    if (!env.googlePlacesApiKey) return send(res, 503, { error: "MallMaze cannot search Google Maps right now. Use the map pin and try again later; the shop location must be confirmed before submission." });
    const body = await readBody(req);
    const input = String(body.input || "").trim().slice(0, 180);
    if (input.length < 3) return send(res, 400, { error: "Enter at least 3 characters to search." });
    try {
      const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Goog-Api-Key": env.googlePlacesApiKey },
        body: JSON.stringify({ input, includedRegionCodes: ["in"], includeQueryPredictions: false, sessionToken: String(body.session_token || "").slice(0, 128) })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) return send(res, 502, { error: "Google Maps search is temporarily unavailable. Please try again shortly." });
      const predictions = (payload.suggestions || []).map((item) => item.placePrediction).filter(Boolean).map((item) => ({
        place_id: item.placeId,
        text: item.text?.text || "",
        primary_text: item.structuredFormat?.mainText?.text || item.text?.text || "",
        secondary_text: item.structuredFormat?.secondaryText?.text || ""
      })).filter((item) => item.place_id && item.text).slice(0, 5);
      send(res, 200, { predictions, attribution: "Powered by Google" });
    } catch {
      send(res, 502, { error: "Google Maps search is temporarily unavailable. Please try again shortly." });
    }
  },
  "POST /api/business/places/details": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const placeId = String(body.place_id || "").trim().slice(0, 200);
    if (!placeId) return send(res, 400, { error: "Place the map pin on the shop so MallMaze can confirm its location on Google Maps." });
    const pinLatitude = body.pin_latitude == null || body.pin_latitude === "" ? null : Number(body.pin_latitude);
    const pinLongitude = body.pin_longitude == null || body.pin_longitude === "" ? null : Number(body.pin_longitude);
    const hasPinCoordinate = body.pin_latitude != null || body.pin_longitude != null;
    const validPinCoordinate = Number.isFinite(pinLatitude) && Number.isFinite(pinLongitude)
      && pinLatitude >= -90 && pinLatitude <= 90 && pinLongitude >= -180 && pinLongitude <= 180;
    if (hasPinCoordinate && !validPinCoordinate) {
      return send(res, 400, { error: "The map pin is invalid. Move it onto the shop and try again." });
    }
    const cachedPlace = (db.business_place_checks || []).find((item) => item.user_id === gate.user.id && item.place_id === placeId);
    const cachedAt = Date.parse(cachedPlace?.checked_at || "");
    const cachedPinMatches = !hasPinCoordinate || (
      Number.isFinite(Number(cachedPlace?.checked_pin_latitude))
      && Number.isFinite(Number(cachedPlace?.checked_pin_longitude))
      && Math.abs(Number(cachedPlace.checked_pin_latitude) - pinLatitude) <= 0.00001
      && Math.abs(Number(cachedPlace.checked_pin_longitude) - pinLongitude) <= 0.00001
    );
    if (cachedPlace && cachedPinMatches && Number.isFinite(cachedAt) && Date.now() - cachedAt >= 0 && Date.now() - cachedAt < 30 * 24 * 60 * 60 * 1000) {
      return send(res, 200, { ...cachedPlace, attribution: "Powered by Google", cached: true });
    }
    if (!env.googlePlacesApiKey) return send(res, 503, { error: "MallMaze cannot check this shop on Google Maps right now. Please try again later." });
    try {
      const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
        headers: { "X-Goog-Api-Key": env.googlePlacesApiKey, "X-Goog-FieldMask": "id,displayName,formattedAddress,location,addressComponents" }
      });
      const place = await response.json().catch(() => ({}));
      if (!response.ok) return send(res, 502, { error: "Google Maps could not confirm this shop pin. Move it onto the storefront entrance and try again." });
      const checkedPlace = {
        user_id: gate.user.id,
        place_id: place.id || placeId,
        name: place.displayName?.text || "",
        formatted_address: place.formattedAddress || "",
        latitude: Number.isFinite(place.location?.latitude) ? place.location.latitude : null,
        longitude: Number.isFinite(place.location?.longitude) ? place.location.longitude : null,
        address_components: Array.isArray(place.addressComponents) ? place.addressComponents : [],
        checked_pin_latitude: hasPinCoordinate ? pinLatitude : null,
        checked_pin_longitude: hasPinCoordinate ? pinLongitude : null,
        checked_at: new Date().toISOString()
      };
      await withDbLock(async () => {
        const latestDb = await readDb();
        latestDb.business_place_checks = [checkedPlace, ...(latestDb.business_place_checks || []).filter((item) => !(item.user_id === checkedPlace.user_id && item.place_id === checkedPlace.place_id))].slice(0, 5000);
        await writeDb(latestDb);
      });
      send(res, 200, { ...checkedPlace, attribution: "Powered by Google" });
    } catch {
      send(res, 502, { error: "Google Maps could not confirm this shop pin. Move it onto the storefront entrance and try again." });
    }
  },
  "POST /api/business/gst/verify": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const gstin = String(body.gstin || "").trim().toUpperCase();
    if (!isValidGstin(gstin)) return send(res, 400, { error: "Enter a structurally valid 15-character GSTIN." });
    if (!env.gstVerificationUrl || !env.gstVerificationToken) {
      const check = { user_id: gate.user.id, gstin, verification_status: "manual_review_required", provider: "manual", checked_at: new Date().toISOString() };
      db.business_gst_checks = [check, ...(db.business_gst_checks || []).filter((item) => !(item.user_id === check.user_id && item.gstin === gstin))].slice(0, 5000);
      await writeDb(db);
      return send(res, 200, { ok: true, ...check, message: "No authorised GST provider is configured. An administrator must review the submitted GSTIN and documents." });
    }
    try {
      const response = await fetch(env.gstVerificationUrl, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env.gstVerificationToken}` },
        body: JSON.stringify({ gstin })
      });
      if (!response.ok) return send(res, 502, { error: "GST provider is unavailable. The application can still be submitted for manual review." });
      const result = await response.json();
      const rawStatus = String(result.registration_status || result.status || "unavailable").toLowerCase();
      const verificationStatus = ["active", "cancelled", "suspended", "unavailable"].includes(rawStatus) ? rawStatus : "unavailable";
      const check = {
        user_id: gate.user.id, gstin,
        ok: true,
        verification_status: verificationStatus,
        legal_name: String(result.legal_name || result.legalBusinessName || "").slice(0, 200),
        trade_name: String(result.trade_name || result.tradeName || "").slice(0, 200),
        principal_place_of_business: String(result.principal_place_of_business || result.address || "").slice(0, 500),
        checked_at: new Date().toISOString(),
        provider: "authorised_api"
      };
      db.business_gst_checks = [check, ...(db.business_gst_checks || []).filter((item) => !(item.user_id === check.user_id && item.gstin === gstin))].slice(0, 5000);
      await writeDb(db);
      send(res, 200, check);
    } catch {
      send(res, 502, { error: "GST provider is unavailable. The application can still be submitted for manual review." });
    }
  },
  "POST /api/store-applications": async (req, res) => {
    return withBusinessRegistrationLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const body = await readBody(req, 28 * 1024 * 1024);
      const user = (db.users || []).find((item) => item.id === gate.user.id);
      const representativeName = String(body.representative_name || "").trim();
      const representativeEmail = String(body.representative_email || "").trim().toLowerCase();
      const representativePhone = normalizePhoneValue(body.representative_phone);
      const relationship = String(body.representative_relationship || "").trim().slice(0, 80);
      const legalName = String(body.legal_business_name || "").trim().slice(0, 200);
      const displayName = String(body.name || "").trim().slice(0, 100);
      const businessType = String(body.business_type || "").trim().slice(0, 60);
      const category = String(body.category || "").trim().slice(0, 80);
      const address = String(body.address || body.formatted_address || "").trim().slice(0, 300);
      const city = String(body.city || "").trim().slice(0, 100);
      const region = String(body.state || "").trim().slice(0, 100);
      const postalCode = String(body.postal_code || "").trim();
      const gstin = String(body.gstin || "").trim().toUpperCase();
      const email = String(body.business_email || "").trim().toLowerCase();
      const phone = normalizePhoneValue(body.business_phone || body.phone);
      if (!user?.email_verified_at) return send(res, 403, { error: "Verify the account email in Account & Security before submitting a store application." });
      if (representativeEmail !== String(user.email || "").toLowerCase()) {
        return send(res, 403, { error: "The representative email must match the email verified on this MallMaze account." });
      }
      if (!user?.phone_verified_at || !representativePhone || representativePhone !== normalizePhoneValue(user.phone)) {
        return send(res, 403, { error: "Verify the store representative’s mobile by SMS on this MallMaze account before submitting the application." });
      }
      if (representativeName.length < 2 || !relationship || legalName.length < 2 || displayName.length < 2 || !businessType || !category || address.length < 8 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || (phone && !/^\+[1-9]\d{7,14}$/.test(phone))) {
        return send(res, 400, { error: "Complete the legal business, store, location, and representative details." });
      }
      if (!city || !region || !/^[1-9][0-9]{5}$/.test(postalCode)) {
        return send(res, 400, { error: "Enter the shop city, state, and a valid 6-digit PIN code." });
      }
      if (gstin && !isValidGstin(gstin)) return send(res, 400, { error: "Enter a structurally valid GSTIN or leave it blank if the business is not GST registered." });
      const submittedDocuments = Array.isArray(body.documents) ? body.documents : [];
      if (submittedDocuments.length > 4) return send(res, 400, { error: "Upload no more than four supporting documents." });
      if (submittedDocuments.length && !env.businessDocEncryptionKey) return send(res, 503, { error: "Private document storage is not configured. Contact MallMaze support before uploading documents." });
      if (submittedDocuments.some((document) => {
        const match = String(document?.data_url || "").match(/^data:[^;,]+;base64,([A-Za-z0-9+/=]+)$/);
        return !match || Buffer.from(match[1], "base64").length > 2 * 1024 * 1024;
      })) return send(res, 400, { error: "Each supporting document must be a valid PDF or image no larger than 2 MB." });
      let securedDocuments = [];
      try {
        securedDocuments = submittedDocuments.map((document) => encryptDocument({ dataUrl: document.data_url, name: document.name, encryptionSecret: env.businessDocEncryptionKey }));
      } catch (error) {
        return send(res, 400, { error: error.message || "A supporting document is invalid." });
      }
      const requestedPlaceId = String(body.google_place_id || "").trim().slice(0, 200);
      const placeCheck = requestedPlaceId ? (db.business_place_checks || []).find((item) => item.user_id === user.id && item.place_id === requestedPlaceId) : null;
      if (!requestedPlaceId || !placeCheck) {
        return send(res, 400, { error: "Google Maps has not matched this pin to a shop listing yet. While at the shop, tap ‘Use this device’, or move the map pin onto the storefront entrance. Wait for ‘Google Maps location checked’, then submit again. Typing an address alone cannot confirm the location." });
      }
      const placeCheckedAt = Date.parse(placeCheck.checked_at || "");
      if (!Number.isFinite(placeCheckedAt) || Date.now() - placeCheckedAt < 0 || Date.now() - placeCheckedAt >= 30 * 24 * 60 * 60 * 1000) {
        return send(res, 400, { error: "Please confirm this shop on Google Maps again before submitting; the previous location check has expired." });
      }
      const placeId = requestedPlaceId;
      const submittedLatitude = body.latitude == null || body.latitude === "" ? null : Number(body.latitude);
      const submittedLongitude = body.longitude == null || body.longitude === "" ? null : Number(body.longitude);
      const hasManualCoordinates = Number.isFinite(submittedLatitude) && Number.isFinite(submittedLongitude)
        && submittedLatitude >= -90 && submittedLatitude <= 90
        && submittedLongitude >= -180 && submittedLongitude <= 180;
      const manualPinSelected = body.manual_location_pin === true && hasManualCoordinates;
      if ((body.latitude != null || body.longitude != null) && !hasManualCoordinates) {
        return send(res, 400, { error: "The selected map pin has invalid coordinates. Choose the shop location again." });
      }
      const verifiedPinLatitude = Number(placeCheck.checked_pin_latitude);
      const verifiedPinLongitude = Number(placeCheck.checked_pin_longitude);
      if (!hasManualCoordinates || !Number.isFinite(verifiedPinLatitude) || !Number.isFinite(verifiedPinLongitude)
        || Math.abs(verifiedPinLatitude - submittedLatitude) > 0.00001
        || Math.abs(verifiedPinLongitude - submittedLongitude) > 0.00001) {
        return send(res, 400, { error: "The map pin changed after Google Maps checked it. Return to Shop location, confirm the pin on the shop entrance, and submit again." });
      }
      const gstCheck = (db.business_gst_checks || []).find((item) => item.user_id === user.id && item.gstin === gstin);
      const candidate = { gstin, google_place_id: placeId, legal_business_name: legalName, name: displayName, address, business_phone: phone };
      const duplicates = findStoreDuplicates(db.stores, candidate);
      const exactDuplicate = duplicates.find((item) => {
        const matched = (db.stores || []).find((store) => String(store.id) === item.id);
        return Boolean((placeId && String(matched?.google_place_id || "") === placeId)
          || (String(matched?.legal_business_name || "").toLowerCase() === legalName.toLowerCase()
            && String(matched?.address || matched?.address_line || "").toLowerCase() === address.toLowerCase()));
      });
      if (exactDuplicate) return send(res, 409, { error: `A store application or listing already exists for this location (${exactDuplicate.name}). If this is a separate branch, contact MallMaze support for review.`, duplicate: exactDuplicate });
      const now = new Date().toISOString();
      const application = normalizeStorePayload({
        id: `store-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`,
        name: displayName, category, address, address_line: address, city,
        state: region, postal_code: postalCode,
        latitude: manualPinSelected ? submittedLatitude : (placeCheck.latitude ?? (hasManualCoordinates ? submittedLatitude : null)),
        longitude: manualPinSelected ? submittedLongitude : (placeCheck.longitude ?? (hasManualCoordinates ? submittedLongitude : null)), phone, owner_name: representativeName,
        owner_user_id: user.id, owner_email: representativeEmail, owner_phone: representativePhone,
        verification_status: "pending", status: "pending", is_published: false,
        application_status: "pending_review", legal_business_name: legalName, business_type: businessType,
        business_email: email, business_phone: phone, gstin: gstin || null,
        gst_verification_status: gstin ? String(gstCheck?.verification_status || "manual_review_required") : "not_applicable",
        gst_verification_checked_at: gstCheck?.checked_at || null,
        gst_verification_result: gstCheck ? { provider: gstCheck.provider, legal_name: gstCheck.legal_name || "", trade_name: gstCheck.trade_name || "", principal_place_of_business: gstCheck.principal_place_of_business || "" } : null,
        gst_name_match: Boolean(gstCheck && (normalizeBusinessName(gstCheck.legal_name) === normalizeBusinessName(legalName) || normalizeBusinessName(gstCheck.trade_name) === normalizeBusinessName(displayName))),
        google_place_id: placeId || null, google_place_name: String(placeCheck?.name || "").slice(0, 200),
        formatted_address: String(address || placeCheck?.formatted_address || "").slice(0, 300),
        representative_name: representativeName, representative_email: representativeEmail,
        representative_phone: representativePhone, representative_relationship: relationship,
        representative_email_verified: true,
        representative_phone_verified: Boolean(user.phone_verified_at && representativePhone && representativePhone === normalizePhoneValue(user.phone)),
        duplicate_review: duplicates.length > 0, potential_duplicates: duplicates,
        registration_source: "business_verification_wizard", submitted_at: now,
        application_audit: [{ action: "submitted", actor_user_id: user.id, at: now }]
      });
      application.business_documents = securedDocuments;
      application.business_documents_metadata = securedDocuments.map(({ id, name, mime, size, uploaded_at }) => ({ id, name, mime, size, uploaded_at }));
      db.stores = upsertById(db.stores, application);
      syncStorePartnerRole(db, user);
      await writeDb(db);
      await invalidateCatalogCache([application.id]);
      send(res, 201, {
        ok: true,
        store: publicStore(application),
        message: "Your store application is saved and pending MallMaze review. Both the representative email and mobile are verified. MallMaze will review business proof or confirm the storefront in person before approval."
      });
    });
  },
  "POST /api/stores/access-requests": async (req, res) => {
    return withBusinessRegistrationLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const body = await readBody(req);
      const store = (db.stores || []).find((item) => String(item.id) === String(body.store_id || ""));
      if (!store) return send(res, 404, { error: "Store not found." });
      const userId = String(gate.user.id || gate.user.sub || "");
      if (storeOwnedBy(db, store.id, userId)) return send(res, 409, { error: "You already have owner access to this store." });
      store.access_requests = Array.isArray(store.access_requests) ? store.access_requests : [];
      const existing = store.access_requests.find((item) => item.user_id === userId && item.status === "pending");
      if (existing) return send(res, 200, { ok: true, request_id: existing.id, status: existing.status, message: "Your access request is already waiting for review." });
      const request = {
        id: `access-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`,
        user_id: userId,
        user_name: String(gate.user.name || "").slice(0, 100),
        user_email: String(gate.user.email || "").slice(0, 254),
        user_phone: String(gate.user.phone || "").slice(0, 30),
        message: String(body.message || "").trim().slice(0, 500),
        status: "pending",
        created_at: new Date().toISOString()
      };
      store.access_requests.push(request);
      store.application_audit = [...(Array.isArray(store.application_audit) ? store.application_audit : []), { action: "access_requested", actor_user_id: userId, at: request.created_at }];
      await writeDb(db);
      send(res, 201, { ok: true, request_id: request.id, status: request.status, message: "Access request submitted. The current owner or MallMaze review team must approve it; ownership was not changed." });
    });
  },
  "POST /api/stores/register/bank-otp": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const bankErrors = validateBankDetails(extractBankFromBody(body));
    if (bankErrors.length) return send(res, 400, { error: bankErrors.join(". ") });
    if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
      return send(res, 400, { error: "Confirm authority to use this bank account and acceptance of Razorpay Route terms before requesting a code." });
    }
    const draftId = `store-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    try {
      const issued = await issuePayoutOtp(db, req, gate.user, draftId, "payout_bank_change", {
        bankFingerprint: payoutBankInputFingerprint(draftId, body)
      });
      await writeDb(db);
      send(res, 200, {
        ok: true,
        draft_id: draftId,
        challenge_id: issued.challenge_id,
        channel: issued.identity.channel,
        destination: issued.identity.value,
        expires_in_seconds: 300,
        dev_otp: issued.dev_otp,
        message: `Enter the security code sent to ${issued.identity.value} to submit this payout account.`
      });
    } catch (error) {
      send(res, error.status || 503, { error: error.message || "Could not send a security code." });
    }
  },
  "POST /api/stores/register": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    if (String(gate.user.role || "").toLowerCase() !== "admin") {
      return send(res, 410, { error: "Use the business verification wizard to register a store.", registration_url: "/autoshelf.html?view=create" });
    }
    const auth = gate.user;
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const category = String(body.category || "").trim();
    const city = String(body.city || "").trim();
    const state = String(body.state || "").trim();
    const address = String(body.address || body.address_line || "").trim();
    const postalCode = String(body.postal_code || "").trim();
    const ownerName = String(body.owner_name || "").trim();
    const phone = normalizePhoneValue(body.phone);
    if (!name || name.length > 100) return send(res, 400, { error: "Enter a store name of 1–100 characters." });
    if (!category || category.length > 80) return send(res, 400, { error: "Choose a store category." });
    if (!city || city.length > 100 || !state || state.length > 100) return send(res, 400, { error: "Enter the store city and state." });
    if (address.length < 10 || address.length > 300) return send(res, 400, { error: "Enter a complete store address (10–300 characters)." });
    if (!/^[1-9][0-9]{5}$/.test(postalCode)) return send(res, 400, { error: "Enter a valid 6-digit PIN code." });
    if (!ownerName || ownerName.length > 80) return send(res, 400, { error: "Enter the store owner name." });
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return send(res, 400, { error: "Enter a valid owner phone number with country code." });

    // Keep onboarding limited to store profile data. Payout bank details are
    // collected later through the owner-only, OTP-protected payout flow.
    const store = normalizeStorePayload({
      id: `store-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      name,
      category,
      city,
      state,
      address,
      address_line: address,
      postal_code: postalCode,
      owner_name: ownerName,
      phone,
      verification_doc: String(body.verification_doc || "").trim().slice(0, 100),
      verification_status: "pending",
      status: "pending",
      bank_verification_status: "pending",
      payout_status: "pending",
      payout_provider_status: "pending",
      payout_mock: false
    });
    store.registration_source = "home_register_store";
    store.owner_user_id = auth?.sub || auth?.id || "";
    store.owner_email = String(auth?.email || "").trim().toLowerCase();
    store.owner_phone = phone;
    const uid = auth?.sub || auth?.id || "";
    const owner = (db.users || []).find((u) => u.id === uid);
    if (owner && owner.role !== "admin") owner.role = "shop";
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    await invalidateCatalogCache([store.id]);
    send(res, 200, {
      ok: true,
      message: "Store profile submitted for review. You can open the POS now; online payouts stay paused until the owner completes bank verification and the store is approved.",
      store: publicStore({ ...store, products: (db.products || []).filter((p) => p.store_id === store.id) })
    });
  },
  "POST /api/autoshelf/stores": async (req, res) => {
    const body = await readBody(req, 28 * 1024 * 1024);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const existing = (db.stores || []).find((s) => String(s.id) === String(body.id || ""));
      if (!existing && String(gate.user.role || "").toLowerCase() !== "admin") {
        return send(res, 410, { error: "New store registrations must use the business verification wizard.", registration_url: "/autoshelf.html?view=create" });
      }
      const cleanSlugInput = body.slug
        ? String(body.slug).toLowerCase().replace(/^\/?store\/?/i, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64)
        : "";
      const store = normalizeStorePayload({
        ...(existing || {}),
        ...body,
        id: body.id || existing?.id || undefined,
        slug: cleanSlugInput || existing?.slug || undefined
      });
      const uid = gate.user.sub || gate.user.id;
      store.owner_user_id = existing?.owner_user_id || String(uid);
      const adminEditing = String(gate.user.role || "").toLowerCase() === "admin";
      store.registration_source = String(
        existing?.registration_source
        || (isBusinessRegistrationApplication(existing) ? "business_verification_wizard" : "")
        || (adminEditing ? body.registration_source : "")
        || ""
      ).trim().slice(0, 80);
      store.submitted_at = existing?.submitted_at || (adminEditing ? body.submitted_at : null) || null;
      store.owner_email = String(existing?.owner_email || (gate.user.email_verified_at ? gate.user.email : adminEditing ? body.owner_email : "") || "").trim().toLowerCase().slice(0, 254);
      store.owner_phone = String(existing?.owner_phone || (gate.user.phone_verified_at ? gate.user.phone : adminEditing ? body.owner_phone : "") || "").trim().slice(0, 30);
      if (existing) {
        const access = requireShopAccess(req, db, store.id);
        if (access.error) return send(res, access.status, { error: access.error });
        store.verification_evidence_type = String(existing.verification_evidence_type || "");
        store.verification_evidence_note = String(existing.verification_evidence_note || "");
        store.verification_evidence_reviewed_by = String(existing.verification_evidence_reviewed_by || "");
        store.verification_evidence_reviewed_at = existing.verification_evidence_reviewed_at || null;
        store.verification_evidence_document_ids = Array.isArray(existing.verification_evidence_document_ids) ? existing.verification_evidence_document_ids : [];
        const locationValue = (key) => Object.prototype.hasOwnProperty.call(body, key) ? String(body[key] ?? "") : String(existing[key] ?? "");
        const locationChanged = ["address", "city", "state", "postal_code", "google_place_id"].some((key) => locationValue(key).trim() !== String(existing[key] ?? "").trim())
          || ["latitude", "longitude"].some((key) => Object.prototype.hasOwnProperty.call(body, key)
            && ((body[key] == null || body[key] === "") ? existing[key] != null : Number(body[key]) !== Number(existing[key])));
        if (locationChanged) {
          const placeId = String(body.google_place_id || "").trim();
          const placeCheck = (db.business_place_checks || []).find((item) => item.user_id === gate.user.id && item.place_id === placeId);
          const checkedAt = Date.parse(placeCheck?.checked_at || "");
          const latitude = Number(body.latitude);
          const longitude = Number(body.longitude);
          const checkedLatitude = Number(placeCheck?.checked_pin_latitude);
          const checkedLongitude = Number(placeCheck?.checked_pin_longitude);
          const pinMatches = Number.isFinite(latitude) && Number.isFinite(longitude)
            && Number.isFinite(checkedLatitude) && Number.isFinite(checkedLongitude)
            && Math.abs(latitude - checkedLatitude) <= 0.00001
            && Math.abs(longitude - checkedLongitude) <= 0.00001;
          if (!/^[1-9][0-9]{5}$/.test(locationValue("postal_code").trim()) || !locationValue("city").trim() || !locationValue("state").trim()) {
            return send(res, 400, { error: "Enter the shop city, state, and valid 6-digit PIN code before saving its location." });
          }
          if (!placeCheck || !Number.isFinite(checkedAt) || Date.now() - checkedAt < 0 || Date.now() - checkedAt >= 30 * 24 * 60 * 60 * 1000 || !pinMatches) {
            return send(res, 400, { error: "Google Maps must confirm the updated shop pin before you save this location. Move the pin onto the entrance and wait for the confirmation message." });
          }
        }
        store.verification_status = existing.verification_status || "pending";
        store.verified_at = existing.verified_at || null;
        if (isBusinessRegistrationApplication(existing) && !existing.verified_at) {
          const representative = (db.users || []).find((user) => String(user.id) === String(existing.owner_user_id || ""));
          const representativeEmail = String(store.representative_email || "").toLowerCase();
          const representativePhone = normalizePhoneValue(store.representative_phone);
          store.representative_email_verified = Boolean(
            representative?.email_verified_at
            && String(representative.email || "").toLowerCase() === representativeEmail
          );
          store.representative_phone_verified = Boolean(
            representative?.phone_verified_at
            && representativePhone
            && representativePhone === normalizePhoneValue(representative.phone)
          );
          store.is_published = false;
          store.status = existing.status || "pending";
          store.application_status = existing.application_status || "pending_review";
        }
      }
      const hasBankInput = Boolean(body.account_number || body.ifsc_code || body.beneficiary_name || body.bank);
      if (hasBankInput) {
        return send(res, 400, { error: "Payout bank details require a verified security code. Use the POS portal's secure bank update form." });
      } else if (existing) {
        store.bank = existing.bank;
        store.payout_account_ref = existing.payout_account_ref;
        store.payout_status = existing.payout_status;
        store.bank_verification_status = existing.bank_verification_status;
        store.payout_provider_status = existing.payout_provider_status;
        store.payout_bank_fingerprint = existing.payout_bank_fingerprint;
        store.payout_verified_at = existing.payout_verified_at;
        store.payout_mock = existing.payout_mock;
        store.payout_error = existing.payout_error;
        store.payout_updated_at = existing.payout_updated_at;
      } else {
        store.verification_status = "pending";
        store.payout_status = "pending";
        store.bank_verification_status = "pending";
      }
      const submittedDocuments = Array.isArray(body.documents) ? body.documents : [];
      if (submittedDocuments.length) {
        if (!existing || !isBusinessRegistrationApplication(existing)) {
          return send(res, 400, { error: "Supporting business documents can only be attached to a store application." });
        }
        const existingDocuments = Array.isArray(existing.business_documents) ? existing.business_documents : [];
        if (existingDocuments.length + submittedDocuments.length > 4) {
          return send(res, 400, { error: "This application can hold up to four supporting documents in total." });
        }
        if (!env.businessDocEncryptionKey) return send(res, 503, { error: "Private document storage is not configured. Contact MallMaze support before uploading documents." });
        if (submittedDocuments.some((document) => {
          const match = String(document?.data_url || "").match(/^data:[^;,]+;base64,([A-Za-z0-9+/=]+)$/);
          return !match || Buffer.from(match[1], "base64").length > 2 * 1024 * 1024;
        })) return send(res, 400, { error: "Each supporting document must be a valid PDF or image no larger than 2 MB." });
        let securedDocuments;
        try {
          securedDocuments = submittedDocuments.map((document) => encryptDocument({ dataUrl: document.data_url, name: document.name, encryptionSecret: env.businessDocEncryptionKey }));
        } catch (error) {
          return send(res, 400, { error: error.message || "A supporting document is invalid." });
        }
        store.business_documents = [...existingDocuments, ...securedDocuments];
        store.business_documents_metadata = [
          ...(Array.isArray(existing.business_documents_metadata) ? existing.business_documents_metadata : []),
          ...securedDocuments.map(({ id, name, mime, size, uploaded_at }) => ({ id, name, mime, size, uploaded_at }))
        ];
      }
      const ownerUser = (db.users || []).find((user) => String(user.id) === String(store.owner_user_id));
      if (ownerUser && String(ownerUser.role || "").toLowerCase() !== "admin") ownerUser.role = "shop";
      db.stores = upsertById(db.stores, store);
      await writeDb(db);
      await invalidateCatalogCache([store.id]);
      send(res, 200, { ok: true, store: publicStore({ ...store, products: (db.products || []).filter((p) => p.store_id === store.id) }, { includeBank: true }) });
    });
  },
  "POST /api/stores/bank-details/otp": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const storeId = String(body.store_id || body.id || "");
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const access = requireShopAccess(req, db, storeId);
    if (access.error) return send(res, access.status, { error: access.error });
    if (!storeOwnedBy(db, storeId, gate.user.sub || gate.user.id || "")) {
      return send(res, 403, { error: "Only the store owner can authorize a payout bank change. Ask the owner to sign in and confirm it." });
    }
    const bankErrors = validateBankDetails(extractBankFromBody(body));
    if (bankErrors.length) return send(res, 400, { error: bankErrors.join(". ") });
    if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
      return send(res, 400, { error: "Confirm authority to use this bank account and acceptance of Razorpay Route terms before requesting a code." });
    }
    try {
      const issued = await issuePayoutOtp(db, req, gate.user, storeId, "payout_bank_change", {
        bankFingerprint: payoutBankInputFingerprint(storeId, body)
      });
      await writeDb(db);
      send(res, 200, {
        ok: true,
        challenge_id: issued.challenge_id,
        channel: issued.identity.channel,
        destination: issued.identity.value,
        expires_in_seconds: 300,
        dev_otp: issued.dev_otp,
        message: `Enter the security code sent to ${issued.identity.value} to change this payout account.`
      });
    } catch (error) {
      send(res, error.status || 503, { error: error.message || "Could not send a security code." });
    }
  },
  "POST /api/stores/bank-details/refresh": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const storeId = String(body.store_id || body.id || "");
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const access = requireShopAccess(req, db, storeId);
    if (access.error) return send(res, access.status, { error: access.error });
    const store = (db.stores || []).find((s) => String(s.id) === storeId);
    if (!store) return send(res, 404, { error: "Store not found" });
    try {
      await refreshStorePayoutStatus(store, razorpayCreds());
    } catch (error) {
      return send(res, error.code === "PAYOUT_PROVIDER_NOT_CONFIGURED" ? 503 : 502, { error: error.message || "Could not check bank verification status." });
    }
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    await invalidateCatalogCache([store.id]);
    send(res, 200, { ok: true, store: publicStore(store, { includeBank: true }) });
  },
  "POST /api/stores/bank-details": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const storeId = String(body.store_id || body.id || "");
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const access = requireShopAccess(req, db, storeId);
    if (access.error) return send(res, access.status, { error: access.error });
    const store = (db.stores || []).find((s) => String(s.id) === storeId);
    if (!store) return send(res, 404, { error: "Store not found" });
    if (!storeOwnedBy(db, storeId, gate.user.sub || gate.user.id || "")) {
      return send(res, 403, { error: "Only the store owner can authorize a payout bank change. Ask the owner to sign in and confirm it." });
    }
    const bankErrors = validateBankDetails(extractBankFromBody(body));
    if (bankErrors.length) return send(res, 400, { error: bankErrors.join(". ") });
    if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
      return send(res, 400, { error: "Confirm authority to use this bank account and acceptance of Razorpay Route terms before submitting." });
    }
    const bankFingerprint = payoutBankInputFingerprint(storeId, body);
    const verified = verifyPayoutOtp(db, body.challenge_id, body.security_code, gate.user, storeId, "payout_bank_change", bankFingerprint);
    if (!verified.ok) {
      await writeDb(db);
      return send(res, 400, { error: verified.error });
    }
    await writeDb(db);
    try {
      await provisionStoreBankAccount(store, body, gate.user);
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not update bank details" });
    }
    store.updated_at = new Date().toISOString();
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, {
      ok: true,
      message: store.payout_status === "active"
        ? "Razorpay verified the bank account. Store payouts are active."
        : "Bank details saved. Payouts remain paused while Razorpay verifies this account.",
      store: publicStore(store, { includeBank: true })
    });
  },
  "DELETE /api/autoshelf/stores": async (req, res, parsed) => {
    const id = String(parsed.searchParams.get("id") || "");
    if (!id) return send(res, 400, { error: "Store id is required" });
    const db = await readDb();
    const gate = requireShopAccess(req, db, id);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    db.stores = (db.stores || []).filter((store) => String(store.id) !== id);
    db.products = (db.products || []).filter((product) => String(product.store_id) !== id);
    await writeDb(db);
    await invalidateCatalogCache([id]);
    send(res, 200, { ok: true });
  },
  "POST /api/autoshelf/products": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const product = normalizeProductPayload(body);
      if (!product.store_id) return send(res, 400, { error: "store_id is required" });
      const gate = requireShopAccess(req, db, product.store_id);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      product.enhanced = product.enhanced !== false;
      db.products = upsertById(db.products, product);
      await writeDb(db);
      await invalidateCatalogCache([product.store_id]);
      send(res, 200, { ok: true, product });
    });
  },
  "DELETE /api/autoshelf/products": async (req, res, parsed) => {
    const id = String(parsed.searchParams.get("id") || "");
    if (!id) return send(res, 400, { error: "Product id is required" });
    const db = await readDb();
    const product = (db.products || []).find((p) => String(p.id) === id);
    if (product?.store_id) {
      const gate = requireShopAccess(req, db, product.store_id);
      if (gate.error) return send(res, gate.status, { error: gate.error });
    }
    db.products = (db.products || []).filter((product) => String(product.id) !== id);
    await writeDb(db);
    await invalidateCatalogCache(product?.store_id ? [product.store_id] : []);
    send(res, 200, { ok: true });
  },
  "POST /api/autoshelf/stock-events": async (req, res) => {
    const db = await readDb();
    const body = await readBody(req);
    const productId = String(body.product_id || "");
    const prod = (db.products || []).find((p) => String(p.id) === productId);
    const storeId = String(body.store_id || prod?.store_id || "");
    const gate = storeId ? requireShopAccess(req, db, storeId) : requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const currentStock = Math.max(0, Number(prod?.stock_qty || 0));
    const qtyDelta = Number(body.qty_delta || 0);
    const stockAfter = Number.isFinite(body.stock_after) ? Math.max(0, Number(body.stock_after)) : Math.max(0, currentStock + qtyDelta);

    const event = {
      id: `stock-${Date.now()}`,
      store_id: String(body.store_id || prod?.store_id || ""),
      product_id: productId,
      event_type: String(body.event_type || "adjustment"),
      qty_delta: qtyDelta,
      stock_after: stockAfter,
      reason: String(body.reason || ""),
      created_at: new Date().toISOString()
    };
    db.stock_events = [event, ...(db.stock_events || [])];
    if (prod) {
      prod.stock_qty = stockAfter;
      prod.updated_at = new Date().toISOString();
    }
    await writeDb(db);
    await invalidateCatalogCache(storeId ? [storeId] : []);
    send(res, 200, { ok: true, event, product: prod || null });
  },
  "POST /api/pos/sale": async (req, res) => {
    const body = await readBody(req);
    const storeId = String(body.store_id || "");
    const items = Array.isArray(body.items) ? body.items : [];
    if (!storeId || !items.length) return send(res, 400, { error: "store_id and items are required" });

    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireShopAccess(req, db, storeId);
      if (gate.error) return send(res, gate.status, { error: gate.error });

      for (const it of items) {
        const pid = String(it.product_id || it.id || "");
        const qty = Math.max(1, Number(it.qty || 1));
        const prod = (db.products || []).find((p) => String(p.id) === pid);
        if (prod) {
          const avail = Math.max(0, Math.floor(Number(prod.stock_qty ?? prod.stock ?? 0)));
          if (qty > avail) {
            return send(res, 409, { error: `${prod.name || "Product"} has only ${avail} unit(s) left in stock.` });
          }
        }
      }

      const now = new Date();
      const invoiceNo = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}-${crypto.randomInt(1000, 9999)}`;
      let subtotalPaise = 0;
      const processedItems = [];

      for (const it of items) {
        const pid = String(it.product_id || it.id || "");
        const qty = Math.max(1, Number(it.qty || 1));
        const prod = (db.products || []).find((p) => String(p.id) === pid);

        const unitPriceInr = Math.max(0, Number(it.price_inr ?? prod?.price_inr ?? prod?.price ?? 0));
        const unitCostInr = Math.max(0, Number(it.cost_price_inr ?? prod?.cost_price_inr ?? Math.round(unitPriceInr * 0.65)));
        const lineTotalInr = unitPriceInr * qty;
        subtotalPaise += lineTotalInr * 100;

        if (prod) {
          prod.stock_qty = Math.max(0, Number(prod.stock_qty || 0) - qty);
          prod.updated_at = now.toISOString();

        db.stock_events = [
          {
            id: `stock-pos-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
            store_id: storeId,
            product_id: pid,
            event_type: "pos_sale",
            qty_delta: -qty,
            stock_after: prod.stock_qty,
            reason: `POS Counter Sale ${invoiceNo}`,
            created_at: now.toISOString()
          },
          ...(db.stock_events || [])
        ];
      }

      processedItems.push({
        product_id: pid,
        name: prod?.name || it.name || "Item",
        qty,
        unit_price_inr: unitPriceInr,
        cost_price_inr: unitCostInr,
        line_total_inr: lineTotalInr,
        line_total_paise: lineTotalInr * 100,
        store_id: storeId
      });
    }

    const discountInr = Math.max(0, Number(body.discount_inr || 0));
    const taxPaise = Math.round(subtotalPaise * 0.18);
    const grandTotalPaise = Math.max(0, subtotalPaise + taxPaise - (discountInr * 100));
      const store = (db.stores || []).find((s) => String(s.id) === storeId);
      const rawPhone = String(body.customer_phone || "").trim();
      const normPhone = rawPhone ? normalizePhoneValue(rawPhone) : "";
      const matchedCustomer = normPhone
        ? (db.users || []).find((u) => u.phone && normalizePhoneValue(u.phone) === normPhone)
        : null;

      const posOrder = {
        id: `ord-pos-${Date.now()}`,
        invoice_no: invoiceNo,
        source: "mini_pos",
        store_id: storeId,
        store_name: store?.name || "Store",
        customer_id: matchedCustomer?.id || "",
        customer_name: String(body.customer_name || matchedCustomer?.name || "Walk-in Customer").trim(),
        customer_phone: rawPhone,
        payment_mode: String(body.payment_mode || "Cash"),
        payment_status: "paid",
        status: "completed",
        items: processedItems,
        subtotal_paise: subtotalPaise,
        discount_inr: discountInr,
        tax_paise: taxPaise,
        total_paise: grandTotalPaise,
        total_inr: Math.round(grandTotalPaise / 100),
        created_at: now.toISOString()
      };

      db.orders = [posOrder, ...(db.orders || [])];
      await writeDb(db);
      await invalidateCatalogCache([storeId]);
      send(res, 200, { ok: true, invoice_no: invoiceNo, order: posOrder, receipt: { ...posOrder, store } });
    });
  },
  "POST /api/pos/purchase": async (req, res) => {
    const db = await readDb();
    const body = await readBody(req);
    const storeId = String(body.store_id || "");
    const items = Array.isArray(body.items) ? body.items : [];
    if (!storeId || !items.length) return send(res, 400, { error: "store_id and items are required" });
    const gate = requireShopAccess(req, db, storeId);
    if (gate.error) return send(res, gate.status, { error: gate.error });

    const now = new Date().toISOString();
    const supplier = String(body.supplier_name || "General Wholesale Supplier").trim();
    const invNo = String(body.invoice_no || `PUR-${Date.now()}`).trim();

    for (const it of items) {
      const pid = String(it.product_id || "");
      const qty = Math.max(1, Number(it.qty || 1));
      const costInr = Math.max(0, Number(it.cost_price_inr || 0));
      const prod = (db.products || []).find((p) => String(p.id) === pid);

      if (prod) {
        prod.stock_qty = Math.max(0, Number(prod.stock_qty || 0) + qty);
        if (costInr > 0) prod.cost_price_inr = costInr;
        prod.updated_at = now;

        db.stock_events = [
          {
            id: `stock-pur-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
            store_id: storeId,
            product_id: pid,
            event_type: "purchase_inward",
            qty_delta: qty,
            stock_after: prod.stock_qty,
            reason: `Tally Purchase Inward: ${supplier} (${invNo})`,
            created_at: now
          },
          ...(db.stock_events || [])
        ];
      }
    }

    await writeDb(db);
    await invalidateCatalogCache([storeId]);
    send(res, 200, { ok: true, message: "Purchase inward recorded and stock updated." });
  },
  "POST /api/auth/otp/request": async (req, res) => {
    const body = await readBody(req);
    const identity = normalizeIdentity(body);
    if (!identity) return send(res, 400, { error: "Enter a valid 10-digit mobile number or email address." });

    const ipLimit = await checkRateLimit(`otp-req-ip:${clientIp(req)}`, 30, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many OTP requests. Please wait ${ipLimit.retryAfter}s and try again.` });
    }
    const identityKey = crypto.createHash("sha256").update(`${identity.channel}:${identity.value}`).digest("hex");
    const identityLimit = await checkRateLimit(`otp-req-identity:${identityKey}`, 5, 15 * 60 * 1000);
    if (!identityLimit.allowed) {
      return send(res, 429, { error: `Too many codes requested. Please wait ${identityLimit.retryAfter}s and try again.` });
    }

    return withDbLock(async () => {
      const db = await readDb();
      const purpose = String(body.purpose || "signin").toLowerCase();
      if (!["signin", "reset_password", "bind_contact"].includes(purpose)) return send(res, 400, { error: "Unsupported OTP purpose." });
      const now = Date.now();
      const liveChallenges = (db.otp_challenges || []).filter((x) => now < Number(x.expires_at || 0));
      const recent = liveChallenges.find((x) =>
        !x.consumed &&
        x.channel === identity.channel &&
        x.value === identity.value &&
        (x.purpose || "signin") === purpose &&
        now - new Date(x.created_at || 0).getTime() < 30 * 1000
      );
      if (recent) {
        return send(res, 200, {
          ok: true,
          challenge_id: recent.id,
          channel: identity.channel,
          value: identity.value,
          purpose,
          expires_in_seconds: Math.max(1, Math.round((Number(recent.expires_at || now) - now) / 1000)),
          dev_otp: env.otpDevMode && !env.isProduction ? recent.raw_otp_dev : undefined,
          delivery: { reused: true, provider: "recent_request" },
          message: `OTP already sent to ${identity.value}. Please wait before requesting another code.`
        });
      }

      const otp = String(crypto.randomInt(100000, 999999));
      let delivery;
      try {
        delivery = await dispatchOtp(identity, otp);
      } catch (error) {
        const errMsg = error?.message || error?.errors?.[0]?.message || error?.code || "Could not send OTP. Please try again.";
        console.error(`[OTP ERROR] Channel: ${identity.channel.toUpperCase()} | ${errMsg}`);
        return send(res, 503, { error: errMsg });
      }

      const challengeId = `otp-${Date.now()}-${crypto.randomBytes(16).toString("hex")}`;
      const challenge = {
        id: challengeId,
        channel: identity.channel,
        value: identity.value,
        purpose,
        provider: delivery?.provider || "",
        otp_hash: delivery?.provider === "twilio_verify" ? "" : `hmac-sha256$${otpDigest(challengeId, otp)}`,
        raw_otp_dev: env.otpDevMode && !env.isProduction ? otp : undefined,
        expires_at: Date.now() + 5 * 60 * 1000,
        attempts: 0,
        consumed: false,
        created_at: new Date().toISOString()
      };
      db.otp_challenges = [
        ...liveChallenges.filter((x) =>
          x.channel !== identity.channel
          || x.value !== identity.value
          || x.consumed
          || (x.purpose || "signin") !== purpose
        ),
        challenge
      ];
      await writeDb(db);

      send(res, 200, {
        ok: true,
        challenge_id: challenge.id,
        channel: identity.channel,
        value: identity.value,
        purpose,
        expires_in_seconds: 300,
        dev_otp: env.otpDevMode && !env.isProduction ? otp : undefined,
        delivery,
        message: `Verification OTP dispatched to ${identity.value}`
      });
    });
  },
  "POST /api/auth/otp/verify": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const challenge = (db.otp_challenges || []).find((x) => x.id === body.challenge_id);
      if (!challenge || challenge.consumed || Date.now() > Number(challenge.expires_at || 0)) {
        return send(res, 400, { error: "OTP expired or already used. Request a new code." });
      }
      if ((challenge.purpose || "signin") !== "signin") {
        return send(res, 400, { error: "This code cannot be used to sign in. Request a new sign-in code." });
      }
      if (Number(challenge.attempts || 0) >= 5) {
        challenge.consumed = true;
        await writeDb(db);
        return send(res, 429, { error: "Too many incorrect attempts. Please request a new OTP." });
      }
      challenge.attempts = Number(challenge.attempts || 0) + 1;
      const otpStr = String(body.otp || "").trim();
      if (!await checkChallengeOtp(challenge, otpStr)) {
        if (challenge.attempts >= 5) challenge.consumed = true;
        await writeDb(db);
        const remaining = Math.max(0, 5 - challenge.attempts);
        return send(res, remaining === 0 ? 429 : 400, {
          error: remaining === 0
            ? "Too many incorrect attempts. Please request a new OTP."
            : `Invalid OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
        });
      }
      const rawPassword = String(body.password || "");
      if (rawPassword.length > 128) {
        return send(res, 400, { error: "Password must be 128 characters or fewer." });
      }
      const challengeIdentity = { channel: challenge.channel, value: challenge.value };
      const existing = findUserByIdentity(db.users, challengeIdentity);
      const isAllowlistedAdmin = isConfiguredAdmin(challengeIdentity);
      const requestedUsername = String(body.username || "").trim();
      const username = requestedUsername ? normalizeUsername(requestedUsername) : "";
      if (requestedUsername && !username) {
        return send(res, 400, { error: "Username must be 3–24 characters with at least one letter; use letters, numbers, dots, or underscores." });
      }
      if (!existing && !isAllowlistedAdmin && !username) {
        challenge.consumed = true;
        await writeDb(db);
        return send(res, 401, { error: "No account was found for this sign-in. Create an account first." });
      }
      if (!existing && !isAllowlistedAdmin && rawPassword.length < 12) {
        return send(res, 400, { error: "Choose a password with at least 12 characters." });
      }
      if (rawPassword && rawPassword.length < 12) {
        return send(res, 400, { error: "Password must be at least 12 characters." });
      }
      const usernameConflict = username && (db.users || []).find((u) => normalizeUsername(u.username) === username && u.id !== existing?.id);
      if (usernameConflict) return send(res, 409, { error: "That username is already taken. Choose another." });
      const requestedPortal = String(body.portal || body.role || "").toLowerCase();
      const resolvedRole = isAllowlistedAdmin
        ? "admin"
        : (existing?.role || "user");

      if (requestedPortal === "admin" && resolvedRole !== "admin") {
        challenge.consumed = true;
        await writeDb(db);
        return send(res, 403, { error: "This account does not have Administrator access." });
      }

      challenge.consumed = true;
      const nowIso = new Date().toISOString();
      const user = existing || {
        id: `usr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        name: String(body.name || "").trim() || (challenge.channel === "email" ? challenge.value.split("@")[0] : challenge.value),
        email: challenge.channel === "email" ? challenge.value : "",
        phone: challenge.channel === "phone" ? challenge.value : "",
        role: resolvedRole,
        token_version: 1,
        created_at: nowIso
      };
      user.role = resolvedRole;
      user.failed_login_attempts = 0;
      user.locked_until = null;
      user.last_login_at = nowIso;
      if (username) user.username = username;
      if (challenge.channel === "email") user.email_verified_at = user.email_verified_at || nowIso;
      if (challenge.channel === "phone") user.phone_verified_at = user.phone_verified_at || nowIso;
      if (rawPassword) user.password_hash = await hashPassword(rawPassword);

      if (!existing) {
        db.users = [user, ...(db.users || [])];
      } else {
        if (body.name && String(body.name).trim()) existing.name = String(body.name).trim();
        if (challenge.channel === "phone" && existing.phone) existing.phone = normalizePhoneValue(existing.phone);
        Object.assign(existing, user);
        Object.assign(user, existing);
      }

      syncStorePartnerRole(db, user);
      const { session, token } = createUserSession(db, user, req, {
        channel: `${challenge.channel}_otp`,
        remember: body.remember !== false
      });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(user) }, body.remember !== false);
    });
  },
  "POST /api/auth/password/login": async (req, res) => {
    const body = await readBody(req);
    const identity = passwordIdentity(body);
    if (!identity) return send(res, 400, { error: "Enter your MallMaze username or a valid email address." });
    const password = String(body.password || "");
    if (!password) return send(res, 400, { error: "Enter your password." });
    if (password.length > 128) return send(res, 400, { error: "Password must be 128 characters or fewer." });

    const ipLimit = await checkRateLimit(`pw-login-ip:${clientIp(req)}`, 40, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many login attempts. Please wait ${ipLimit.retryAfter}s and try again.` });
    }
    const identityKey = crypto.createHash("sha256").update(`${identity.channel}:${identity.value}`).digest("hex");
    const identityLimit = await checkRateLimit(`pw-login-identity:${identityKey}`, 12, 15 * 60 * 1000);
    if (!identityLimit.allowed) {
      return send(res, 429, { error: `Too many attempts for this account. Please wait ${identityLimit.retryAfter}s and try again.` });
    }

    return withDbLock(async () => {
      const db = await readDb();
      const existing = findUserByIdentity(db.users, identity);
      const comparisonHash = existing?.password_hash || await dummyPasswordHashPromise;
      const passwordMatches = await verifyPassword(password, comparisonHash);
      const unverifiedEmailLogin = identity.channel === "email" && existing && !existing.email_verified_at;
      if (!existing || !existing.password_hash || !passwordMatches || unverifiedEmailLogin) {
        return send(res, 401, { error: "Incorrect username/email or password. You can also sign in with OTP." });
      }

      if (String(existing.role || "").toLowerCase() === "admin") {
        return send(res, 403, { error: "Administrator password sign-in is disabled. Use allowlisted Google sign-in or email OTP." });
      }

      const requestedPortal = String(body.portal || body.role || "").toLowerCase();
      if (requestedPortal === "admin" && String(existing.role || "").toLowerCase() !== "admin") {
        return send(res, 403, { error: "This account does not have Administrator access." });
      }

      existing.failed_login_attempts = 0;
      existing.locked_until = null;
      existing.last_login_at = new Date().toISOString();
      if (!String(existing.password_hash || "").startsWith("scrypt$")) {
        existing.password_hash = await hashPassword(password);
      }
      syncStorePartnerRole(db, existing);
      const { session, token } = createUserSession(db, existing, req, {
        channel: "password",
        remember: body.remember !== false
      });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(existing) }, body.remember !== false);
    });
  },
  "POST /api/auth/google": async (req, res) => {
    if (!env.googleClientId) return send(res, 503, { error: "Google sign-in is not configured yet." });
    const ipLimit = await checkRateLimit(`google-login-ip:${clientIp(req)}`, 30, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many Google sign-in attempts. Please wait ${ipLimit.retryAfter}s.` });
    }
    const body = await readBody(req);
    let googleProfile;
    try {
      googleProfile = await verifyGoogleCredential(body.credential, body.nonce);
    } catch {
      return send(res, 401, { error: "Google sign-in could not be verified. Please try again." });
    }

    const identity = { channel: "email", value: googleProfile.email };
    const requestedPortal = String(body.portal || body.role || "").toLowerCase();
    return withDbLock(async () => {
      const db = await readDb();
      const nonceHash = crypto.createHmac("sha256", env.jwtSecret).update(`mallmaze:google-nonce:v1:${String(body.nonce || "")}`).digest("hex");
      const nonceIndex = (db.google_auth_nonces || []).findIndex((entry) =>
        entry.nonce_hash === nonceHash && Number(entry.expires_at || 0) > Date.now()
      );
      if (nonceIndex < 0) return send(res, 401, { error: "Google sign-in request expired or was already used. Try again." });
      db.google_auth_nonces.splice(nonceIndex, 1);
      const nowIso = new Date().toISOString();
      let user = findUserByIdentity(db.users, identity);
      const isAllowlistedAdmin = isConfiguredAdmin(identity);
      if (!isAllowlistedAdmin && (String(user?.role || "").toLowerCase() === "admin" || requestedPortal === "admin")) {
        await writeDb(db);
        return send(res, 403, { error: "This Google account is not authorized for Administrator access." });
      }
      if (user?.google_sub && user.google_sub !== String(googleProfile.sub || "")) {
        await writeDb(db);
        return send(res, 409, { error: "A different Google account is already linked to this MallMaze account." });
      }
      if (user && !user.email_verified_at) {
        user.password_hash = "";
        revokeAllUserSessions(db, user);
      }
      const isNewUser = !user;
      if (!user) {
        user = {
          id: `usr-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
          name: String(googleProfile.name || "").trim().slice(0, 80) || googleProfile.email.split("@")[0],
          email: googleProfile.email,
          role: isAllowlistedAdmin ? "admin" : "user",
          token_version: 1,
          created_at: nowIso
        };
      }
      if (isAllowlistedAdmin) user.role = "admin";
      user.email = googleProfile.email;
      user.email_verified_at = user.email_verified_at || nowIso;
      user.google_sub = String(googleProfile.sub || "");
      if (!user.username) user.username = createUniqueUsername(db.users, googleProfile.email.split("@")[0]);
      user.last_login_at = nowIso;
      user.failed_login_attempts = 0;
      user.locked_until = null;
      if (isNewUser) db.users = [user, ...(db.users || [])];

      // Store access follows an existing owner relationship. Selecting the
      // Store Partner portal alone never grants merchant permissions.
      syncStorePartnerRole(db, user);
      const { session, token } = createUserSession(db, user, req, { channel: "google", remember: body.remember !== false });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(user) }, body.remember !== false);
    });
  },
  "POST /api/auth/password/reset": async (req, res) => {
    const body = await readBody(req);
    const newPassword = String(body.new_password || body.password || "");
    if (newPassword.length < 12 || newPassword.length > 128) {
      return send(res, 400, { error: "New password must be between 12 and 128 characters." });
    }
    return withDbLock(async () => {
      const db = await readDb();
      const challenge = (db.otp_challenges || []).find((x) => x.id === body.challenge_id);
      if (!challenge || challenge.consumed || Date.now() > Number(challenge.expires_at || 0)) {
        return send(res, 400, { error: "OTP expired or already used. Request a new code." });
      }
      if (challenge.purpose !== "reset_password") {
        return send(res, 400, { error: "Request a password reset code before changing your password." });
      }
      if (Number(challenge.attempts || 0) >= 5) {
        challenge.consumed = true;
        await writeDb(db);
        return send(res, 429, { error: "Too many incorrect attempts. Please request a new OTP." });
      }
      challenge.attempts = Number(challenge.attempts || 0) + 1;
      const otpStr = String(body.otp || "").trim();
      if (!await checkChallengeOtp(challenge, otpStr)) {
        if (challenge.attempts >= 5) challenge.consumed = true;
        await writeDb(db);
        const remaining = Math.max(0, 5 - challenge.attempts);
        return send(res, remaining === 0 ? 429 : 400, {
          error: remaining === 0
            ? "Too many incorrect attempts. Please request a new OTP."
            : `Invalid OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
        });
      }
      const challengeIdentity = { channel: challenge.channel, value: challenge.value };
      const user = findUserByIdentity(db.users, challengeIdentity);
      if (!user) {
        challenge.consumed = true;
        await writeDb(db);
        return send(res, 400, { error: "Unable to reset this account. Request a new code or contact support." });
      }
      challenge.consumed = true;
      user.password_hash = await hashPassword(newPassword);
      if (challenge.channel === "email") user.email_verified_at = user.email_verified_at || new Date().toISOString();
      user.failed_login_attempts = 0;
      user.locked_until = null;
      user.last_login_at = new Date().toISOString();
      revokeAllUserSessions(db, user);
      const { session, token } = createUserSession(db, user, req, {
        channel: `${challenge.channel}_reset`,
        remember: body.remember !== false
      });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(user) }, body.remember !== false);
    });
  },
  "POST /api/auth/password/set": async (req, res) => {
    const body = await readBody(req);
    const newPassword = String(body.password || body.new_password || "");
    if (newPassword.length < 12 || newPassword.length > 128) {
      return send(res, 400, { error: "Password must be between 12 and 128 characters." });
    }
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const user = (db.users || []).find((u) => u.id === gate.user.id || u.id === gate.user.sub);
      if (!user) return send(res, 404, { error: "User not found" });
      if (user.password_hash) {
        const currentPw = String(body.current_password || "");
        if (!currentPw || !await verifyPassword(currentPw, user.password_hash)) {
          return send(res, 403, { error: "Current password is required and must match your existing password." });
        }
      }
      user.password_hash = await hashPassword(newPassword);
      revokeAllUserSessions(db, user);
      const { session, token } = createUserSession(db, user, req, { channel: "password_update", remember: true });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(user) }, true);
    });
  },
  "POST /api/auth/profile": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const user = (db.users || []).find((u) => u.id === gate.user.id || u.id === gate.user.sub);
      if (!user) return send(res, 404, { error: "User not found" });

      if (body.name !== undefined) {
        const nextName = String(body.name || "").trim();
        if (nextName.length < 2 || nextName.length > 80) {
          return send(res, 400, { error: "Full name must be between 2 and 80 characters." });
        }
        user.name = nextName;
      }

      if (body.username !== undefined) {
        const username = normalizeUsername(body.username);
        if (!username) {
          return send(res, 400, { error: "Username must be 3–24 characters with at least one letter; use letters, numbers, dots, or underscores." });
        }
        const conflict = (db.users || []).find((u) => normalizeUsername(u.username) === username && u.id !== user.id);
        if (conflict) return send(res, 409, { error: "That username is already taken. Choose another." });
        user.username = username;
      }

      if (body.challenge_id && body.otp) {
        const challenge = (db.otp_challenges || []).find((x) => x.id === body.challenge_id);
        if (!challenge || challenge.consumed || Date.now() > Number(challenge.expires_at || 0)) {
          return send(res, 400, { error: "Verification OTP expired or already used." });
        }
        if (challenge.purpose !== "bind_contact") {
          return send(res, 400, { error: "Request a contact verification code before linking this email or phone." });
        }
        if (Number(challenge.attempts || 0) >= 5) {
          challenge.consumed = true;
          await writeDb(db);
          return send(res, 429, { error: "Too many incorrect attempts. Request a new verification code." });
        }
        challenge.attempts = Number(challenge.attempts || 0) + 1;
        const otpStr = String(body.otp || "").trim();
        if (!await checkChallengeOtp(challenge, otpStr)) {
          if (challenge.attempts >= 5) challenge.consumed = true;
          await writeDb(db);
          return send(res, challenge.consumed ? 429 : 400, {
            error: challenge.consumed
              ? "Too many incorrect attempts. Request a new verification code."
              : `Invalid verification code. ${5 - challenge.attempts} attempts remaining.`
          });
        }
        const conflict = findUserByIdentity(db.users, { channel: challenge.channel, value: challenge.value });
        if (conflict && conflict.id !== user.id) {
          challenge.consumed = true;
          await writeDb(db);
          return send(res, 409, { error: `This ${challenge.channel} is already linked to another account.` });
        }
        challenge.consumed = true;
        const nowIso = new Date().toISOString();
        if (challenge.channel === "email") {
          user.email = challenge.value;
          user.email_verified_at = nowIso;
        } else if (challenge.channel === "phone") {
          user.phone = challenge.value;
          user.phone_verified_at = nowIso;
        }
      }

      user.updated_at = new Date().toISOString();
      await writeDb(db);
      send(res, 200, { ok: true, user: publicUser(user) });
    });
  },
  "POST /api/auth/logout": async (req, res) => {
    const auth = verifyToken(requestAuthHeader(req));
    if (auth?.jti) {
      await withDbLock(async () => {
        const db = await readDb();
        const sess = (db.sessions || []).find((s) => s.id === auth.jti && s.user_id === auth.sub);
        if (sess && !sess.revoked_at) {
          sess.revoked_at = new Date().toISOString();
          await writeDb(db);
        }
      });
    }
    send(res, 200, { ok: true }, { "set-cookie": clearAuthCookieHeader(), "cache-control": "no-store" });
  },
  "POST /api/auth/logout-all": async (req, res) => {
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const user = (db.users || []).find((u) => u.id === gate.user.id || u.id === gate.user.sub);
      if (!user) return send(res, 404, { error: "User not found" });
      revokeAllUserSessions(db, user);
      await writeDb(db);
      send(res, 200, { ok: true, message: "Signed out of all devices." }, { "set-cookie": clearAuthCookieHeader(), "cache-control": "no-store" });
    });
  },
  "POST /api/auth/demo-login": async (req, res) => {
    if (!env.allowDemoLogin) {
      return send(res, 403, { error: "Demo sign-in is disabled in this environment." });
    }
    const body = await readBody(req);
    const role = String(body.role || "customer").toLowerCase();
    if (role === "admin") {
      return send(res, 403, { error: "Administrator demo sign-in is disabled." });
    }
    return withDbLock(async () => {
      const db = await readDb();
      let demoUser = null;
      if (role === "shop" || role === "store" || role === "merchant") {
        demoUser = { id: "usr-demo-shop", name: "Luxe Store Partner", email: "store.luxe@mallmaze.in", phone: "+919888811111", role: "shop", token_version: 1, created_at: new Date().toISOString() };
      } else {
        demoUser = { id: "usr-demo-customer", name: "Demo Shopper", email: "shopper@mallmaze.in", phone: "+919777722222", role: "user", token_version: 1, created_at: new Date().toISOString() };
      }
      const existing = (db.users || []).find((u) => u.id === demoUser.id || u.email === demoUser.email);
      if (!existing) {
        db.users = [demoUser, ...(db.users || [])];
      } else {
        existing.role = demoUser.role;
        existing.last_login_at = new Date().toISOString();
        demoUser = existing;
      }
      const { session, token } = createUserSession(db, demoUser, req, { channel: "demo", remember: true });
      await writeDb(db);
      sendAuthSuccess(res, 200, { ok: true, token, session_id: session.id, user: publicUser(demoUser) }, true);
    });
  },
  "POST /api/admin/users/role": async (req, res) => {
    const body = await readBody(req);
    const targetUserId = String(body.user_id || "").trim();
    const nextRole = String(body.role || "").toLowerCase();
    if (!targetUserId || !["user", "shop", "admin"].includes(nextRole)) {
      return send(res, 400, { error: "Valid user_id and role (user, shop, admin) are required." });
    }
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAdmin(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const target = (db.users || []).find((u) => String(u.id) === targetUserId);
      if (!target) return send(res, 404, { error: "User not found" });
      target.role = nextRole;
      target.updated_at = new Date().toISOString();
      await writeDb(db);
      send(res, 200, { ok: true, user: publicUser(target) });
    });
  },
  "POST /api/rag/search": async (req, res) => {
    const body = await readBody(req);
    const query = String(body.query || "").trim();
    const city = String(body.city || "").trim();
    const category = String(body.category || "").trim();
    const maxPrice = Number(body.max_price || body.maxPrice || 0);

    const db = await readDb();
    let allProducts = Array.isArray(db.products) ? [...db.products] : [];

    try {
      const mockRaw = readJson(MOCK_DATA_FILE, { products: [] });
      if (Array.isArray(mockRaw.products)) {
        for (const p of mockRaw.products) {
          if (!allProducts.some((x) => String(x.id) === String(p.id))) {
            allProducts.push(p);
          }
        }
      }
    } catch (e) { /* intentionally empty */ }

    const lowerQ = query.toLowerCase();
    const tokens = lowerQ.split(/\s+/).filter((t) => t.length > 1);
    const budgetMatch = query.match(/(?:under|below|less than|within|\bmax\b|rs\.?|₹)?\s*(\d{3,6})/i);
    const parsedMaxPrice = maxPrice || (budgetMatch ? Number(budgetMatch[1]) : 0);

    // Conversational & Knowledge Engine Fallback
    let knowledgeText = "";
    if (lowerQ.includes("hi") || lowerQ.includes("hello") || lowerQ.includes("hey") || lowerQ.includes("who are you")) {
      knowledgeText = "Hello! I am **MallMaze Copilot**, powered by Gemini 3.6 Flash RAG intelligence. I can help you search local products, compare prices across nearby malls, track orders, or answer store policies!";
    } else if (lowerQ.includes("deliver") || lowerQ.includes("shipping") || lowerQ.includes("sla") || lowerQ.includes("fast")) {
      knowledgeText = "MallMaze offers **Rapid Shelf 45-minute delivery** for verified in-stock items from local mall stores. Orders are picked from sealed bins, verified via QR code, and dispatched with live GPS tracking!";
    } else if (lowerQ.includes("return") || lowerQ.includes("refund") || lowerQ.includes("policy")) {
      knowledgeText = "Items can be returned or exchanged directly at the local store or requested via your **Orders / Support** tab. Refunds are processed within 24 hours of item verification.";
    } else if (lowerQ.includes("scan") || lowerQ.includes("receipt") || lowerQ.includes("scan&go")) {
      knowledgeText = "With **Scan&Go**, you can scan item barcodes inside participating stores using your phone, pay digitally via UPI/Razorpay, and walk out with verified digital receipts!";
    } else if (lowerQ.includes("register") || lowerQ.includes("seller") || lowerQ.includes("merchant") || lowerQ.includes("partner")) {
      knowledgeText = "Local shop owners can register their store on MallMaze via the **Register Store** page (`register-store.html`). Once verified, you get automated catalog sync and Rapid Shelf logistics.";
    }

    const scored = allProducts.map((p) => {
      let score = 0;
      const text = `${p.name || ""} ${p.category || ""} ${p.category_name || ""} ${p.storeName || ""} ${p.description || ""} ${p.color || ""} ${p.size || ""} ${p.tags ? p.tags.join(" ") : ""}`.toLowerCase();

      for (const token of tokens) {
        if (text.includes(token)) score += 10;
        if ((p.name || "").toLowerCase().includes(token)) score += 15;
      }

      const pPrice = Math.round(Number(p.price || p.price_inr || (p.price_paise ? p.price_paise / 100 : 0)));
      if (parsedMaxPrice > 0) {
        if (pPrice <= parsedMaxPrice) score += 20;
        else score -= 30;
      }

      if (category && (p.category || "").toLowerCase().includes(category.toLowerCase())) {
        score += 25;
      }

      if (city && (p.city || "").toLowerCase().includes(city.toLowerCase())) {
        score += 15;
      }

      if (p.inStock !== false && (p.stockCount == null || p.stockCount > 0)) {
        score += 5;
      }

      return { product: p, score, priceInr: pPrice };
    });

    const filtered = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, 15);
    const results = filtered.map((f) => ({
      ...f.product,
      match_score: f.score,
      badge: f.score >= 35 ? "Best RAG Match" : f.product.badge || ""
    }));

    let answer = knowledgeText;
    if (results.length > 0) {
      const summary = `Found **${results.length} verified products** matching "${query}"${parsedMaxPrice ? ` under **Rs ${parsedMaxPrice.toLocaleString('en-IN')}**` : ''} in nearby local stores.`;
      answer = knowledgeText ? `${knowledgeText}\n\n${summary}` : summary;
    } else if (!knowledgeText) {
      answer = `I checked local stores near ${city || 'your area'}, but couldn't find exact matches for "${query}". Try searching for categories like **Fashion**, **Electronics**, or **Shoes**.`;
    }

    send(res, 200, {
      ok: true,
      query,
      answer,
      intent: {
        tokens,
        max_price: parsedMaxPrice || null,
        category: category || null,
        results_count: results.length
      },
      suggestions: [
        "👔 Blue blazer under 5000",
        "👟 Running shoes in stock",
        "🎧 Noise canceling headphones",
        "⚡ Rapid 45-min delivery items"
      ],
      results
    });
  },
  "GET /api/rag/search": async (req, res, parsed) => {
    const query = String(parsed.searchParams.get("query") || parsed.searchParams.get("q") || "").trim();
    const maxPrice = Number(parsed.searchParams.get("max_price") || 0);
    const category = String(parsed.searchParams.get("category") || "").trim();
    const city = String(parsed.searchParams.get("city") || "").trim();

    const db = await readDb();
    let allProducts = Array.isArray(db.products) ? [...db.products] : [];
    try {
      const mockRaw = readJson(MOCK_DATA_FILE, { products: [] });
      if (Array.isArray(mockRaw.products)) {
        for (const p of mockRaw.products) {
          if (!allProducts.some((x) => String(x.id) === String(p.id))) allProducts.push(p);
        }
      }
    } catch (e) { /* intentionally empty */ }

    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    const budgetMatch = query.match(/(?:under|below|less than|within|\bmax\b|rs\.?|₹)?\s*(\d{3,6})/i);
    const parsedMaxPrice = maxPrice || (budgetMatch ? Number(budgetMatch[1]) : 0);

    const scored = allProducts.map((p) => {
      let score = 0;
      const text = `${p.name || ""} ${p.category || ""} ${p.storeName || ""} ${p.description || ""} ${p.color || ""}`.toLowerCase();
      for (const token of tokens) {
        if (text.includes(token)) score += 10;
        if ((p.name || "").toLowerCase().includes(token)) score += 15;
      }
      const pPrice = Math.round(Number(p.price || p.price_inr || (p.price_paise ? p.price_paise / 100 : 0)));
      if (parsedMaxPrice > 0) {
        if (pPrice <= parsedMaxPrice) score += 20;
        else score -= 30;
      }
      return { product: p, score, priceInr: pPrice };
    });

    const filtered = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, 15);
    const results = filtered.map((f) => ({ ...f.product, match_score: f.score }));
    send(res, 200, { ok: true, query, results, answer: `Found ${results.length} products.` });
  },
  "GET /api/delivery/track": async (req, res, parsed) => {
    const orderId = String(parsed.searchParams.get("order_id") || parsed.searchParams.get("id") || "");
    const db = await readDb();
    const order = (db.orders || []).find((o) => String(o.id) === orderId);
    const job = (db.delivery_jobs || []).find((j) => String(j.order_id) === orderId);

    const tracking = {
      order_id: orderId || "ORD-LIVE-1024",
      status: job?.status || order?.status || "out_for_delivery",
      step_index: job?.status === "delivered" ? 4 : 3,
      timeline: [
        { title: "Order Placed", description: "Order confirmed by customer", time: "10:15 AM", done: true },
        { title: "Store Picked & Packed", description: "Items verified & sealed in Rapid Shelf", time: "10:25 AM", done: true },
        { title: "Courier Handoff", description: "Package handed to delivery partner", time: "10:35 AM", done: true },
        { title: "Out for Delivery", description: "Driver en route to customer location", time: "10:45 AM", done: job?.status === "delivered", current: job?.status !== "delivered" },
        { title: "Delivered", description: "Package handed over with OTP verification", time: "Est. 11:15 AM", done: job?.status === "delivered", current: job?.status === "delivered" }
      ],
      courier: {
        name: job?.provider || "MallMaze Express Delivery",
        driver_name: "Ramesh K.",
        driver_phone: "+91 98765 43210",
        vehicle: "EV Scooter (TS 09 EQ 4812)",
        estimated_minutes: job?.estimated_minutes || 18,
        rating: 4.9
      }
    };
    send(res, 200, { ok: true, tracking });
  },
  "GET /api/db/export": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const mode = usePostgres() ? "postgresql" : "local_json_db";
    const safeDb = {
      ...db,
      users: (db.users || []).map((u) => publicUser(u)),
      otp_challenges: undefined,
      sessions: undefined
    };
    send(res, 200, {
      ok: true,
      database_mode: mode,
      db_file: DB_FILE,
      stats: {
        users: (db.users || []).length,
        stores: (db.stores || []).length,
        products: (db.products || []).length,
        malls: (db.malls || []).length,
        cities: (db.cities || []).length,
        orders: (db.orders || []).length,
        otp_challenges: (db.otp_challenges || []).length
      },
      data: safeDb
    });
  },
  "GET /api/catalog/all": async (req, res, parsed) => {
    const db = await readDb();
    const city = String(parsed.searchParams.get("city") || "").toLowerCase();
    const category = String(parsed.searchParams.get("category") || "").toLowerCase();

    let products = Array.isArray(db.products) ? [...db.products] : [];
    if (city) products = products.filter((p) => String(p.city || "").toLowerCase().includes(city));
    if (category) products = products.filter((p) => String(p.category || "").toLowerCase().includes(category));

    send(res, 200, {
      ok: true,
      count: products.length,
      products,
      stores: db.stores || [],
      malls: db.malls || [],
      cities: db.cities || []
    });
  },
  "GET /api/stores/all": async (req, res) => {
    const db = await readDb();
    send(res, 200, {
      ok: true,
      count: (db.stores || []).length,
      stores: (db.stores || []).map(publicStore)
    });
  },
  "GET /api/locations/all": async (req, res) => {
    const db = await readDb();
    send(res, 200, {
      ok: true,
      cities: db.cities || ["Bangalore", "Mumbai", "Delhi NCR", "Hyderabad", "Chennai"],
      malls: db.malls || []
    });
  },
  "POST /api/products/manage": async (req, res) => {
    const db = await readDb();
    const body = await readBody(req);
    if (!body.name || !body.store_id) {
      return send(res, 400, { error: "Product name and store_id are required" });
    }
    const gate = requireShopAccess(req, db, String(body.store_id));
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const priceInr = Math.round(Number(body.price_inr || body.price || 0));
    const pricePaise = body.price_paise ? Number(body.price_paise) : priceInr * 100;
    const product = {
      id: body.id || `p-${Date.now()}`,
      name: String(body.name).trim(),
      category: String(body.category || "General").trim(),
      price_inr: priceInr,
      price_paise: pricePaise,
      mrp_paise: Number(body.mrp_paise || pricePaise * 1.3),
      stock_qty: Math.max(0, Number(body.stock_qty || body.stock || 10)),
      barcode: String(body.barcode || `890${Date.now().toString().slice(-9)}`),
      store_id: String(body.store_id),
      store_name: String(body.store_name || "Local Store"),
      mall_name: String(body.mall_name || "Local Mall"),
      city: String(body.city || "Bangalore"),
      trust_tier: String(body.trust_tier || "rapid"),
      image_url: String((Array.isArray(body.images) && body.images[0]) || body.image_url || "assets/media/hero-mall.jpg"),
      images: Array.isArray(body.images) ? body.images : (body.image_url ? [body.image_url] : []),
      description: String(body.description || ""),
      rating: Number(body.rating || 4.8),
      is_active: body.is_active !== false,
      created_at: body.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    db.products = upsertById(db.products, product);
    await writeDb(db);
    await invalidateCatalogCache([product.store_id]);
    send(res, 200, { ok: true, product });
  },
  "POST /api/payments/quote": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const orderType = String(body.order_type || body.orderType || "delivery").toLowerCase();
    let items;
    try {
      items = await canonicalCheckoutItems(db, body.items || []);
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not validate the cart." });
    }
    let totals;
    try {
      totals = computeTotals(items, { order_type: orderType, coupon_code: body.coupon_code });
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not calculate the checkout total." });
    }
    if (!totals.totalPaise) return send(res, 400, { error: "Cart is empty." });
    const splits = computeStoreSplits(totals.lineItems, env.storeCommissionBps);
    const storeIds = splits.map((split) => split.store_id);
    const remote = await readBaseCatalog();
    const storeRegistry = checkoutStoreRegistry(db, remote);
    const storeCheck = validateCheckoutStoreIds(storeIds, storeRegistry);
    if (!storeCheck.ok) return send(res, 400, { error: storeCheck.error });
    const commissionPaise = splits.reduce((sum, split) => sum + Number(split.commission_paise || 0), 0);
    if (totals.couponDiscountPaise > commissionPaise + totals.platformFeePaise) {
      return send(res, 400, { error: "This coupon exceeds the promotion amount MallMaze can fund for this cart." });
    }
    const deliveryPartner = totals.deliveryFeePaise > 0
      ? (db.delivery_partners || []).find((partner) => partner.is_default === true && partner.payout_status === "active" && partner.bank_verification_status === "verified" && partner.payout_account_ref && !partner.payout_mock)
      : null;
    const payoutReadiness = checkoutPayoutReadiness(db, storeIds, storeRegistry);
    const payoutError = payoutReadiness.ok && totals.deliveryFeePaise > 0 && !deliveryPartner
      ? "Online delivery checkout is temporarily unavailable until MallMaze has a verified delivery partner payout account. Please choose store pickup or try again later."
      : payoutReadiness.error || "";
    const testModeNoTransfers = isRazorpayTestMode() && Boolean(payoutError);
    send(res, 200, {
      ok: true,
      totals,
      items: totals.lineItems,
      checkout_ready: !payoutError || isRazorpayTestMode(),
      checkout_error: !isRazorpayTestMode() ? payoutError : "",
      test_mode: isRazorpayTestMode(),
      test_mode_no_transfers: testModeNoTransfers
    });
  },
  "POST /api/payments/razorpay/order": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const orderType = String(body.order_type || body.orderType || "delivery").toLowerCase();
    let checkoutItems;
    try {
      checkoutItems = await canonicalCheckoutItems(db, body.items || []);
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not validate the cart." });
    }
    let totals;
    try {
      totals = computeTotals(checkoutItems, { order_type: orderType, coupon_code: body.coupon_code });
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not calculate the checkout total." });
    }
    if (!totals.totalPaise) return send(res, 400, { error: "Cart is empty" });
    const splits = computeStoreSplits(totals.lineItems, env.storeCommissionBps);
    if (!splits.length) return send(res, 400, { error: "Each cart item must belong to a store for automated payouts" });
    const storeIds = splits.map((split) => split.store_id);
    const remote = await readBaseCatalog();
    const storeRegistry = checkoutStoreRegistry(db, remote);
    const storeCheck = validateCheckoutStoreIds(storeIds, storeRegistry);
    if (!storeCheck.ok) return send(res, 400, { error: storeCheck.error });
    const commissionPaise = splits.reduce((sum, split) => sum + Number(split.commission_paise || 0), 0);
    if (totals.couponDiscountPaise > commissionPaise + totals.platformFeePaise) {
      return send(res, 400, { error: "This coupon exceeds the promotion amount MallMaze can fund for this cart." });
    }
    const deliveryPartner = totals.deliveryFeePaise > 0
      ? (db.delivery_partners || []).find((partner) => partner.is_default === true && partner.payout_status === "active" && partner.bank_verification_status === "verified" && partner.payout_account_ref && !partner.payout_mock)
      : null;
    const payoutReadiness = checkoutPayoutReadiness(db, storeIds, storeRegistry);
    const payoutError = payoutReadiness.ok && totals.deliveryFeePaise > 0 && !deliveryPartner
      ? "Online delivery checkout is temporarily unavailable until MallMaze has a verified delivery partner payout account. Please choose store pickup or try again later."
      : payoutReadiness.error || "";
    const testMode = isRazorpayTestMode();
    if (payoutError && !testMode) return send(res, 400, { error: payoutError });
    const testModeNoTransfers = testMode && Boolean(payoutError);
    const storeById = new Map((db.stores || []).map((store) => [String(store.id), store]));
    const holdHours = Number(env.payoutHoldHours || 0);
    const holdUntil = holdHours > 0 ? Math.floor(Date.now() / 1000) + holdHours * 3600 : 0;
    const storeTransfers = (testModeNoTransfers ? [] : buildOrderTransfers(splits, storeById, holdUntil)).map((t) => ({
      ...t,
      notes: { ...t.notes, recipient_type: "store", order_id: "", app_customer_id: auth.sub }
    }));
    const appOrderId = `ORD-${Date.now()}`;
    const receipt = appOrderId.slice(0, 40);
    const deliveryTransfer = testModeNoTransfers ? null : buildDeliveryPartnerTransfer(deliveryPartner, totals.deliveryFeePaise, holdUntil);
    const transfers = [...storeTransfers, ...(deliveryTransfer ? [deliveryTransfer] : [])].map((transfer) => ({
      ...transfer,
      notes: { ...transfer.notes, order_id: appOrderId, app_customer_id: auth.sub }
    }));
    const transferTotalPaise = transfers.reduce((sum, transfer) => sum + Number(transfer.amount || 0), 0);
    if (transferTotalPaise > totals.totalPaise) return send(res, 400, { error: "Payout allocation exceeds the customer payment. Please contact support." });
    const allocation = {
      store_gross_paise: splits.reduce((sum, split) => sum + Number(split.gross_paise || 0), 0),
      store_commission_paise: commissionPaise,
      store_net_paise: splits.reduce((sum, split) => sum + Number(split.net_payable_paise || 0), 0),
      delivery_partner_paise: totals.deliveryFeePaise,
      platform_fee_paise: totals.platformFeePaise,
      tax_paise: totals.taxPaise,
      coupon_discount_paise: totals.couponDiscountPaise,
      mallmaze_retained_before_tax_paise: commissionPaise + totals.platformFeePaise,
      mallmaze_retained_after_promo_paise: commissionPaise + totals.platformFeePaise - totals.couponDiscountPaise,
      total_transfer_paise: transferTotalPaise,
      payout_mode: testModeNoTransfers ? "test_no_transfers" : (testMode ? "razorpay_route_test" : "razorpay_route"),
      unreconciled_paise: totals.totalPaise - transferTotalPaise - commissionPaise - totals.platformFeePaise - totals.taxPaise + totals.couponDiscountPaise
    };
    if (!testModeNoTransfers && allocation.unreconciled_paise !== 0) return send(res, 400, { error: "Order totals do not balance with the payout allocation. Please contact support." });
    let razorpayOrder;
    try {
      razorpayOrder = await createRazorpayOrder({
        amount: totals.totalPaise,
        receipt,
        notes: { app_order_id: appOrderId, customer_id: auth.sub, order_type: orderType },
        transfers
      });
    } catch (error) {
      const status = error.code === "PAYMENT_PROVIDER_NOT_CONFIGURED" ? 503 : 502;
      return send(res, status, { error: error.code === "PAYMENT_PROVIDER_NOT_CONFIGURED" ? error.message : "Razorpay could not create this payment order. Please retry in a moment." });
    }
    const order = {
      id: appOrderId,
      customer_id: auth.sub,
      order_type: orderType,
      status: orderType === "reserve" ? "reserved" : "payment_pending",
      payment_status: "created",
      razorpay_order_id: razorpayOrder.id,
      customer_name: String(body.delivery?.name || auth.name || "").trim(),
      customer_phone: String(body.delivery?.phone || auth.phone || "").trim(),
      customer_email: String(body.delivery?.email || auth.email || "").trim().toLowerCase(),
      totals,
      payout_splits: splits,
      payout_transfers: transfers,
      payout_allocation: allocation,
      payout_mode: allocation.payout_mode,
      payment_environment: testMode ? "test" : "live",
      delivery_partner_id: deliveryPartner?.id || "",
      delivery: orderType === "reserve" ? null : (body.delivery || null),
      pickup: body.pickup || null,
      items: totals.lineItems,
      created_at: new Date().toISOString()
    };
    let deliveryJob = null;
    if (razorpayOrder.mock) {
      order.razorpay_payment_id = `pay_mock_${Date.now()}`;
      markOrderPaid(order, db, order.razorpay_payment_id);
      deliveryJob = (db.delivery_jobs || []).find((j) => j.order_id === order.id) || null;
    }
    db.orders = [order, ...(db.orders || [])];
    await writeDb(db);
    if (razorpayOrder.mock) {
      await invalidateCatalogCache(storeIds);
    }
    send(res, 200, {
      ok: true,
      key_id: env.razorpayKeyId,
      mock: Boolean(razorpayOrder.mock),
      order: {
        id: order.id,
        razorpay_order_id: order.razorpay_order_id,
        amount: totals.totalPaise,
        currency: "INR",
        totals,
        payout_mode: order.payout_mode
      },
      delivery: deliveryJob
    });
  },
  "POST /api/payments/razorpay/qr": async (_req, res) => {
    send(res, 410, { error: "Unallocated QR payments are retired. Use checkout so store commission and recipient payouts are calculated for the order." });
  },
  "POST /api/payments/razorpay/verify": async (req, res) => {
    const body = await readBody(req);
    const verifyKey = `rpay-verify:${String(body.razorpay_order_id || "")}:${String(body.razorpay_payment_id || "")}`;
    const { result: payload } = await runIdempotent(verifyKey, () =>
      withDbLock(async () => {
        const db = await readDb();
        const gate = requireAuth(req, db);
        if (gate.error) return { status: gate.status, body: { error: gate.error } };
        const auth = gate.user;
        const ok = verifyRazorpaySignature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature);
        if (!ok) return { status: 400, body: { error: "Payment signature verification failed" } };
        const order = (db.orders || []).find((o) => o.razorpay_order_id === body.razorpay_order_id && o.customer_id === auth.sub);
        if (!order) return { status: 404, body: { error: "Order not found" } };
        let providerPayment;
        try {
          providerPayment = await confirmCapturedPayment(
            body.razorpay_payment_id,
            order.razorpay_order_id,
            order.totals?.totalPaise,
            razorpayCreds()
          );
        } catch (error) {
          const status = error.code === "PAYMENT_MISMATCH" || error.code === "PAYMENT_REFERENCE_INVALID" ? 400 : 502;
          return { status, body: { error: error.message || "Could not confirm payment with Razorpay." } };
        }
        if (!providerPayment.ok) {
          return {
            status: 409,
            body: { error: "Razorpay has not confirmed capture yet. Your order will update after payment confirmation.", payment_status: providerPayment.status }
          };
        }
        const result = markOrderPaid(order, db, body.razorpay_payment_id);
        await writeDb(db);
        await invalidateCatalogCache();
        emitOrderEvent(order.customer_id, {
          order_id: result.order?.id,
          status: result.order?.status || "paid",
          payment_status: result.order?.payment_status || "paid"
        });
        defaultQueue.enqueue("order_paid_audit", async () => {
          log("info", "order_paid_verified", { order_id: result.order?.id, payment_id: body.razorpay_payment_id });
        });
        return { status: 200, body: { ok: true, order: publicOrder(db, result.order), delivery: result.delivery } };
      })
    );
    send(res, payload.status, payload.body);
  },
  "POST /api/payments/razorpay/webhook": async (req, res) => {
    const raw = await readRawBody(req);
    const signature = req.headers["x-razorpay-signature"];
    if (!env.razorpayWebhookSecret) {
      return send(res, 503, { error: "Razorpay webhook secret is not configured." });
    }
    if (!verifyWebhookSignature(raw, signature)) {
      return send(res, 400, { error: "Invalid webhook signature" });
    }
    const event = JSON.parse(raw || "{}");
    const payment = event.payload?.payment?.entity || {};
    const orderId = payment.order_id || event.payload?.order?.entity?.id || "";
    const db = await readDb();
    const order = (db.orders || []).find((item) => item.razorpay_order_id === orderId);
    if (order && event.event === "payment.captured"
      && String(payment.status || "").toLowerCase() === "captured"
      && payment.captured === true
      && Number(payment.amount) === Number(order.totals?.totalPaise || 0)
      && String(payment.currency || "").toUpperCase() === "INR") {
      markOrderPaid(order, db, payment.id || order.razorpay_payment_id || "");
      await writeDb(db);
    }
    const eventName = String(event.event || "");
    if (eventName.startsWith("transfer.")) {
      applyTransferWebhook(db, event);
      await writeDb(db);
    } else if (["settlement.processed", "settlement.failed"].includes(eventName)) {
      const settlement = event.payload?.settlement?.entity || {};
      if (settlement.id) {
        let transfers;
        try {
          transfers = await fetchTransfersForSettlement(settlement.id, razorpayCreds());
        } catch (error) {
          console.error("Could not reconcile Razorpay settlement webhook:", error.message || error);
          return send(res, 502, { error: "Could not reconcile the Razorpay settlement. The webhook can be retried." });
        }
        for (const transfer of transfers) {
          const settlementStatus = eventName === "settlement.processed"
            ? (transfer.settlement_status || "settled")
            : (transfer.settlement_status || "failed");
          applyTransferWebhook(db, {
            event: "transfer.processed",
            payload: { transfer: { entity: { ...transfer, recipient_settlement_id: settlement.id, settlement_status: settlementStatus } } }
          });
        }
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }
    } else if (eventName.startsWith("product.route.")) {
      const product = event.payload?.merchant_product?.entity || {};
      const linkedAccountId = String(event.account_id || product.merchant_id || "");
      const recipient = [...(db.stores || []), ...(db.delivery_partners || [])]
        .find((item) => String(item.payout_account_ref || "") === linkedAccountId);
      if (recipient) {
        try {
          await refreshStorePayoutStatus(recipient, razorpayCreds());
        } catch (error) {
          console.error("Could not refresh Razorpay Route account status:", error.message || error);
          return send(res, 502, { error: "Could not refresh the Route account status. The webhook can be retried." });
        }
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }
    }
    send(res, 200, { ok: true });
  },
  "GET /api/orders/stream": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const uid = String(gate.user.sub || gate.user.id || "");
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, user_id: uid })}\n\n`);
    const unsubscribe = subscribeUserOrders(uid, (payload) => {
      try {
        res.write(`event: ${payload.type || "order_updated"}\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // stream closed
      }
    });
    const heartbeat = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(heartbeat);
      }
    }, 20_000);
    heartbeat.unref?.();
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  },
  "GET /api/orders": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const uid = String(auth.sub || auth.id || "");
    const userPhone = auth.phone ? normalizePhoneValue(auth.phone) : "";
    const returnsByOrder = new Map((db.returns || []).map((r) => [String(r.order_id), r]));

    const onlineAndPos = (db.orders || [])
      .filter((o) => {
        if (String(o.customer_id || "") === uid) return true;
        if (o.source === "mini_pos" && userPhone && o.customer_phone && normalizePhoneValue(o.customer_phone) === userPhone) return true;
        return false;
      })
      .map((order) => {
        const pub = publicOrder(db, order);
        const isPos = order.source === "mini_pos";
        const ret = returnsByOrder.get(String(order.id)) || null;
        return {
          ...pub,
          channel: isPos ? "pos_counter" : "online_delivery",
          channel_label: isPos ? "In-Store POS" : "Online Delivery",
          return_eligible: ["paid", "mock_paid", "completed", "delivered"].includes(String(order.payment_status || order.status || "").toLowerCase()),
          return_request: ret
        };
      });

    const scanOrders = (db.scan_receipts || [])
      .filter((r) => String(r.user_id || "") === uid)
      .map((r) => {
        const ret = returnsByOrder.get(String(r.id)) || null;
        return {
          id: r.id,
          created_at: r.created_at,
          status: r.status || "paid",
          payment_status: r.payment_status || "paid",
          total_paise: Number(r.total_paise || 0),
          totals: { totalPaise: Number(r.total_paise || 0), lineItems: r.items || [] },
          items: r.items || [],
          store_id: r.store_id || "",
          receipt_token: r.token,
          channel: "scan_and_go",
          channel_label: "Scan & Go",
          return_eligible: true,
          return_request: ret
        };
      });

    const rsvOrders = (db.reservations || [])
      .filter((r) => String(r.customer_id || "") === uid)
      .map((r) => {
        const ret = returnsByOrder.get(String(r.id)) || null;
        const totalInr = Number(r.pricing?.total_order_inr || 0);
        return {
          id: r.id,
          created_at: r.created_at,
          status: r.status || "ready_for_pickup",
          payment_status: r.token_payment?.status || "paid",
          total_paise: totalInr * 100,
          totals: { totalPaise: totalInr * 100 },
          items: [{
            product_id: r.product_id,
            name: r.product_name,
            qty: r.qty || 1,
            unit_amount_paise: Number(r.pricing?.unit_price_inr || totalInr) * 100,
            store_id: r.store_id
          }],
          store_id: r.store_id,
          store_name: r.store_name,
          pickup_otp: r.otp_code,
          channel: "in_store_pickup",
          channel_label: "Reserve & Pick Up",
          return_eligible: r.status === "completed",
          return_request: ret
        };
      });

    const unified = [...onlineAndPos, ...scanOrders, ...rsvOrders]
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    send(res, 200, { orders: unified });
  },
  "GET /api/orders/detail": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const uid = String(auth.sub || auth.id || "");
    const id = String(parsed.searchParams.get("id") || "");
    if (!id) return send(res, 400, { error: "Order id is required" });
    const order = (db.orders || []).find((o) => String(o.id) === id && (String(o.customer_id || "") === uid || auth.role === "admin"));
    if (order) return send(res, 200, { order: publicOrder(db, order), events: orderEvents(db, order) });
    const scan = (db.scan_receipts || []).find((r) => String(r.id) === id && (String(r.user_id || "") === uid || auth.role === "admin"));
    if (scan) return send(res, 200, { order: { ...publicScanReceipt(scan), channel: "scan_and_go", channel_label: "Scan & Go" }, events: [] });
    const rsv = (db.reservations || []).find((r) => String(r.id) === id && (String(r.customer_id || "") === uid || auth.role === "admin"));
    if (rsv) return send(res, 200, { order: { ...rsv, channel: "in_store_pickup", channel_label: "Reserve & Pick Up" }, events: [] });
    return send(res, 404, { error: "Order not found" });
  },
  "GET /api/returns": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const uid = String(auth.sub || auth.id || "");
    const storeId = String(parsed.searchParams.get("store_id") || "").trim();
    let list = db.returns || [];
    if (String(auth.role || "").toLowerCase() === "admin") {
      if (storeId) list = list.filter((r) => String(r.store_id) === storeId);
    } else if (storeId) {
      if (!storeOwnedBy(db, storeId, uid)) return send(res, 403, { error: "Store access required" });
      list = list.filter((r) => String(r.store_id) === storeId);
    } else {
      list = list.filter((r) => String(r.user_id) === uid);
    }
    send(res, 200, { ok: true, returns: list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) });
  },
  "POST /api/returns": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const uid = String(gate.user.sub || gate.user.id || "");
      const orderId = String(body.order_id || "").trim();
      const type = String(body.type || "return").toLowerCase() === "exchange" ? "exchange" : "return";
      const preferredChannel = String(body.preferred_channel || "in_store").toLowerCase() === "pickup" ? "pickup" : "in_store";
      const reason = String(body.reason || "").trim() || "Customer requested cross-channel return/exchange";
      if (!orderId) return send(res, 400, { error: "order_id is required" });

      const existingActive = (db.returns || []).find((r) => String(r.order_id) === orderId && !["rejected", "cancelled"].includes(String(r.status || "")));
      if (existingActive) return send(res, 409, { error: "A return or exchange request already exists for this order.", return_request: existingActive });

      let sourceChannel = "";
      let items = [];
      let storeId = String(body.store_id || "");
      const ord = (db.orders || []).find((o) => String(o.id) === orderId && String(o.customer_id || "") === uid);
      const scan = !ord && (db.scan_receipts || []).find((r) => String(r.id) === orderId && String(r.user_id || "") === uid);
      const rsv = !ord && !scan && (db.reservations || []).find((r) => String(r.id) === orderId && String(r.customer_id || "") === uid);

      if (ord) {
        sourceChannel = ord.source === "mini_pos" ? "pos_counter" : "online_delivery";
        items = ord.items || ord.totals?.lineItems || [];
        storeId = storeId || String(ord.store_id || items[0]?.store_id || "");
      } else if (scan) {
        sourceChannel = "scan_and_go";
        items = scan.items || [];
        storeId = storeId || String(scan.store_id || items[0]?.store_id || "");
      } else if (rsv) {
        if (rsv.status !== "completed") return send(res, 400, { error: "Only picked-up reservations can be returned or exchanged." });
        sourceChannel = "in_store_pickup";
        items = [{ product_id: rsv.product_id, name: rsv.product_name, qty: rsv.qty || 1, store_id: rsv.store_id }];
        storeId = storeId || String(rsv.store_id || "");
      } else {
        return send(res, 404, { error: "Order not found for your account" });
      }

      const now = new Date().toISOString();
      const retRecord = {
        id: `RET-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        order_id: orderId,
        user_id: uid,
        store_id: storeId,
        source_channel: sourceChannel,
        preferred_channel: preferredChannel,
        type,
        reason,
        items,
        status: "requested",
        restocked: false,
        created_at: now,
        updated_at: now
      };
      db.returns = [retRecord, ...(db.returns || [])];
      await writeDb(db);
      send(res, 200, { ok: true, return_request: retRecord });
    });
  },
  "POST /api/returns/process": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const retId = String(body.id || "").trim();
      const nextStatus = String(body.status || "completed").toLowerCase();
      if (!["approved", "completed", "rejected"].includes(nextStatus)) {
        return send(res, 400, { error: "Status must be approved, completed, or rejected" });
      }
      const ret = (db.returns || []).find((r) => String(r.id) === retId);
      if (!ret) return send(res, 404, { error: "Return request not found" });
      const gate = requireShopAccess(req, db, ret.store_id || "admin");
      if (gate.error) return send(res, gate.status, { error: gate.error });

      ret.status = nextStatus;
      ret.updated_at = new Date().toISOString();
      ret.processed_by = gate.user.sub || gate.user.id;

      if ((nextStatus === "approved" || nextStatus === "completed") && !ret.restocked && ret.type === "return") {
        ret.restocked = true;
        for (const item of ret.items || []) {
          const pid = String(item.product_id || item.id || "");
          const qty = Math.max(1, Number(item.qty || 1));
          const prod = (db.products || []).find((p) => String(p.id) === pid);
          if (prod) {
            prod.stock_qty = Number(prod.stock_qty || 0) + qty;
            prod.updated_at = ret.updated_at;
            db.stock_events = [{
              id: `stock-ret-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
              store_id: String(prod.store_id || ret.store_id || ""),
              product_id: pid,
              event_type: "return_restock",
              qty_delta: qty,
              stock_after: prod.stock_qty,
              reason: `Cross-channel return ${ret.id} (${ret.preferred_channel})`,
              created_at: ret.updated_at
            }, ...(db.stock_events || [])];
          }
        }
      }
      await writeDb(db);
      send(res, 200, { ok: true, return_request: ret });
    });
  },
  "GET /api/cart": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const uid = String(gate.user.sub || gate.user.id || "");
    send(res, 200, { ok: true, items: Array.isArray(db.user_carts?.[uid]) ? db.user_carts[uid] : [] });
  },
  "PUT /api/cart": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const uid = String(gate.user.sub || gate.user.id || "");
      const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
      db.user_carts[uid] = items;
      await writeDb(db);
      send(res, 200, { ok: true, items });
    });
  },
  "GET /api/wishlist": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const uid = String(gate.user.sub || gate.user.id || "");
    send(res, 200, { ok: true, items: Array.isArray(db.user_wishlists?.[uid]) ? db.user_wishlists[uid] : [] });
  },
  "PUT /api/wishlist": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const uid = String(gate.user.sub || gate.user.id || "");
      const items = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
      db.user_wishlists[uid] = items;
      await writeDb(db);
      send(res, 200, { ok: true, items });
    });
  },
  "GET /api/notifications": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const userOrders = (db.orders || []).filter((order) => order.customer_id === auth.sub || auth.role === "admin");
    const events = userOrders.flatMap((order) => orderEvents(db, order)).slice(0, 60);
    const receipts = (db.scan_receipts || [])
      .filter((receipt) => receipt.user_id === auth.sub || auth.role === "admin")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 30)
      .map(publicScanReceipt);
    const tickets = (db.support_tickets || [])
      .filter((ticket) => ticket.user_id === auth.sub || auth.role === "admin")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, 30);
    send(res, 200, { events, receipts, tickets });
  },
  "POST /api/scan/receipts": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const auth = gate.user;
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!rawItems.length) return send(res, 400, { error: "Scan cart is empty." });

      const remote = await readBaseCatalog();
      const mock = readJson(MOCK_DATA_FILE, { products: [] });
      const catalogProducts = mergeById(mock.products, remote.data?.products, db.products);
      const catalogById = new Map(catalogProducts.map((p) => [String(p.id), p]));
      const dbProductById = new Map((db.products || []).map((p) => [String(p.id), p]));

      const requestedCounts = new Map();
      const normalizedItems = [];
      for (const item of rawItems) {
        const pid = String(item.product_id || item.id || item.code || "").trim();
        const qty = Math.max(1, Math.min(99, Math.floor(Number(item.qty || item.quantity || 1))));
        const catalogProd = catalogById.get(pid) || dbProductById.get(pid);
        if (catalogProd) {
          if (catalogProd.is_active === false) {
            return send(res, 400, { error: `${catalogProd.name || "Scanned item"} is currently unavailable.` });
          }
          requestedCounts.set(pid, (requestedCounts.get(pid) || 0) + qty);
          const dbProd = dbProductById.get(pid) || catalogProd;
          const stockVal = dbProd.stock_qty ?? dbProd.stock ?? dbProd.stockCount;
          const available = Number.isFinite(Number(stockVal)) ? Math.max(0, Math.floor(Number(stockVal))) : 0;
          if (requestedCounts.get(pid) > available) {
            return send(res, 409, {
              error: `${catalogProd.name || "Item"} has only ${available} available in store stock.`
            });
          }
          const canonicalPaise = productPricePaise(catalogProd);
          const unitPaise = canonicalPaise > 0
            ? canonicalPaise
            : Math.max(0, Number(item.unit_amount_paise || Math.round(Number(item.price || item.price_inr || 0) * 100)));
          normalizedItems.push({
            product_id: pid,
            code: String(item.code || pid),
            name: String(catalogProd.name || item.name || "Scanned item").slice(0, 120),
            store_id: String(catalogProd.store_id || catalogProd.storeId || body.store_id || ""),
            qty,
            unit_amount_paise: unitPaise,
            line_total_paise: unitPaise * qty
          });
        } else {
          const unitPaise = Math.max(0, Number(item.unit_amount_paise || Math.round(Number(item.price || item.price_inr || 0) * 100)));
          normalizedItems.push({
            product_id: pid,
            code: String(item.code || pid),
            name: String(item.name || "Scanned item").slice(0, 120),
            store_id: String(body.store_id || ""),
            qty,
            unit_amount_paise: unitPaise,
            line_total_paise: unitPaise * qty
          });
        }
      }

      const subtotalPaise = normalizedItems.reduce((sum, item) => sum + item.line_total_paise, 0);
      if (!subtotalPaise) return send(res, 400, { error: "Scan cart is empty or contains only zero-price items" });

      const now = new Date().toISOString();
      for (const [pid, qty] of requestedCounts) {
        let prod = dbProductById.get(pid);
        if (!prod) {
          const cat = catalogById.get(pid);
          if (cat) {
            prod = { ...cat, stock_qty: Math.max(0, Number(cat.stock_qty ?? cat.stock ?? 0)) };
            db.products = [prod, ...(db.products || [])];
            dbProductById.set(pid, prod);
          }
        }
        if (prod) {
          prod.stock_qty = Math.max(0, Number(prod.stock_qty ?? prod.stock ?? 0) - qty);
          prod.updated_at = now;
          db.stock_events = [{
            id: `stock-scan-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
            store_id: String(prod.store_id || prod.storeId || body.store_id || ""),
            product_id: pid,
            event_type: "scan_go_sale",
            qty_delta: -qty,
            stock_after: prod.stock_qty,
            reason: "scan_and_go_paid",
            created_at: now
          }, ...(db.stock_events || [])];
        }
      }

      const receipt = {
        id: `SCAN-${Date.now()}`,
        user_id: auth.sub,
        store_id: String(body.store_id || normalizedItems[0]?.store_id || ""),
        token: `MM-${crypto.randomBytes(12).toString("hex").toUpperCase()}`,
        payment_session_id: String(body.session_id || `scan_${Date.now()}`),
        payment_status: "paid",
        status: "paid",
        total_paise: subtotalPaise,
        total_inr: Math.round(subtotalPaise / 100),
        items: normalizedItems,
        created_at: now,
        verified_at: null,
        verified_by: ""
      };
      db.scan_receipts = [receipt, ...(db.scan_receipts || [])];
      await writeDb(db);
      send(res, 200, { ok: true, receipt: publicScanReceipt(receipt) });
    });
  },
  "GET /api/scan/receipts": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const token = String(parsed.searchParams.get("token") || "");
    const sessionId = String(parsed.searchParams.get("session_id") || "");
    if (!token && !sessionId) return send(res, 400, { error: "token or session_id is required" });
    const receipt = (db.scan_receipts || []).find((row) => (
      (token && row.token === token) || (sessionId && row.payment_session_id === sessionId)
    ) && (row.user_id === auth.sub || auth.role === "admin"));
    if (!receipt) return send(res, 404, { error: "Receipt not found" });
    send(res, 200, { receipt: publicScanReceipt(receipt) });
  },
  "POST /api/scan/receipts/verify": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    if (!isShopRole(auth.role)) {
      return send(res, 403, { error: "Store staff or admin access required to verify exit receipts" });
    }
    const body = await readBody(req);
    const token = String(body.token || "").trim();
    if (!token) return send(res, 400, { error: "Receipt token is required" });
    const receipt = (db.scan_receipts || []).find((row) => row.token === token);
    if (!receipt) return send(res, 404, { error: "Receipt not found" });
    if (receipt.store_id && String(auth.role).toLowerCase() !== "admin" && !storeOwnedBy(db, receipt.store_id, auth.sub)) {
      return send(res, 403, { error: "You are not authorized to verify receipts for this store" });
    }
    if (!receipt.verified_at) {
      receipt.verified_at = new Date().toISOString();
      receipt.verified_by = auth.sub;
      receipt.status = "verified";
      await writeDb(db);
    }
    send(res, 200, { ok: true, receipt: publicScanReceipt(receipt) });
  },
  "GET /api/support/tickets": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const tickets = (db.support_tickets || [])
      .filter((ticket) => ticket.user_id === auth.sub || auth.role === "admin")
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    send(res, 200, { tickets });
  },
  "POST /api/support/tickets": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const ticket = {
      id: `TKT-${Date.now()}`,
      user_id: auth.sub,
      order_id: String(body.order_id || ""),
      type: String(body.type || "other"),
      refund_percent: body.refund_percent == null ? null : Math.max(0, Math.min(100, Number(body.refund_percent || 0))),
      message: String(body.message || "").trim(),
      status: "open",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    if (!ticket.message) return send(res, 400, { error: "Message is required" });
    db.support_tickets = [ticket, ...(db.support_tickets || [])];
    await writeDb(db);
    send(res, 200, { ok: true, ticket });
  },
  "GET /api/product-reviews": async (req, res, parsed) => {
    const productId = String(parsed.searchParams.get("product_id") || "").trim();
    if (!productId) return send(res, 400, { error: "product_id is required" });
    const db = await readDb();
    const allReviews = (db.product_reviews || [])
      .filter((review) => String(review.product_id) === productId && String(review.status || "published") === "published");
    const summary = productReviewSummary(allReviews);
    const sort = String(parsed.searchParams.get("sort") || "recent").toLowerCase();
    const sorted = [...allReviews].sort((a, b) => {
      if (sort === "highest" && Number(a.rating) !== Number(b.rating)) return Number(b.rating) - Number(a.rating);
      if (sort === "lowest" && Number(a.rating) !== Number(b.rating)) return Number(a.rating) - Number(b.rating);
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });
    const requestedLimit = Number(parsed.searchParams.get("limit") || 8);
    const requestedOffset = Number(parsed.searchParams.get("offset") || 0);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(20, Math.floor(requestedLimit))) : 8;
    const offset = Number.isFinite(requestedOffset) ? Math.max(0, Math.floor(requestedOffset)) : 0;
    const auth = authUser(req, db);
    const shopper = auth && !isShopRole(auth.role) ? auth : null;
    const myReview = shopper
      ? allReviews.find((review) => String(review.user_id) === String(shopper.id)) || null
      : null;
    const purchase = shopper ? verifiedPurchaseForProduct(db, shopper.id, productId) : null;
    send(res, 200, {
      ok: true,
      product_id: productId,
      ...summary,
      can_review: Boolean(purchase),
      signed_in: Boolean(auth),
      shopper_account: Boolean(shopper),
      my_review: myReview ? publicProductReview(myReview, db) : null,
      reviews: sorted.slice(offset, offset + limit).map((review) => publicProductReview(review, db)),
      pagination: { offset, limit, total: sorted.length, has_more: offset + limit < sorted.length }
    });
  },
  "POST /api/product-reviews": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const user = gate.user;
      if (isShopRole(user.role)) return send(res, 403, { error: "Product reviews are available to shopper accounts." });

      const productId = String(body.product_id || "").trim();
      const rating = Number(body.rating);
      // eslint-disable-next-line no-control-regex
      const cleanText = (value) => String(value || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\r\n?/g, "\n").trim();
      const title = cleanText(body.title).slice(0, 100);
      const reviewBody = cleanText(body.body || body.review).slice(0, 1500);
      if (!productId || productId.length > 160) return send(res, 400, { error: "A valid product is required." });
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return send(res, 400, { error: "Choose a rating from 1 to 5 stars." });
      if (reviewBody.length < 10) return send(res, 400, { error: "Add at least 10 characters so other shoppers know what you think." });

      const purchase = verifiedPurchaseForProduct(db, user.id, productId);
      if (!purchase) return send(res, 403, { error: "A review can be posted after a completed purchase of this product." });
      const now = new Date().toISOString();
      const reviews = Array.isArray(db.product_reviews) ? db.product_reviews : [];
      const existing = reviews.find((review) => String(review.product_id) === productId && String(review.user_id) === String(user.id));
      const saved = {
        id: existing?.id || `REV-${crypto.randomUUID()}`,
        product_id: productId,
        user_id: String(user.id),
        order_id: purchase.id,
        rating,
        title,
        body: reviewBody,
        status: "published",
        created_at: existing?.created_at || now,
        updated_at: now
      };
      db.product_reviews = [saved, ...reviews.filter((review) => review !== existing)];
      await writeDb(db);
      await invalidateCatalogCache();
      send(res, 200, {
        ok: true,
        updated: Boolean(existing),
        review: publicProductReview(saved, db),
        ...productReviewSummary(db.product_reviews.filter((review) => String(review.product_id) === productId))
      });
    });
  },
  "POST /api/feedback": async (req, res) => {
    const auth = verifyToken(requestAuthHeader(req));
    const body = await readBody(req);
    const message = String(body.message || "").trim();
    if (!message) return send(res, 400, { error: "Message is required" });
    const feedback = {
      id: `FDB-${Date.now()}`,
      user_id: auth?.sub || "",
      email: String(body.email || auth?.email || "").trim().toLowerCase(),
      topic: String(body.topic || "general").trim(),
      message,
      status: "new",
      created_at: new Date().toISOString()
    };
    const db = await readDb();
    db.feedback = [feedback, ...(db.feedback || [])];
    await writeDb(db);
    send(res, 200, { ok: true, feedback });
  },
  "GET /api/search/smart": async (_req, res, parsed) => {
    const q = String(parsed.searchParams.get("q") || parsed.searchParams.get("search") || "").trim();
    if (!q) return send(res, 400, { error: "Search query is required" });
    const catalog = await catalogResponse();
    const result = smartSearchClassify(catalog, q, {
      city: parsed.searchParams.get("city") || "",
      limit: parsed.searchParams.get("limit") || 6
    });
    send(res, 200, result);
  },
  "POST /api/reservations": async (req, res) => {
    const body = await readBody(req);
    const idemHeader = String(req.headers["idempotency-key"] || "").trim();
    const idemKey = idemHeader ? `reserve:${idemHeader}` : "";
    const { result: out } = await runIdempotent(idemKey, () =>
      withDbLock(async () => {
        const db = await readDb();
        const gate = requireAuth(req, db);
        if (gate.error) return { status: gate.status, body: { ok: false, error: gate.error } };
        const customerId = gate.user.sub || gate.user.id;
        let customerName = gate.user.name || "MallMaze Customer";
        let customerPhone = gate.user.phone || "";

        customerName = String(body.customer_name || customerName).trim();
        customerPhone = String(body.customer_phone || customerPhone).trim();

        const productId = String(body.product_id || body.productId || "");
        const storeId = String(body.store_id || body.storeId || "");
        const product = (db.products || []).find((p) => String(p.id) === productId);
        const store = (db.stores || []).find((s) => String(s.id) === storeId);
        if (!productId || !storeId) return { status: 400, body: { ok: false, error: "product_id and store_id are required" } };
        const qty = Math.max(1, Math.floor(Number(body.qty || 1)));
        if (product) {
          const avail = Math.max(0, Math.floor(Number(product.stock_qty ?? product.stock ?? 0)));
          if (avail <= 0 || qty > avail) {
            return {
              status: 409,
              body: { ok: false, error: avail <= 0 ? "Product is out of stock" : `Only ${avail} unit(s) available to reserve` }
            };
          }
        }
    const unitPrice = Number(body.price || product?.price || 600);
    const totalInr = Math.round(unitPrice * qty);
    const commissionRate = 0.07; // 7%
    // Token is 7% of total price (minimum 10 INR)
    const tokenAmountInr = Math.max(10, Math.round(totalInr * commissionRate));
    const balanceDueInr = Math.max(0, totalInr - tokenAmountInr);
    // 2% Payment Gateway fee on the online token
    const pgFeeEstInr = Math.round(tokenAmountInr * 0.02 * 100) / 100;
    // Net profit after payment gateway
    const netProfitMarginInr = Math.round((tokenAmountInr - pgFeeEstInr) * 100) / 100;
    const otpCode = String(crypto.randomInt(1000, 9999));
    const resvId = `RSV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    const reservation = {
      id: resvId,
      customer_id: customerId,
      customer_name: customerName,
      customer_phone: customerPhone,
      product_id: productId,
      store_id: storeId,
      product_name: String(body.product_name || product?.name || "Product"),
      product_image: String(body.product_image || product?.image_url || product?.image || "assets/media/hero-mall.jpg"),
      store_name: String(body.store_name || store?.name || "Local Shop"),
      store_address: String(store?.address || store?.location || "Main Road Commercial Complex").trim(),
      store_city: String(store?.city || "Hyderabad").trim(),
      store_phone: String(store?.phone || "9876543210").trim(),
      size: String(body.size || product?.size || "").toUpperCase(),
      color: String(body.color || product?.color || "").toLowerCase(),
      qty,
      pricing: {
        unit_price_inr: unitPrice,
        total_order_inr: totalInr,
        commission_rate: 0.07,
        token_amount_inr: tokenAmountInr,
        balance_due_at_store_inr: balanceDueInr,
        payment_gateway_fee_inr: pgFeeEstInr,
        net_profit_margin_inr: netProfitMarginInr,
        shiprocket_delivery_fee_inr: 0,
        currency: "INR"
      },
      token_payment: {
        status: "paid",
        paid_at: new Date().toISOString(),
        payment_id: body.payment_id || `tok_pay_${Date.now()}`,
        method: body.payment_method || "Online UPI (7% Reserve Token)",
        token_amount_inr: tokenAmountInr
      },
      pickup_date: String(body.pickup_date || body.pickupDate || new Date(Date.now() + 86400000).toISOString().slice(0, 10)).trim(),
      pickup_slot: String(body.pickup_slot || body.pickupSlot || "11:00 AM - 1:00 PM").trim(),
      status: "ready_for_pickup",
      otp_code: otpCode,
      qr_token: `MM-PICKUP-${resvId}-${otpCode}`,
      notes: String(body.notes || "").trim(),
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString()
    };

    if (product) {
      product.stock_qty = Math.max(0, Number(product.stock_qty || 0) - reservation.qty);
      product.updated_at = new Date().toISOString();
      db.stock_events = [{
        id: `stock-rsv-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        store_id: storeId,
        product_id: productId,
        event_type: "reservation_hold",
        qty_delta: -reservation.qty,
        stock_after: product.stock_qty,
        reason: `Reservation ${resvId}`,
        created_at: new Date().toISOString()
      }, ...(db.stock_events || [])];
    }
    db.reservations = [reservation, ...(db.reservations || [])];
    await writeDb(db);
    await invalidateCatalogCache([storeId]);
    return { status: 200, body: { ok: true, reservation } };
      })
    );
    send(res, out.status, out.body);
  },

  "POST /api/visit-requests": async (req, res) => {
    const body = await readBody(req, 600 * 1024);
    const idemHeader = String(req.headers["idempotency-key"] || "").trim();
    const idemKey = idemHeader ? `visit-request:${idemHeader}` : "";
    const { result: out } = await runIdempotent(idemKey, () =>
      withDbLock(async () => {
        const db = await readDb();
        const gate = requireAuth(req, db);
        if (gate.error) return { status: gate.status, body: { ok: false, error: gate.error } };

        const customerId = String(gate.user.sub || gate.user.id || "");
        const storeId = String(body.store_id || body.storeId || "").trim();
        const store = (db.stores || []).find((item) => String(item.id) === storeId);
        const itemText = String(body.item_text || body.itemText || "").trim().slice(0, 500);
        if (!storeId || !store) return { status: 404, body: { ok: false, error: "Choose an available MallMaze store." } };
        if (!storeIsVerified(store) || store.is_published === false || String(store.verification_status || store.status || "").toLowerCase() === "suspended") {
          return { status: 409, body: { ok: false, error: "This store is not accepting visit requests right now." } };
        }
        if (itemText.length < 3) return { status: 400, body: { ok: false, error: "Describe the item or shopping need in a little more detail." } };

        const productId = String(body.product_id || body.productId || "").trim();
        let product = productId ? (db.products || []).find((item) => String(item.id) === productId) : null;
        if (productId && !product) {
          const catalog = await catalogResponse();
          product = (catalog.products || []).find((item) => String(item.id) === productId) || null;
        }
        if (productId && (!product || String(product.store_id || product.storeId || "") !== storeId)) {
          return { status: 400, body: { ok: false, error: "That product is not listed at the selected store." } };
        }

        const photoDataUrl = String(body.photo_data_url || "");
        if (photoDataUrl && (photoDataUrl.length > 380 * 1024 || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(photoDataUrl))) {
          return { status: 400, body: { ok: false, error: "The reference photo must be a small JPEG, PNG, or WebP image." } };
        }

        const visitAt = String(body.visit_at || "").trim();
        if (visitAt && !Number.isFinite(Date.parse(visitAt))) {
          return { status: 400, body: { ok: false, error: "Choose a valid visit time or leave it blank." } };
        }
        const activeCount = (db.visit_requests || []).filter((item) => String(item.customer_id) === customerId && ["pending_store", "needs_details"].includes(String(item.status))).length;
        if (activeCount >= 20) return { status: 429, body: { ok: false, error: "You have too many open visit requests. Refresh your requests and try again later." } };

        const now = new Date().toISOString();
        const request = {
          id: `VR-${crypto.randomUUID()}`,
          customer_id: customerId,
          customer_name: String(gate.user.name || "MallMaze shopper").trim().slice(0, 100),
          store_id: storeId,
          store_name: String(store.name || "Local store").trim().slice(0, 120),
          product_id: productId || "",
          product_name: String(product?.name || body.product_name || "").trim().slice(0, 160),
          item_text: itemText,
          category: String(body.category || product?.category || "").trim().slice(0, 80),
          variant: String(body.variant || "").trim().slice(0, 120),
          photo_data_url: photoDataUrl,
          visit_at: visitAt || "",
          support_request: String(body.support_request || "").trim().slice(0, 500),
          status: "pending_store",
          store_response: null,
          created_at: now,
          updated_at: now
        };
        db.visit_requests = [request, ...(db.visit_requests || [])];
        await writeDb(db);
        return { status: 201, body: { ok: true, visit_request: { ...request, photo_data_url: "" } } };
      })
    );
    send(res, out.status, out.body);
  },

  "GET /api/visit-requests": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "").trim();
    const uid = String(gate.user.sub || gate.user.id || "");
    let rows = db.visit_requests || [];
    if (storeId) {
      if (String(gate.user.role || "").toLowerCase() !== "admin" && !storeOwnedBy(db, storeId, uid)) {
        return send(res, 403, { ok: false, error: "Store owner access required" });
      }
      rows = rows.filter((item) => String(item.store_id) === storeId);
    } else {
      rows = rows.filter((item) => String(item.customer_id) === uid);
    }
    send(res, 200, { ok: true, visit_requests: rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) });
  },

  "POST /api/visit-requests/respond": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
      const requestId = String(body.id || body.request_id || "").trim();
      const visitRequest = (db.visit_requests || []).find((item) => String(item.id) === requestId);
      if (!visitRequest) return send(res, 404, { ok: false, error: "Visit request not found." });
      const uid = String(gate.user.sub || gate.user.id || "");
      if (String(gate.user.role || "").toLowerCase() !== "admin" && !storeOwnedBy(db, visitRequest.store_id, uid)) {
        return send(res, 403, { ok: false, error: "Only this store's owner can reply to the request." });
      }
      if (!["pending_store", "needs_details"].includes(String(visitRequest.status))) {
        return send(res, 409, { ok: false, error: "This request has already been answered or closed." });
      }
      const status = String(body.status || "").trim().toLowerCase();
      if (!["confirmed", "not_available", "needs_details"].includes(status)) {
        return send(res, 400, { ok: false, error: "Choose a valid response." });
      }
      const responseNote = String(body.response_note || "").trim().slice(0, 500);
      if (status === "needs_details" && responseNote.length < 3) {
        return send(res, 400, { ok: false, error: "Write the question or details you need from the shopper." });
      }
      const supportStatus = String(body.support_status || "not_requested").trim().toLowerCase();
      if (!["not_requested", "confirmed", "partial", "unable"].includes(supportStatus)) {
        return send(res, 400, { ok: false, error: "Choose a valid support response." });
      }
      const priceRaw = body.confirmed_price;
      const price = priceRaw === "" || priceRaw == null ? null : Number(priceRaw);
      if (price !== null && (!Number.isFinite(price) || price < 0 || price > 100000000)) {
        return send(res, 400, { ok: false, error: "Enter a valid item price." });
      }
      const holdUntil = String(body.hold_until || "").trim();
      if (holdUntil && (status !== "confirmed" || !Number.isFinite(Date.parse(holdUntil)) || Date.parse(holdUntil) <= Date.now())) {
        return send(res, 400, { ok: false, error: "A set-aside time must be a future time on a confirmed visit." });
      }
      visitRequest.status = status;
      visitRequest.store_response = {
        item: String(body.confirmed_item || visitRequest.product_name || "").trim().slice(0, 160),
        variant: String(body.confirmed_variant || visitRequest.variant || "").trim().slice(0, 120),
        price_inr: price,
        hold_until: holdUntil.slice(0, 80),
        support_status: visitRequest.support_request ? supportStatus : "not_requested",
        note: responseNote,
        responded_by: uid,
        responded_at: new Date().toISOString()
      };
      visitRequest.photo_data_url = "";
      visitRequest.updated_at = visitRequest.store_response.responded_at;
      await writeDb(db);
      send(res, 200, { ok: true, visit_request: visitRequest });
    });
  },

  "POST /api/visit-requests/reply": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
      const requestId = String(body.id || body.request_id || "").trim();
      const visitRequest = (db.visit_requests || []).find((item) => String(item.id) === requestId);
      if (!visitRequest) return send(res, 404, { ok: false, error: "Visit request not found." });
      const uid = String(gate.user.sub || gate.user.id || "");
      if (String(visitRequest.customer_id) !== uid) return send(res, 403, { ok: false, error: "You can only reply to your own visit request." });
      if (String(visitRequest.status) !== "needs_details") {
        return send(res, 409, { ok: false, error: "The store is not waiting for more details on this request." });
      }
      const reply = String(body.reply || body.message || "").trim().slice(0, 500);
      if (reply.length < 3) return send(res, 400, { ok: false, error: "Add a little more detail before sending your reply." });
      visitRequest.customer_reply = reply;
      visitRequest.customer_replied_at = new Date().toISOString();
      visitRequest.status = "pending_store";
      visitRequest.updated_at = visitRequest.customer_replied_at;
      await writeDb(db);
      send(res, 200, { ok: true, visit_request: visitRequest });
    });
  },

  "POST /api/visit-requests/cancel": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
      const requestId = String(body.id || body.request_id || "").trim();
      const visitRequest = (db.visit_requests || []).find((item) => String(item.id) === requestId);
      if (!visitRequest) return send(res, 404, { ok: false, error: "Visit request not found." });
      const uid = String(gate.user.sub || gate.user.id || "");
      if (String(visitRequest.customer_id) !== uid) return send(res, 403, { ok: false, error: "You can only cancel your own visit request." });
      if (!["pending_store", "needs_details"].includes(String(visitRequest.status))) {
        return send(res, 409, { ok: false, error: "This request has already been answered and cannot be cancelled." });
      }
      visitRequest.status = "cancelled";
      visitRequest.photo_data_url = "";
      visitRequest.updated_at = new Date().toISOString();
      await writeDb(db);
      send(res, 200, { ok: true, visit_request: visitRequest });
    });
  },

  "POST /api/reservations/verify-pickup": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
    const body = await readBody(req);
    const reservationId = String(body.reservation_id || body.id || "").trim();
    const otp = String(body.otp_code || body.otp || "").trim();

    const reservation = (db.reservations || []).find(r => String(r.id) === reservationId);
    if (!reservation) return send(res, 404, { ok: false, error: "Reservation not found" });

    const uid = gate.user.sub || gate.user.id;
    if (String(gate.user.role || "").toLowerCase() !== "admin" && !storeOwnedBy(db, reservation.store_id, uid)) {
      return send(res, 403, { ok: false, error: "Store owner or admin access required to verify pickup" });
    }

    // Verify OTP or QR token
    if (reservation.otp_code !== otp && !body.qr_verified) {
      return send(res, 400, { ok: false, error: "Invalid 4-digit Pickup OTP. Please confirm the code with the customer." });
    }

    if (reservation.status === "completed") {
      return send(res, 400, { ok: false, error: "Reservation has already been marked as picked up & completed." });
    }

    reservation.status = "completed";
    reservation.picked_up_at = new Date().toISOString();
    reservation.balance_payment = {
      status: "collected_in_store",
      amount_inr: reservation.pricing?.balance_due_at_store_inr || 0,
      collected_by: body.collected_by || "Store Counter Associate",
      method: body.balance_payment_method || "Cash / Store UPI"
    };

    await writeDb(db);
    send(res, 200, {
      ok: true,
      message: `Pickup verified! Customer has paid remaining balance of ₹${reservation.pricing?.balance_due_at_store_inr || 0} at counter.`,
      reservation
    });
  },

  "GET /api/reservations": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "").trim();
    let rows = db.reservations || [];

    const uid = gate.user.sub || gate.user.id;
    const role = String(gate.user.role || "").toLowerCase();
    if (role === "admin") {
      if (storeId) rows = rows.filter((r) => String(r.store_id) === storeId);
    } else if (storeId) {
      if (!storeOwnedBy(db, storeId, uid)) {
        return send(res, 403, { ok: false, error: "Store owner access required" });
      }
      rows = rows.filter((r) => String(r.store_id) === storeId);
    } else {
      rows = rows.filter((r) => String(r.customer_id) === String(uid));
    }
    send(res, 200, { ok: true, reservations: rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) });
  },
  "POST /api/reservations/cancel": async (req, res) => {
    const body = await readBody(req);
    return withDbLock(async () => {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const id = String(body.id || "");
      const row = (db.reservations || []).find((r) => String(r.id) === id);
      if (!row) return send(res, 404, { error: "Reservation not found" });
      const uid = gate.user.sub || gate.user.id;
      if (String(row.customer_id) !== String(uid) && String(gate.user.role) !== "admin") {
        return send(res, 403, { error: "Not allowed" });
      }
      if (row.status === "cancelled") {
        return send(res, 200, { ok: true, reservation: row, already_cancelled: true });
      }
      if (row.status === "completed") {
        return send(res, 400, { error: "Completed pickup cannot be cancelled." });
      }
      row.status = "cancelled";
      row.cancelled_at = new Date().toISOString();
      const product = (db.products || []).find((p) => String(p.id) === String(row.product_id));
      if (product) {
        product.stock_qty = Number(product.stock_qty || 0) + Number(row.qty || 1);
        product.updated_at = new Date().toISOString();
        db.stock_events = [{
          id: `stock-rsv-cancel-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
          store_id: String(row.store_id || product.store_id || ""),
          product_id: String(row.product_id),
          event_type: "reservation_cancel",
          qty_delta: Number(row.qty || 1),
          stock_after: product.stock_qty,
          reason: `Reservation cancelled ${id}`,
          created_at: new Date().toISOString()
        }, ...(db.stock_events || [])];
      }
      await writeDb(db);
      send(res, 200, { ok: true, reservation: row });
    });
  },
  "GET /api/store/analytics": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "");
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const uid = gate.user.sub || gate.user.id;
    if (String(gate.user.role) !== "admin" && !storeOwnedBy(db, storeId, uid)) {
      return send(res, 403, { error: "Store access required" });
    }
    send(res, 200, storeAnalytics(db, storeId));
  },
  "GET /api/admin/stores": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const status = String(parsed.searchParams.get("status") || "all");
    let stores = db.stores || [];
    if (status === "unverified") {
      stores = stores.filter((store) => !storeIsVerified(store));
    } else if (status === "verified") {
      stores = stores.filter(storeIsVerified);
    } else if (status !== "all") {
      stores = stores.filter((store) => String(store.verification_status || store.status || "pending").toLowerCase() === status);
    }
    const storeRows = storesWithProducts({ ...db, stores }, { includeBank: true }).map((store) => {
      const record = stores.find((item) => String(item.id) === String(store.id)) || {};
      return {
        ...store,
        owner_email: String(record.owner_email || ""),
        owner_phone: String(record.owner_phone || ""),
        business_documents_metadata: Array.isArray(record.business_documents_metadata) ? record.business_documents_metadata : [],
        business_documents_enabled: Boolean(env.businessDocEncryptionKey),
        verification_evidence_type: String(record.verification_evidence_type || ""),
        verification_evidence_note: String(record.verification_evidence_note || ""),
        verification_evidence_reviewed_by: String(record.verification_evidence_reviewed_by || ""),
        verification_evidence_reviewed_at: record.verification_evidence_reviewed_at || null,
        verification_evidence_document_ids: Array.isArray(record.verification_evidence_document_ids) ? record.verification_evidence_document_ids : []
      };
    });
    send(res, 200, { stores: storeRows });
  },
  "GET /api/admin/stores/document": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "");
    const documentId = String(parsed.searchParams.get("document_id") || "");
    const store = (db.stores || []).find((item) => String(item.id) === storeId);
    const document = (store?.business_documents || []).find((item) => item.id === documentId);
    if (!document) return send(res, 404, { error: "Document not found." });
    if (!env.businessDocEncryptionKey) return send(res, 503, { error: "Private document decryption is not configured." });
    try {
      const bytes = decryptDocument(document, env.businessDocEncryptionKey);
      const safeName = String(document.name || "business-document").replace(/[\r\n"\\]/g, "_");
      res.writeHead(200, {
        "content-type": document.mime,
        "content-length": bytes.length,
        "content-disposition": `attachment; filename="${safeName}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff"
      });
      res.end(bytes);
    } catch {
      send(res, 500, { error: "Document could not be decrypted." });
    }
  },
  "POST /api/admin/stores/verify": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const id = String(body.store_id || body.id || "");
    const store = (db.stores || []).find((s) => String(s.id) === id);
    if (!store) return send(res, 404, { error: "Store not found" });
    const businessApplication = isBusinessRegistrationApplication(store);
    const representative = businessApplication
      ? (db.users || []).find((user) => String(user.id) === String(store.owner_user_id || ""))
      : null;
    const representativeEmailVerified = Boolean(
      representative?.email_verified_at
      && String(representative.email || "").toLowerCase() === String(store.representative_email || "").toLowerCase()
    );
    const representativePhoneVerified = Boolean(
      representative?.phone_verified_at
      && normalizePhoneValue(store.representative_phone)
      && normalizePhoneValue(store.representative_phone) === normalizePhoneValue(representative.phone)
    );
    let evidenceType = "";
    let evidenceNote = "";
    let evidenceDocumentIds = [];
    if (businessApplication) {
      evidenceType = String(body.verification_evidence_type || "").trim().toLowerCase();
      if (evidenceType === "business_document") {
        const availableDocumentIds = new Set((store.business_documents_metadata || []).map((document) => String(document.id || "")));
        evidenceDocumentIds = Array.isArray(body.verification_evidence_document_ids)
          ? [...new Set(body.verification_evidence_document_ids.map((documentId) => String(documentId || "").trim()).filter(Boolean))]
          : [];
        if (!env.businessDocEncryptionKey) {
          return send(res, 409, { error: "Private business-document verification is not configured. Use a matching active GST record or record an in-person shop check." });
        }
        const encryptedDocuments = new Map((store.business_documents || []).map((document) => [String(document.id || ""), document]));
        if (body.business_documents_reviewed !== true || !evidenceDocumentIds.length || evidenceDocumentIds.some((documentId) => !availableDocumentIds.has(documentId) || !encryptedDocuments.has(documentId))) {
          return send(res, 409, { error: "Download and review at least one supporting business document before choosing document-based approval." });
        }
        try {
          for (const documentId of evidenceDocumentIds) decryptDocument(encryptedDocuments.get(documentId), env.businessDocEncryptionKey);
        } catch {
          return send(res, 409, { error: "A selected business document cannot be opened for review. Ask the applicant to upload it again." });
        }
      } else if (evidenceType === "gst_match") {
        if (!store.gstin || String(store.gst_verification_status || "").toLowerCase() !== "active" || store.gst_name_match !== true) {
          return send(res, 409, { error: "GST-based approval needs an active provider result with a matching business name." });
        }
      } else if (evidenceType === "in_person_check") {
        evidenceNote = String(body.verification_evidence_note || "").trim().slice(0, 500);
        if (evidenceNote.length < 20) {
          return send(res, 409, { error: "Record at least 20 characters describing the storefront and the person or business evidence checked during the visit." });
        }
      } else {
        return send(res, 409, { error: "Choose a verification basis: reviewed business document, matching active GST, or recorded in-person shop check." });
      }
    }
    if (businessApplication && store.duplicate_review && body.duplicate_review_confirmed !== true) {
      return send(res, 409, { error: "Review the potential duplicate records and explicitly confirm before approval." });
    }
    if (businessApplication && (!representativeEmailVerified || !representativePhoneVerified)) {
      return send(res, 409, { error: "The representative must verify both email and mobile before approval." });
    }
    if (businessApplication && store.gstin && ["cancelled", "suspended"].includes(String(store.gst_verification_status || "").toLowerCase())) {
      return send(res, 409, { error: `GST registration is ${store.gst_verification_status}. Resolve this with the applicant or reject the application before approval.` });
    }
    if (businessApplication && store.gstin && String(store.gst_verification_status || "") !== "active" && body.gst_review_confirmed !== true) {
      return send(res, 409, { error: "GST verification is manual or unavailable. Review it and explicitly confirm before approval." });
    }
    if (businessApplication && store.gstin && store.gst_verification_result?.legal_name && !store.gst_name_match && body.gst_review_confirmed !== true) {
      return send(res, 409, { error: "The GST provider name differs from the submitted business details. Review and explicitly confirm before approval." });
    }
    store.verification_status = "verified";
    store.status = "active";
    store.application_status = "approved";
    if (businessApplication) {
      store.representative_email_verified = true;
      store.representative_phone_verified = true;
    }
    store.is_published = true;
    store.verified_at = new Date().toISOString();
    store.published_at = store.verified_at;
    store.updated_at = new Date().toISOString();
    if (businessApplication) {
      store.verification_evidence_type = evidenceType;
      store.verification_evidence_note = evidenceNote;
      store.verification_evidence_reviewed_by = String(gate.user.email || gate.user.id || "admin").slice(0, 120);
      store.verification_evidence_reviewed_at = store.verified_at;
      store.verification_evidence_document_ids = evidenceDocumentIds;
    }
    store.application_audit = [...(Array.isArray(store.application_audit) ? store.application_audit : []), {
      action: "approved", actor_user_id: gate.user.id, at: store.verified_at,
      ...(businessApplication ? { verification_evidence_type: evidenceType, verification_evidence_note: evidenceNote, verification_evidence_document_ids: evidenceDocumentIds } : {})
    }];
    if (body.owner_user_id) store.owner_user_id = String(body.owner_user_id);
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    await invalidateCatalogCache([store.id]);
    send(res, 200, { ok: true, store: publicStore(store, { includeBank: true }) });
  },
  "POST /api/admin/stores/reject": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const id = String(body.store_id || body.id || "");
    const store = (db.stores || []).find((s) => String(s.id) === id);
    if (!store) return send(res, 404, { error: "Store not found" });
    store.verification_status = "rejected";
    store.status = "rejected";
    store.application_status = "rejected";
    store.rejected_at = new Date().toISOString();
    store.rejection_reason = String(body.reason || "Did not pass verification").trim();
    store.updated_at = new Date().toISOString();
    store.application_audit = [...(Array.isArray(store.application_audit) ? store.application_audit : []), { action: "rejected", actor_user_id: gate.user.id, reason: store.rejection_reason, at: store.rejected_at }];
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store });
  },
  "POST /api/admin/stores/request-info": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const store = (db.stores || []).find((item) => String(item.id) === String(body.store_id || body.id || ""));
    if (!store) return send(res, 404, { error: "Store application not found." });
    const reason = String(body.reason || "").trim().slice(0, 500);
    if (reason.length < 4) return send(res, 400, { error: "Explain what additional information is required." });
    const now = new Date().toISOString();
    store.application_status = "needs_information";
    store.additional_information_request = reason;
    store.updated_at = now;
    store.application_audit = [...(Array.isArray(store.application_audit) ? store.application_audit : []), { action: "requested_information", actor_user_id: gate.user.id, reason, at: now }];
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore(store, { includeBank: true }) });
  },
  "POST /api/admin/stores/suspend": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const store = (db.stores || []).find((item) => String(item.id) === String(body.store_id || body.id || ""));
    if (!store) return send(res, 404, { error: "Store not found." });
    const reason = String(body.reason || "").trim().slice(0, 500);
    if (reason.length < 4) return send(res, 400, { error: "A suspension reason is required." });
    const now = new Date().toISOString();
    store.verification_status = "suspended";
    store.status = "suspended";
    store.application_status = "suspended";
    store.is_published = false;
    store.suspension_reason = reason;
    store.suspended_at = now;
    store.updated_at = now;
    store.application_audit = [...(Array.isArray(store.application_audit) ? store.application_audit : []), { action: "suspended", actor_user_id: gate.user.id, reason, at: now }];
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore(store, { includeBank: true }) });
  },
  "GET /api/stores/mine": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const uid = gate.user.sub || gate.user.id;
    const stores = (db.stores || []).filter((store) => storeOwnedBy(db, store.id, uid) || String(gate.user.role) === "admin");
    send(res, 200, {
      stores: stores.map((s) => publicStore({
        ...s,
        products: (db.products || []).filter((p) => p.store_id === s.id)
      }, { includeBank: true }))
    });
  },
  "GET /api/store/payouts": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "");
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const access = requireShopAccess(req, db, storeId);
    if (access.error) return send(res, access.status, { error: access.error });
    const payouts = (db.store_payouts || [])
      .filter((p) => String(p.store_id) === storeId && p.is_simulated !== true)
      .map((p) => payoutLedgerRecord(p, (db.stores || []).find((store) => String(store.id) === storeId)?.name || ""));
    const summary = payouts.reduce((acc, p) => {
      acc.total_net_paise += Number(p.net_payable_paise || 0);
      if (p.status === "settled") acc.settled_paise += Number(p.net_payable_paise || 0);
      if (p.status === "on_hold" || p.status === "processing") acc.pending_paise += Number(p.net_payable_paise || 0);
      return acc;
    }, { total_net_paise: 0, settled_paise: 0, pending_paise: 0 });
    send(res, 200, {
      payouts,
      summary: {
        total_net_inr: Number((summary.total_net_paise / 100).toFixed(2)),
        settled_inr: Number((summary.settled_paise / 100).toFixed(2)),
        pending_inr: Number((summary.pending_paise / 100).toFixed(2))
      }
    });
  },
  "GET /api/admin/delivery-partners": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    send(res, 200, {
      delivery_partners: (db.delivery_partners || []).map((partner) => ({
        ...publicStore(partner, { includeBank: true }),
        email: partner.email || partner.owner_email || "",
        phone: partner.phone || "",
        is_default: partner.is_default === true
      }))
    });
  },
  "POST /api/admin/delivery-partners/bank-otp": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const partnerId = String(body.delivery_partner_id || body.id || `delivery-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`);
    if (!/^delivery-[a-zA-Z0-9-]{8,80}$/.test(partnerId)) return send(res, 400, { error: "Invalid delivery partner reference." });
    const bankErrors = validateBankDetails(extractBankFromBody(body));
    if (bankErrors.length) return send(res, 400, { error: bankErrors.join(". ") });
    if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
      return send(res, 400, { error: "Confirm partner authorization and acceptance of Razorpay Route terms before requesting a code." });
    }
    const partnerIdentity = payoutContactIdentity(body);
    if (!partnerIdentity) return send(res, 400, { error: "Enter the delivery partner's working email or mobile number so they can confirm this payout account." });
    try {
      const issued = await issuePayoutOtp(db, req, gate.user, partnerId, "payout_bank_change", {
        identity: partnerIdentity,
        identityRequiredMessage: "The delivery partner must provide a valid email or mobile number to confirm their bank account.",
        bankFingerprint: payoutBankInputFingerprint(partnerId, body)
      });
      await writeDb(db);
      send(res, 200, {
        ok: true,
        delivery_partner_id: partnerId,
        challenge_id: issued.challenge_id,
        channel: issued.identity.channel,
        destination: issued.identity.value,
        expires_in_seconds: 300,
        dev_otp: issued.dev_otp,
        message: `Enter the security code sent to ${issued.identity.value} to save this delivery partner payout account.`
      });
    } catch (error) {
      send(res, error.status || 503, { error: error.message || "Could not send a security code." });
    }
  },
  "POST /api/admin/delivery-partners/refresh": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const partnerId = String(body.delivery_partner_id || body.id || "");
    const partner = (db.delivery_partners || []).find((item) => String(item.id) === partnerId);
    if (!partner) return send(res, 404, { error: "Delivery partner not found." });
    try {
      await refreshStorePayoutStatus(partner, razorpayCreds());
    } catch (error) {
      return send(res, error.code === "PAYOUT_PROVIDER_NOT_CONFIGURED" ? 503 : 502, { error: error.message || "Could not check bank verification status." });
    }
    db.delivery_partners = upsertById(db.delivery_partners, partner);
    await writeDb(db);
    send(res, 200, { ok: true, delivery_partner: { ...publicStore(partner, { includeBank: true }), is_default: partner.is_default === true } });
  },
  "POST /api/admin/delivery-partners/default": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const partnerId = String(body.delivery_partner_id || body.id || "");
    const selected = (db.delivery_partners || []).find((item) => String(item.id) === partnerId);
    if (!selected) return send(res, 404, { error: "Delivery partner not found." });
    if (selected.payout_status !== "active" || selected.bank_verification_status !== "verified" || !selected.payout_account_ref || selected.payout_mock) {
      return send(res, 400, { error: "Only a Razorpay-verified delivery partner can receive online delivery fees." });
    }
    for (const partner of db.delivery_partners) partner.is_default = String(partner.id) === partnerId;
    await writeDb(db);
    send(res, 200, { ok: true, delivery_partner_id: partnerId });
  },
  "POST /api/admin/delivery-partners": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const partnerId = String(body.delivery_partner_id || body.id || "");
    if (!/^delivery-[a-zA-Z0-9-]{8,80}$/.test(partnerId)) return send(res, 400, { error: "Request a security code before saving a delivery partner." });
    const existing = (db.delivery_partners || []).find((item) => String(item.id) === partnerId);
    const bankErrors = validateBankDetails(extractBankFromBody(body));
    if (bankErrors.length) return send(res, 400, { error: bankErrors.join(". ") });
    if (body.bank_terms_accepted !== true || body.razorpay_terms_accepted !== true) {
      return send(res, 400, { error: "Confirm partner authorization and acceptance of Razorpay Route terms before saving." });
    }
    const partnerIdentity = payoutContactIdentity(body);
    if (!partnerIdentity) return send(res, 400, { error: "Enter the delivery partner's valid email or mobile number." });
    const bankFingerprint = payoutBankInputFingerprint(partnerId, body);
    const verified = verifyPayoutOtp(db, body.challenge_id, body.security_code, gate.user, partnerId, "payout_bank_change", bankFingerprint);
    if (!verified.ok) {
      await writeDb(db);
      return send(res, 400, { error: verified.error });
    }
    await writeDb(db);
    const partner = {
      ...(existing || {}),
      id: partnerId,
      name: String(body.name || existing?.name || "Delivery partner").trim(),
      owner_name: String(body.owner_name || body.beneficiary_name || existing?.owner_name || "").trim(),
      owner_email: String(body.email || existing?.owner_email || "").trim().toLowerCase(),
      email: String(body.email || existing?.email || "").trim().toLowerCase(),
      phone: String(body.phone || existing?.phone || "").trim(),
      address: String(body.address || existing?.address || "").trim(),
      city: String(body.city || existing?.city || "").trim(),
      state: String(body.state || existing?.state || "").trim(),
      postal_code: String(body.postal_code || existing?.postal_code || "").trim(),
      is_default: existing?.is_default === true,
      verification_status: "verified",
      recipient_type: "delivery_partner"
    };
    try {
      await provisionStoreBankAccount(partner, body, gate.user);
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not provision the delivery partner bank account." });
    }
    const explicitlyDefault = body.is_default === true || String(body.is_default).toLowerCase() === "true";
    const explicitlyNotDefault = body.is_default === false || String(body.is_default).toLowerCase() === "false";
    if (explicitlyDefault) {
      for (const item of db.delivery_partners || []) item.is_default = false;
      partner.is_default = true;
    } else if (explicitlyNotDefault) {
      if (existing?.is_default) {
        for (const item of db.delivery_partners || []) item.is_default = false;
      }
      partner.is_default = false;
    } else if (existing) {
      partner.is_default = existing.is_default === true;
    } else if (!(db.delivery_partners || []).some((item) => item.is_default === true)) {
      partner.is_default = true;
    }
    db.delivery_partners = upsertById(db.delivery_partners, partner);
    await writeDb(db);
    send(res, 200, {
      ok: true,
      message: partner.payout_status === "active"
        ? "Razorpay verified the delivery partner bank account."
        : "Delivery partner saved. The account cannot receive delivery fees until Razorpay finishes bank verification.",
      delivery_partner: { ...publicStore(partner, { includeBank: true }), is_default: partner.is_default === true }
    });
  },
  "GET /api/admin/payouts": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const payouts = (db.store_payouts || []).filter((p) => p.is_simulated !== true).map((p) => {
      const store = (db.stores || []).find((s) => String(s.id) === String(p.store_id));
      const partner = (db.delivery_partners || []).find((item) => String(item.id) === String(p.delivery_partner_id || ""));
      return payoutLedgerRecord(p, store?.name || partner?.name || p.store_name || p.store_id);
    });
    const summary = payouts.reduce((acc, p) => {
      acc.total_gross_paise += Number(p.gross_paise || 0);
      acc.total_commission_paise += Number(p.commission_paise || 0);
      acc.total_net_paise += Number(p.net_payable_paise || 0);
      if (p.status === "settled") acc.settled_net_paise += Number(p.net_payable_paise || 0);
      return acc;
    }, { total_gross_paise: 0, total_commission_paise: 0, total_net_paise: 0, settled_net_paise: 0 });

    send(res, 200, {
      ok: true,
      payouts,
      summary: {
        total_gross_inr: Number((summary.total_gross_paise / 100).toFixed(2)),
        commission_inr: Number((summary.total_commission_paise / 100).toFixed(2)),
        store_payouts_inr: Number((summary.total_net_paise / 100).toFixed(2)),
        settled_inr: Number((summary.settled_net_paise / 100).toFixed(2)),
        verified_stores_count: (db.stores || []).filter((store) => store.payout_status === "active" && store.bank_verification_status === "verified").length,
        commission_rate_percent: Number(env.storeCommissionBps || 1000) / 100,
        settlement_mode: env.payoutHoldHours > 0 ? `Razorpay Route, held for ${env.payoutHoldHours} hours before provider settlement` : "Razorpay Route settlement schedule"
      }
    });
  },
  "POST /api/payments/simulate-instant-split": async (_req, res) => {
    send(res, 410, { error: "Payment simulation is retired. Test transfers through Razorpay test mode." });
  },  "POST /api/images/process": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = String(parsed.searchParams.get("store_id") || "").trim();
    if (!storeId) return send(res, 400, { error: "store_id is required" });
    const storeGate = requireShopAccess(req, db, storeId);
    if (storeGate.error) return send(res, storeGate.status, { error: storeGate.error });
    const userId = String(gate.user.sub || gate.user.id || "");
    const rate = await checkRateLimit(`product-image-ai:${userId}`, 12, 60 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader("retry-after", String(rate.retryAfter));
      return send(res, 429, { error: "Image processing limit reached. Try again later." });
    }

    let body;
    try {
      body = await readBody(req, 14 * 1024 * 1024);
    } catch (error) {
      return send(res, error.status || 400, { error: error.message || "Invalid request body" });
    }
    const bodyStoreId = String(body.store_id || body.storeId || storeId).trim();
    if (bodyStoreId !== storeId) return send(res, 400, { error: "store_id does not match the authorized store" });
    const action = String(body.action || ((body.remove_bg || body.removeBg) ? "remove_background" : "")).trim();
    if (!["remove_background", "ai_studio"].includes(action)) return send(res, 400, { error: "Select an image processing action" });
    const dataUrl = body.data_url || body.dataUrl;
    if (!dataUrl) return send(res, 400, { error: "data_url is required" });

    try {
      const parsed = parseDataUrl(dataUrl);
      if (!parsed) return send(res, 400, { error: "Invalid image data" });
      const processed = action === "ai_studio"
        ? await defaultImageService.processProductImage(parsed.buffer, {
            aiStudio: true,
            provider: String(body.provider || "photoroom"),
            style: String(body.style || "white"),
            scenePrompt: String(body.scene_prompt || ""),
            lighting: String(body.lighting || "natural"),
            shadow: String(body.shadow || "natural"),
            shadowSpread: String(body.shadow_spread || "short"),
            subjectPose: String(body.subject_pose || "upright"),
            shadowDirection: String(body.shadow_direction || "behind"),
            framing: String(body.framing || "square"),
            scale: String(body.scale || "balanced"),
            upscaleMode: body.upscale === "fast" ? "ai.fast" : body.upscale === "slow" ? "ai.slow" : ""
          })
        : await defaultImageService.processProductImage(parsed.buffer, {
            removeBg: true,
            provider: String(body.provider || "photoroom"),
            backdrop: "transparent"
          });
      const processedDataUrl = `data:${processed.mime};base64,${processed.buffer.toString("base64")}`;
      send(res, 200, {
        ok: true,
        data_url: processedDataUrl,
        mime: processed.mime,
        provider: processed.provider,
        sandbox: processed.sandbox,
        upscaled: processed.upscaled,
        status: processed.status
      });
    } catch (error) {
      if (error.code === "PHOTOROOM_NOT_CONFIGURED") {
        return send(res, error.status || 503, { error: "AI Product Studio is not connected. Add PHOTOROOM_API_KEY in the Render service environment." });
      }
      if (error.code === "CLAID_NOT_CONFIGURED") {
        return send(res, error.status || 503, { error: "Claid is not connected. Add CLAID_API_KEY in the Render service environment." });
      }
      if (error.code === "PIXELCUT_NOT_CONFIGURED") {
        return send(res, error.status || 503, { error: "Pixelcut is not connected. Add PIXELCUT_API_KEY in the Render service environment." });
      }
      if (error.code === "IMAGE_AI_NOT_CONFIGURED") {
        return send(res, error.status || 503, { error: "AI background removal is not configured. Add BACKGROUND_REMOVAL_API_KEY in the Render service environment." });
      }
      if (["IMAGE_PROCESSOR_BUSY", "IMAGE_PROCESSING_TIMEOUT", "IMAGE_MODEL_DOWNLOAD_FAILED", "IMAGE_MODEL_CHECK_FAILED", "IMAGE_WORKER_START_TIMEOUT"].includes(error.code)) {
        return send(res, error.status || 503, { error: error.message || "MallMaze photo cleanup is temporarily unavailable." });
      }
      const isImageValidationError = /^(IMAGE_|EMPTY_IMAGE_BUFFER|INVALID_IMAGE_TYPE|UNSUPPORTED_IMAGE_FORMAT)|^Image too large/.test(error.message || "");
      const status = error.status || (isImageValidationError ? 400 : 502);
      console.warn("[ImageService] Product image processing failed:", error.message);
      send(res, status, { error: status === 400 ? error.message : "The image provider could not process this photo. Please try again." });
    }
  },
  "POST /api/uploads": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req, 14 * 1024 * 1024);
    const storeId = String(body.store_id || body.storeId || "general");
    const role = String(gate.user.role || "");
    if (role !== "admin" && !storeOwnedBy(db, storeId, gate.user.sub || gate.user.id) && storeId !== "general") {
      return send(res, 403, { error: "Cannot upload for this store" });
    }
    try {
      const saved = await saveUpload(ROOT, {
        dataUrl: body.data_url || body.dataUrl,
        originalDataUrl: body.original_data_url || body.originalDataUrl || null,
        storeId,
        productId: body.product_id || body.productId || "",
        kind: body.kind || "products",
        filename: body.filename || ""
      });
      send(res, 200, { ok: true, ...saved });
    } catch (error) {
      send(res, 400, { error: error.message || "Upload failed" });
    }
  },
  "GET /api/admin/overview": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    send(res, 200, {
      users: (db.users || []).length,
      stores: (db.stores || []).length,
      products: (db.products || []).length,
      orders: (db.orders || []).length,
      reservations: (db.reservations || []).length,
      pending_stores: (db.stores || []).filter((s) => String(s.verification_status) === "pending").length,
      revenue_inr: Math.round((db.orders || []).filter((o) => o.payment_status === "paid" || o.payment_status === "mock_paid").reduce((s, o) => s + Number(o.totals?.totalPaise || 0), 0) / 100)
    });
  },
  "GET /api/admin/users": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    send(res, 200, {
      users: (db.users || []).map((u) => publicUser(u)).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    });
  },
  "GET /api/admin/products": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const storeId = parsed.searchParams.get("store_id") || "";
    let products = db.products || [];
    if (storeId) products = products.filter((p) => String(p.store_id) === storeId);
    send(res, 200, { products });
  },
  "GET /api/admin/orders": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const orders = (db.orders || []).map((order) => publicOrder(db, order, { includePayout: true }));
    send(res, 200, { orders });
  },

  // =========================================================================
  // SHIPROCKET LOGISTICS & DELIVERY INTEGRATION
  // =========================================================================
  "GET /api/shiprocket/status": async (req, res) => {
    const limit = await checkRateLimit(`shiprocket-status:${clientIp(req)}`, 12, 5 * 60 * 1000);
    if (!limit.allowed) {
      res.setHeader("retry-after", String(limit.retryAfter));
      return send(res, 429, { ok: false, error: "Shiprocket status was checked too often. Try again in a few minutes." });
    }
    const sandbox = shiprocket.isSandbox();
    const connection = await shiprocket.verifyConnection();
    send(res, 200, {
      ok: true,
      sandbox,
      provider: "Shiprocket",
      pickup_location: process.env.SHIPROCKET_PICKUP_LOCATION || "",
      production_credentials_configured: !sandbox,
      connection_verified: connection.verified,
      connection_checked_at: new Date(connection.checkedAt).toISOString(),
      connection_error: connection.error || "",
      webhook_auth_configured: Boolean(env.shiprocketWebhookSecret),
      mode: sandbox ? "Sandbox" : connection.verified ? "Shiprocket connection verified" : "Production credentials configured; provider connection failed verification"
    });
  },

  "POST /api/shiprocket/serviceability": async (req, res) => {
    const limit = await checkRateLimit(`shiprocket-serviceability:${clientIp(req)}`, 30, 60 * 1000);
    if (!limit.allowed) return send(res, 429, { ok: false, error: "Too many courier availability requests. Wait a minute and try again." });
    try {
      const body = await readBody(req);
      const result = await shiprocket.checkServiceability(body);
      send(res, 200, result);
    } catch (err) {
      const status = err.providerStatus ? 502 : (String(err.message || "").startsWith("Valid ") || String(err.message || "").startsWith("Parcel ") ? 400 : 502);
      send(res, status, { ok: false, error: err.message || "Could not check courier availability." });
    }
  },

  "POST /api/shiprocket/create-shipment": async (req, res) => {
    try {
      const body = await readBody(req);
      const orderId = String(body.order_id || "");
      if (!orderId) return send(res, 400, { error: "order_id is required" });
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const order = (db.orders || []).find((entry) => String(entry.id) === orderId || String(entry.order_id) === orderId);
      if (!order) return send(res, 404, { error: "Order not found. Delivery can only be booked for an existing MallMaze order." });
      if (String(order.order_type || "delivery").toLowerCase() !== "delivery") {
        return send(res, 409, { error: "Only delivery orders can be booked with a courier. Store reservations do not use shipping." });
      }
      const paymentStatus = String(order.payment_status || "").toLowerCase();
      const isPaid = paymentStatus === "paid" || (!env.isProduction && paymentStatus === "mock_paid");
      if (!isPaid) return send(res, 409, { error: "Delivery can be booked after the order payment is confirmed." });
      if (["cancelled", "canceled", "refunded", "delivered"].includes(String(order.status || "").toLowerCase())) {
        return send(res, 409, { error: "This order is no longer eligible for delivery booking." });
      }

      const storeIds = orderStoreIds(order);
      if (storeIds.length !== 1) {
        return send(res, 409, { error: "This delivery flow supports one store per shipment. Split multi-store orders before booking delivery." });
      }
      const storeId = storeIds[0];
      const shopRecord = (db.stores || []).find((store) => String(store.id) === storeId);
      if (!shopRecord) return send(res, 409, { error: "The order's store record is unavailable. Contact MallMaze support before booking delivery." });
      if (String(gate.user.role || "").toLowerCase() !== "admin" && !storeOwnedBy(db, storeId, gate.user.id)) {
        return send(res, 403, { error: "Only this store's partner or a MallMaze administrator can book its delivery." });
      }
      const requestLimit = await checkRateLimit(`shiprocket-booking:${orderId}`, 2, 60 * 1000);
      if (!requestLimit.allowed) return send(res, 429, { error: "A shipment request is already being processed. Wait a minute and refresh this order." });

      const speedTier = String(body.speed_tier || "standard_surface");
      if (!Object.prototype.hasOwnProperty.call(shiprocket.DELIVERY_TIERS, speedTier)) {
        return send(res, 400, { error: "Choose a supported delivery speed before booking." });
      }
      if (!shiprocket.isSandbox() && speedTier !== "standard_surface") {
        return send(res, 400, { error: "Live delivery currently supports Shiprocket's available standard couriers. Express promises are only simulated in sandbox." });
      }
      const storeInfo = {
        pickup_location: shopRecord?.shiprocket_pickup_name || process.env.SHIPROCKET_PICKUP_LOCATION || "Primary",
        store_name: shopRecord?.name || "MallMaze Store",
        store_address: shopRecord?.address || shopRecord?.location || "",
        store_city: shopRecord?.city || "",
        store_pincode: shopRecord?.pincode || "",
        store_phone: shopRecord?.phone || ""
      };
      if (!shiprocket.isSandbox() && !shopRecord.shiprocket_pickup_name) {
        return send(res, 409, { error: "Register this store's Shiprocket pickup location before booking a live courier." });
      }
      let shipment = order.shiprocket || null;
      if (shipment && Number(shipment.booking_version || 0) !== 2) {
        return send(res, 409, { error: "This order has legacy delivery data that needs an administrator review before it can be booked again." });
      }
      if (shipment && String(shipment.store_id || "") !== storeId) {
        return send(res, 409, { error: "The saved shipment does not match this order's store. Contact MallMaze support." });
      }

      let selectedCourier = null;
      if (!shiprocket.isSandbox() && !shipment?.awb_code) {
        const availability = await shiprocket.checkServiceability({
          pickup_postcode: shopRecord.postal_code || shopRecord.pincode,
          delivery_postcode: order.delivery?.pincode || order.delivery?.postal_code,
          weight: 0.5,
          cod: String(order.payment_method || "").toLowerCase() === "cod" ? 1 : 0,
          declared_value: Number(order.totals?.subtotalPaise || 0) / 100
        });
        const couriers = availability.couriers || [];
        if (!couriers.length) return send(res, 409, { error: "Shiprocket has no courier service for this store and delivery PIN code." });
        const requestedCourierId = Number(body.courier_id || availability.recommended_courier_company_id || 0);
        selectedCourier = couriers.find((courier) => courier.courier_company_id === requestedCourierId) || null;
        if (!selectedCourier) return send(res, 400, { error: "Choose a courier returned by the current Shiprocket availability check." });
      }

      if (!shipment) {
        const created = await shiprocket.createOrder({
          ...order,
          customer_name: order.delivery?.name,
          customer_phone: order.delivery?.phone,
          customer_email: order.delivery?.email || gate.user.email
        }, storeInfo, speedTier);
        shipment = {
          booking_version: 2,
          store_id: storeId,
          pickup_store: storeInfo,
          sandbox: created.sandbox,
          speed_tier: created.speed_tier || speedTier,
          speed_tier_name: created.speed_tier_name,
          eta: created.speed_tier_eta,
          eta_seconds: created.eta_seconds,
          shiprocket_order_id: created.shiprocket_order_id,
          shipment_id: created.shipment_id,
          status: created.status || "order_created",
          created_at: new Date().toISOString()
        };
        order.shiprocket = shipment;
        order.status = "preparing";
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }

      if (!shipment.awb_code) {
        const awbRes = await shiprocket.assignAwb({
          shipment_id: shipment.shipment_id,
          courier_id: selectedCourier?.courier_company_id,
          speed_tier: shipment.speed_tier
        });
        shipment.awb_code = awbRes.awb_code;
        shipment.courier_name = awbRes.courier_name || selectedCourier?.courier_name || "Courier";
        shipment.courier_company_id = awbRes.courier_company_id || 0;
        if (selectedCourier) shipment.estimated_delivery = selectedCourier.estimated_delivery;
        shipment.awb_assigned_at = new Date().toISOString();
        shipment.status = "awb_assigned";
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }

      if (!shipment.pickup_requested_at) {
        const pickup = await shiprocket.requestPickup({ shipment_id: shipment.shipment_id });
        shipment.pickup_requested_at = new Date().toISOString();
        shipment.pickup_status_code = pickup.pickup_status;
        shipment.status = "pickup_requested";
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }

      if (!shipment.sandbox && !shipment.manifest_url) {
        const manifest = await shiprocket.generateManifest({ shipment_id: shipment.shipment_id });
        shipment.manifest_url = manifest.manifest_url;
        shipment.manifest_generated_at = new Date().toISOString();
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }

      if (!shipment.sandbox && !shipment.label_pdf_url) {
        const label = await shiprocket.generateLabel({ shipment_id: shipment.shipment_id });
        shipment.label_pdf_url = label.label_url;
        shipment.label_generated_at = new Date().toISOString();
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }

      shipment.assigned = true;
      shipment.label_url = `/api/shiprocket/label?order_id=${encodeURIComponent(order.id)}`;
      order.shiprocket = shipment;
      order.status = "preparing";
      await writeDb(db);

      send(res, 200, {
        ok: true,
        message: shipment.sandbox
          ? "Sandbox shipment prepared. This did not dispatch a real courier."
          : "Shiprocket shipment booked and pickup requested.",
        order_id: order.id,
        shiprocket: shipment
      });
    } catch (err) {
      const status = err.providerStatus ? 502 : 500;
      send(res, status, { ok: false, error: err.message || "Could not book this delivery." });
    }
  },

  "GET /api/shiprocket/label": async (req, res, parsed) => {
    try {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const orderId = parsed.searchParams.get("order_id") || "";
      if (!orderId) return send(res, 400, { error: "order_id is required" });
      const order = (db.orders || []).find((entry) => String(entry.id) === orderId);
      if (!order) return send(res, 404, { error: "Order not found" });
      if (!canAccessOrder(db, gate.user, order)) return send(res, 403, { error: "You cannot access this order's shipping label." });
      const shipment = order.shiprocket;
      if (!shipment?.shipment_id || !shipment?.awb_code) return send(res, 404, { error: "A shipping label is not available for this order yet." });
      if (shipment.sandbox) return send(res, 409, { error: "Sandbox shipments do not have a real carrier shipping label." });
      const labelUrl = String(shipment.label_pdf_url || "");
      let parsedLabelUrl;
      try { parsedLabelUrl = new URL(labelUrl); } catch { parsedLabelUrl = null; }
      if (!parsedLabelUrl || parsedLabelUrl.protocol !== "https:" || !parsedLabelUrl.hostname.endsWith(".amazonaws.com")) {
        return send(res, 404, { error: "A verified Shiprocket PDF label is not available for this order yet." });
      }
      const labelResponse = await fetch(parsedLabelUrl, { redirect: "error" });
      if (!labelResponse.ok) return send(res, 502, { error: "Shiprocket's label file could not be downloaded. Try again later." });
      const labelBytes = Buffer.from(await labelResponse.arrayBuffer());
      if (labelBytes.length > 10 * 1024 * 1024 || labelBytes.subarray(0, 5).toString() !== "%PDF-") {
        return send(res, 502, { error: "Shiprocket returned an invalid shipping label file." });
      }
      res.writeHead(200, {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="MallMaze-${String(order.id).replace(/[^a-zA-Z0-9_-]/g, "-")}.pdf"`,
        "cache-control": "private, no-store"
      });
      res.end(labelBytes);
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "GET /api/shiprocket/track": async (req, res, parsed) => {
    try {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const orderId = String(parsed.searchParams.get("order_id") || "");
      if (!orderId) return send(res, 400, { error: "order_id is required" });
      const order = (db.orders || []).find((entry) => String(entry.id) === orderId);
      if (!order) return send(res, 404, { error: "Order not found" });
      if (!canAccessOrder(db, gate.user, order)) return send(res, 403, { error: "You cannot track this order." });
      const shipment = order.shiprocket;
      if (!shipment?.awb_code) return send(res, 404, { error: "Tracking is not available for this order yet." });
      if (!shipment.sandbox && shipment.booking_version !== 2) {
        return send(res, 409, { error: "This order has legacy tracking data that needs an administrator review." });
      }
      const tracking = await shiprocket.trackShipment(shipment.awb_code, shipment.speed_tier);
      if (!tracking.ok) return send(res, 502, { error: "Shiprocket could not load tracking for this shipment." });
      send(res, 200, { ok: true, order_id: order.id, sandbox: Boolean(shipment.sandbox), tracking });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  // =========================================================================
  // STORE SELF-DELIVERY & LIVE GPS SECOND-BY-SECOND TRACKING (SWIGGY/ZOMATO STYLE)
  // =========================================================================
  "POST /api/delivery/self-assign": async (_req, res) => {
    send(res, 410, { ok: false, error: "Simulated self-delivery is retired. Use a verified delivery partner or the live Shiprocket booking flow." });
  },
  "GET /api/delivery/live-tracking": async (req, res, parsed) => {
    try {
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { error: gate.error });
      const orderId = String(parsed.searchParams.get("order_id") || "");
      if (!orderId) return send(res, 400, { error: "order_id is required" });
      const order = (db.orders || []).find((entry) => String(entry.id) === orderId);
      if (!order) return send(res, 404, { error: "Order not found" });
      if (!canAccessOrder(db, gate.user, order)) return send(res, 403, { error: "You cannot view delivery details for this order." });
      const shipment = order.shiprocket;
      if (!shipment?.awb_code) return send(res, 404, { error: "Tracking is not available for this order yet." });
      send(res, 200, {
        ok: true,
        order_id: order.id,
        status: shipment.status || order.status || "preparing",
        tracking_available: !shipment.sandbox,
        sandbox: Boolean(shipment.sandbox),
        awb_code: shipment.awb_code,
        courier_name: shipment.courier_name || "",
        tracking_url: shipment.sandbox ? "" : `https://shiprocket.co/tracking/${encodeURIComponent(shipment.awb_code)}`
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },
  "POST /api/shiprocket/register-store-pickup": async (req, res) => {
    try {
      const body = await readBody(req);
      const storeId = String(body.store_id || "").trim();
      if (!storeId) return send(res, 400, { error: "store_id is required" });
      const limit = await checkRateLimit(`shiprocket-pickup:${storeId}`, 3, 60 * 1000);
      if (!limit.allowed) return send(res, 429, { error: "Pickup registration is already processing. Wait a minute and try again." });

      const db = await readDb();
      const access = requireShopAccess(req, db, storeId);
      if (access.error) return send(res, access.status, { error: access.error });
      const store = (db.stores || []).find(s => String(s.id) === storeId);
      if (!store) return send(res, 404, { error: `Store ${storeId} not found` });

      // Use shop name directly as pickup location name in Shiprocket
      const pickupName = (store.name || storeId).replace(/[^a-zA-Z0-9 _-]/g, "").trim().substring(0, 36);

      // Only register in Shiprocket if live mode
      if (!shiprocket.isSandbox()) {
        const phone = String(store.phone || store.owner_phone || "").replace(/\D/g, "").slice(-10);
        const address = String(store.address_line || store.address || store.location || "").trim();
        const city = String(store.city || "").trim();
        const state = String(store.state || "").trim();
        const pincode = String(store.postal_code || store.pincode || "").trim();
        const email = String(store.owner_email || store.email || "").trim().toLowerCase();
        if (!address || !city || !state || !/^[1-9]\d{5}$/.test(pincode) || !/^\d{10}$/.test(phone) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return send(res, 400, { error: "Complete the store's real address, city, state, PIN code, 10-digit phone, and owner email before registering a live pickup." });
        }
        const token = await shiprocket.getAuthToken();
        const regRes = await new Promise((resolve) => {
          const payload = JSON.stringify({
            pickup_location: pickupName,
            name: store.owner_name || store.name || "Store Owner",
            email,
            phone,
            address,
            address_2: store.area || "",
            city,
            state,
            country: "India",
            pin_code: pincode
          });
          const options = {
            hostname: "apiv2.shiprocket.in",
            path: "/v1/external/settings/company/addpickup",
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${token}`,
              "Content-Length": Buffer.byteLength(payload)
            }
          };
          const https = require("https");
          const r = https.request(options, (resp) => {
            let d = ""; resp.on("data", c => d += c);
            resp.on("end", () => { try { resolve({ status: resp.statusCode, body: JSON.parse(d) }); } catch (e) { resolve({ status: resp.statusCode, body: d }); } });
          });
          r.on("error", (e) => resolve({ status: 500, body: { error: e.message } }));
          r.write(payload); r.end();
        });

        if (regRes.status !== 200 && regRes.status !== 201) {
          // If already registered, that's fine � just save the name
          if (!String(regRes.body?.message || "").toLowerCase().includes("already")) {
            return send(res, 502, { ok: false, error: "Shiprocket pickup registration failed. Check the store details and Shiprocket account." });
          }
        }
      }

      // Save pickup name on store record
      store.shiprocket_pickup_name = pickupName;
      store.shiprocket_pickup_set_at = new Date().toISOString();
      store.updated_at = new Date().toISOString();
      await writeDb(db);

      send(res, 200, {
        ok: true,
        message: `Store '${store.name}' pickup registered. Courier will collect from shop and deliver to customer.`,
        store_id: storeId,
        store_name: store.name,
        pickup_location_name: pickupName,
        pickup_address: store.address_line || store.address || store.location || "",
        note: "Your address is NOT involved. Courier picks up from this shop directly."
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  // Legacy alias � kept for backward compat
  "POST /api/shiprocket/set-store-pickup": async (_req, res) => {
    send(res, 410, { error: "Unverified pickup names are retired. Register the store pickup with Shiprocket before booking deliveries." });
  },

  // Shiprocket requires a callback URL without its own brand keywords.
  "POST /api/shipping/events": async (req, res) => {
    try {
      if (!env.shiprocketWebhookSecret) {
        console.warn("Ignored Shiprocket webhook because authentication is not configured.");
        return send(res, 200, { ok: false, received: true, ignored: true });
      }
      const limit = await checkRateLimit(`shiprocket-webhook:${clientIp(req)}`, 120, 60 * 1000);
      if (!limit.allowed) return send(res, 200, { ok: false, received: true, ignored: true });
      const suppliedSecret = String(req.headers["x-api-key"] || "");
      if (!safeStringEqual(suppliedSecret, env.shiprocketWebhookSecret)) {
        console.warn("Ignored Shiprocket webhook with an invalid authentication token.");
        return send(res, 200, { ok: false, received: true, ignored: true });
      }
      const body = await readBody(req);
      const db = await readDb();
      const orderId = String(body.order_id || "").trim();
      const providerOrderId = String(body.sr_order_id || body.shiprocket_order_id || "").trim();
      const shipmentId = String(body.shipment_id || "").trim();
      const awbCode = String(body.awb || body.awb_code || "").trim();
      const order = (db.orders || []).find((entry) => {
        const shipment = entry.shiprocket || {};
        return (orderId && String(entry.id) === orderId)
          || (providerOrderId && String(shipment.shiprocket_order_id || "") === providerOrderId)
          || (shipmentId && String(shipment.shipment_id || "") === shipmentId)
          || (awbCode && String(shipment.awb_code || "").toLowerCase() === awbCode.toLowerCase());
      });
      if (!order?.shiprocket) return send(res, 200, { ok: false, received: true, ignored: true });
      const status = String(body.current_status || body.status || "").trim().slice(0, 80);
      if (status) {
        const normalizedStatus = status.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
        const mappedStatuses = new Map([
          ["delivered", { shipment: "delivered", order: "delivered", rank: 4 }],
          ["delivery complete", { shipment: "delivered", order: "delivered", rank: 4 }],
          ["delivered to customer", { shipment: "delivered", order: "delivered", rank: 4 }],
          ["out for delivery", { shipment: "out_for_delivery", order: "out_for_delivery", rank: 3 }],
          ["in transit", { shipment: "in_transit", order: "out_for_delivery", rank: 2 }],
          ["shipped", { shipment: "in_transit", order: "out_for_delivery", rank: 2 }],
          ["picked up", { shipment: "in_transit", order: "out_for_delivery", rank: 2 }],
          ["pickup complete", { shipment: "in_transit", order: "out_for_delivery", rank: 2 }],
          ["reached at destination hub", { shipment: "in_transit", order: "out_for_delivery", rank: 2 }],
          ["pickup requested", { shipment: "pickup_requested", order: "preparing", rank: 1 }],
          ["pickup booked", { shipment: "pickup_requested", order: "preparing", rank: 1 }],
          ["shipment booked", { shipment: "shipment_booked", order: "preparing", rank: 1 }],
          ["awb assigned", { shipment: "awb_assigned", order: "preparing", rank: 1 }]
        ]);
        const nextStatus = mappedStatuses.get(normalizedStatus);
        const currentStatus = String(order.shiprocket.status || "").toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
        const currentRank = [...mappedStatuses.entries()].find(([name, value]) => name === currentStatus || value.shipment.replace(/_/g, " ") === currentStatus)?.[1]?.rank || 0;
        if (nextStatus && nextStatus.rank >= currentRank) {
          order.shiprocket.status = nextStatus.shipment;
          order.shiprocket.status_updated_at = new Date().toISOString();
        }
        order.shiprocket.last_provider_status = status;
        order.shiprocket.last_webhook_event = String(body.current_status_id || body.shipment_status_id || "").slice(0, 40);
        if (nextStatus?.order === "delivered"
          && !["cancelled", "canceled", "refunded"].includes(String(order.status || "").toLowerCase())) {
          order.status = "delivered";
        } else if (["out_for_delivery", "delivered"].includes(String(order.status || "").toLowerCase())) {
          // Do not move an order backwards after its courier status advances.
        } else if (nextStatus?.order === "out_for_delivery"
          && !["cancelled", "canceled", "refunded", "delivered"].includes(String(order.status || "").toLowerCase())) {
          order.status = "out_for_delivery";
        } else if (nextStatus?.order === "preparing"
          && !["cancelled", "canceled", "refunded", "out_for_delivery", "delivered"].includes(String(order.status || "").toLowerCase())) {
          order.status = "preparing";
        }
        await writeDb(db);
        emitOrderEvent(order.customer_id, {
          order_id: order.id,
          status: order.status,
          shipment_status: order.shiprocket?.status || ""
        });
      }
      send(res, 200, { ok: true, received: true });
    } catch (err) {
      send(res, 500, { ok: false, error: "Shiprocket webhook could not be processed." });
    }
  },
};

const server = http.createServer(async (req, res) => {
  const reqStarted = process.hrtime.bigint();
  const reqId = String(req.headers["x-request-id"] || "").trim() || crypto.randomUUID();
  const trace = parseOrCreateTraceparent(req.headers.traceparent);
  res.setHeader("X-Request-Id", reqId);
  res.setHeader("traceparent", trace.traceparent);
  res._acceptEncoding = String(req.headers["accept-encoding"] || "");
  res._reqOrigin = req.headers.origin || "";
  res._reqHost = req.headers.host || "";
  res._authCookiePresent = Boolean(readAuthCookie(req));
  res.on("finish", () => {
    if (req.url && req.url.startsWith("/api/")) {
      const ms = Number(process.hrtime.bigint() - reqStarted) / 1e6;
      recordLatency(ms, res.statusCode);
    }
  });
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (env.isProduction
      && res._authCookiePresent
      && ["POST", "PATCH", "DELETE"].includes(req.method)
      && !isTrustedOrigin(req)) {
      return send(res, 403, { error: "Request origin could not be verified." });
    }
    const parsed = new URL(req.url, `http://${req.headers.host}`);
    if (env.isProduction
      && parsed.pathname.startsWith("/api/auth/")
      && ["POST", "PATCH", "DELETE"].includes(req.method)
      && !isTrustedOrigin(req)) {
      return send(res, 403, { error: "Request origin could not be verified." });
    }
    if (req.method === "GET" && parsed.pathname === "/health") {
      return send(res, 200, { status: "ok" });
    }
    if (!parsed.pathname.startsWith("/api/")) {
      if (serveStatic(req, res, parsed)) return;
      return sendText(res, 404, "Not found");
    }
    const key = `${req.method} ${parsed.pathname}`;
    const route = routes[key];
    if (!route) return send(res, 404, { error: "Not found" });
    const rl = await checkPublicApiLimit(parsed.pathname, clientIp(req));
    for (const [hk, hv] of Object.entries(rl.headers || {})) {
      res.setHeader(hk, hv);
    }
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfter || 60));
      return send(res, 429, { error: "Too many requests. Please slow down and try again." });
    }
    await route(req, res, parsed);
  } catch (error) {
    log("error", "http_unhandled_error", { method: req.method, url: req.url, message: error.message });
    captureException(error, { method: req.method, url: req.url }).catch(() => {});
    send(res, error.status || 500, { error: error.message || "Server error" });
  }
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`MallMaze app listening on http://localhost:${PORT}`);
    if (usePostgres()) {
      void (async () => {
        try {
          const db = await readDb();
          const pool = await getPgPool();
          await queuePgProjectionSync(pool, db);
        } catch (error) {
          lastProjectionError = error?.message || String(error);
          console.error("[DB PROJECTION REBUILD ERROR]", lastProjectionError);
        }
      })();
    }
  });
  const gracefulShutdown = (signal) => {
    log("info", "server_shutdown_start", { signal });
    server.close(async () => {
      try {
        if (pgPool) await pgPool.end();
      } catch {
        // ignore pool close errors
      }
      log("info", "server_shutdown_complete", { signal });
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref?.();
  };
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}
module.exports = server;



