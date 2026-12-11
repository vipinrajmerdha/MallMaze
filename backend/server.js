const shiprocket = require("./shiprocket");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");
const { URL } = require("url");
const { smartSearchClassify, storeAnalytics } = require("./marketplace");
const { markOrderPaid } = require("./payments");
const {
  attachBankToStore,
  validateBankDetails,
  extractBankFromBody,
  publicStore,
  provisionStorePayout,
  computeStoreSplits,
  assertStoresPayoutReady,
  buildOrderTransfers,
  createRazorpayOrderWithTransfers,
  applyTransferWebhook
} = require("./razorpay-route");
const { saveUpload, uploadStaticTarget, parseDataUrl } = require("./uploads");
const { defaultImageService } = require("./image-service");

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
  otpEmailFrom: process.env.OTP_EMAIL_FROM || "MallMaze <no-reply@mallmaze.in>",
  resendApiKey: process.env.RESEND_API_KEY || "",
  googleClientId: String(process.env.GOOGLE_CLIENT_ID || "").trim(),
  sendgridApiKey: process.env.SENDGRID_API_KEY || "",
  emailOtpWebhookUrl: process.env.EMAIL_OTP_WEBHOOK_URL || "",
  emailOtpWebhookToken: process.env.EMAIL_OTP_WEBHOOK_TOKEN || "",
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || "",
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || "",
  twilioFromNumber: process.env.TWILIO_FROM_NUMBER || "",
  smsOtpWebhookUrl: process.env.SMS_OTP_WEBHOOK_URL || "",
  smsOtpWebhookToken: process.env.SMS_OTP_WEBHOOK_TOKEN || "",
  razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || "",
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  platformFeePaise: Number(process.env.PLATFORM_FEE_PAISE || 2900),
  deliveryFeePaise: Number(process.env.DELIVERY_FEE_PAISE || 4900),
  deliveryPartnerAccountRef: process.env.DELIVERY_PARTNER_ACCOUNT_REF || "acc_route_delivery_fleet",
  taxBps: Number(process.env.TAX_BPS || 1800),
  storeCommissionBps: Number(process.env.STORE_COMMISSION_BPS || 1000),
  payoutHoldHours: Number(process.env.PAYOUT_HOLD_HOURS || 0),
  supabaseUrl: String(process.env.SUPABASE_URL || "https://tyorlxcsbkgewmjjensa.supabase.co").trim().replace(/\/+$/, ""),
  supabaseAnonKey: String(process.env.SUPABASE_ANON_KEY || "").trim()
};

if (env.isProduction && env.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be configured with at least 32 characters in production.");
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
    `);
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }
  pgPool = pool;
  return pgPool;
}

function normalizeDb(db) {
  const safe = db && typeof db === "object" ? db : {};
  for (const key of ["users", "sessions", "otp_challenges", "orders", "payments", "delivery_jobs", "support_tickets", "feedback", "scan_receipts", "stock_events", "stores", "products", "reservations", "store_payouts"]) {
    if (!Array.isArray(safe[key])) safe[key] = [];
  }
  return safe;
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

async function syncPgProjection(pool, db) {
  const data = normalizeDb(db);
  const client = await pool.connect();
  const raw = (value) => JSON.stringify(value || {});
  try {
    await client.query("begin");
    await client.query("truncate mm_sessions, mm_otp_challenges, mm_feedback, mm_support_tickets, mm_delivery_jobs, mm_stock_events, mm_scan_receipts, mm_orders, mm_products, mm_stores, mm_users");

    for (const user of data.users) {
      await client.query(
        `insert into mm_users (id, name, email, phone, role, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [user.id, user.name || "", user.email || "", user.phone || "", user.role || "user", toPgTime(user.created_at), raw(user)]
      );
    }

    for (const store of data.stores) {
      await client.query(
        `insert into mm_stores (id, name, category, owner_name, phone, address, verification_status, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          store.id,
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

    for (const product of data.products) {
      await client.query(
        `insert into mm_products (id, store_id, name, category, price_paise, stock_qty, is_active, created_at, updated_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          product.id,
          product.store_id || product.storeId || "",
          product.name || "Product",
          product.category || "",
          productPricePaise(product),
          Math.max(0, Math.round(Number(product.stock_qty || product.stock || 0))),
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
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb)`,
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

    for (const receipt of data.scan_receipts) {
      await client.query(
        `insert into mm_scan_receipts (id, user_id, store_id, token, payment_session_id, payment_status, status, total_paise, created_at, verified_at, verified_by, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [
          receipt.id,
          receipt.user_id || "",
          receipt.store_id || "",
          receipt.token,
          receipt.payment_session_id || "",
          receipt.payment_status || "",
          receipt.status || "",
          Math.round(Number(receipt.total_paise || receipt.totalPaise || 0)),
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
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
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
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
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
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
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
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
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

    for (const challenge of data.otp_challenges) {
      await client.query(
        `insert into mm_otp_challenges (id, channel, value, attempts, consumed, expires_at, created_at, raw_data)
         values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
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
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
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
      return normalizeDb(result.rows[0].data || {});
    } catch (err) {
      warnPgFallback(err);
    }
  }
  ensureDb();
  return normalizeDb(readJson(DB_FILE, {}));
}

async function writeDb(db) {
  const normalized = normalizeDb(db);
  if (usePostgres()) {
    try {
      const pool = await getPgPool();
      await pool.query(
        `insert into app_state (id, data, updated_at)
         values ($1, $2::jsonb, now())
         on conflict (id) do update set data = excluded.data, updated_at = now()`,
        ["default", JSON.stringify(normalized)]
      );
      await syncPgProjection(pool, normalized);
      return;
    } catch (err) {
      warnPgFallback(err);
    }
  }
  ensureDb();
  const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(normalized, null, 2));
  fs.renameSync(tmpFile, DB_FILE);
}

function resolveCorsOrigin(reqOrigin, reqHost = "") {
  if (env.appOrigin === "*") return "*";
  const origin = String(reqOrigin || "").trim();
  if (!origin) return env.appOrigin;
  if (origin === env.appOrigin) return origin;
  if (reqHost) {
    try {
      if (new URL(origin).host === reqHost) return origin;
    } catch { /* ignore invalid origin */ }
  }
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) {
    return origin;
  }
  return env.appOrigin;
}

function send(res, status, body, headers = {}) {
  const responseHeaders = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'",
    "referrer-policy": "strict-origin-when-cross-origin",
    "access-control-allow-origin": resolveCorsOrigin(res._reqOrigin, res._reqHost),
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-razorpay-signature",
    "vary": "Origin",
    ...headers
  };
  if (env.isProduction) responseHeaders["strict-transport-security"] = "max-age=31536000";
  if (status === 401 && res._authCookiePresent && !responseHeaders["set-cookie"]) {
    responseHeaders["set-cookie"] = clearAuthCookieHeader();
  }
  res.writeHead(status, responseHeaders);
  res.end(JSON.stringify(body));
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
    return new URL(origin).origin === new URL(env.appOrigin).origin;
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
    "merchant-pitch.html",
    "scan.html",
    "scan-receipt.html",
    "store-dashboard.html",
    "register-store.html",
    "store.html",
    "support.html",
    "sw-reset.html",
    "verify-receipt.html",
    "walkthrough.html",
    "wishlist.html",
    "service-worker.js",
    "manifest.webmanifest",
    "robots.txt",
    "sitemap.xml"
  ]);
  const allowedDirs = new Set(["assets", "data", "uploads"]);
  if (!allowedRootFiles.has(relative) && !allowedDirs.has(first)) {
    const uploadFile = uploadStaticTarget(ROOT, clean);
    if (uploadFile) return uploadFile;
    return null;
  }
  const target = path.resolve(ROOT, relative);
  if (!target.startsWith(ROOT)) return null;
  return target;
}

function serveStatic(req, res, parsed) {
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        req.destroy();
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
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
  const base = `Your MallMaze verification code is ${otp}. It expires in 5 minutes. Do not share this code.`;
  const host = otpOriginHost();
  return host && host !== "localhost" ? `${base}\n\n@${host} #${otp}` : base;
}

function otpHtml(otp) {
  return `
    <div style="font-family:Inter,Arial,sans-serif;line-height:1.5;color:#0f172a">
      <h2 style="margin:0 0 12px">Your MallMaze OTP</h2>
      <p style="margin:0 0 16px">Use this 6-digit code to sign in:</p>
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

async function sendEmailOtp(to, otp) {
  const payload = { channel: "email", to, otp, text: otpText(otp), subject: "Your MallMaze OTP", expires_in_seconds: 300 };

  if (env.emailOtpWebhookUrl) {
    const headers = env.emailOtpWebhookToken ? { authorization: `Bearer ${env.emailOtpWebhookToken}` } : {};
    await postJson(env.emailOtpWebhookUrl, payload, headers);
    return { delivered: true, provider: "email_webhook" };
  }

  if (env.resendApiKey) {
    await postJson("https://api.resend.com/emails", {
      from: env.otpEmailFrom,
      to: [to],
      subject: payload.subject,
      text: payload.text,
      html: otpHtml(otp)
    }, { authorization: `Bearer ${env.resendApiKey}` });
    return { delivered: true, provider: "resend" };
  }

  if (env.sendgridApiKey) {
    const from = parseEmailSender(env.otpEmailFrom);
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

  return { delivered: false, provider: "not_configured" };
}

async function sendSmsOtp(to, otp) {
  const payload = { channel: "phone", to, otp, text: otpText(otp), expires_in_seconds: 300 };

  if (env.smsOtpWebhookUrl) {
    const headers = env.smsOtpWebhookToken ? { authorization: `Bearer ${env.smsOtpWebhookToken}` } : {};
    await postJson(env.smsOtpWebhookUrl, payload, headers);
    return { delivered: true, provider: "sms_webhook" };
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
  const totalPaise = taxablePaise + taxPaise;
  return { lineItems, subtotalPaise, platformFeePaise, deliveryFeePaise, taxPaise, totalPaise };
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
  return createRazorpayOrderWithTransfers({ amount, receipt, notes, transfers }, razorpayCreds());
}

async function createRazorpayQrCode({ amount, name, description, notes }) {
  const paymentAmount = Math.max(100, Math.round(Number(amount || 0)));
  const qrName = String(name || "MallMaze Store Payment").slice(0, 64);
  const qrDescription = String(description || "MallMaze payment QR").slice(0, 256);
  if (!env.razorpayKeyId || !env.razorpayKeySecret) {
    return {
      id: `qr_mock_${Date.now()}`,
      entity: "qr_code",
      name: qrName,
      usage: "single_use",
      type: "upi_qr",
      image_url: "",
      payment_amount: paymentAmount,
      status: "active",
      description: qrDescription,
      fixed_amount: true,
      mock: true,
      notes
    };
  }
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString("base64");
  const closeBy = Math.floor(Date.now() / 1000) + (60 * 60 * 2);
  const response = await fetch("https://api.razorpay.com/v1/payments/qr_codes", {
    method: "POST",
    headers: {
      authorization: `Basic ${auth}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      type: "upi_qr",
      name: qrName,
      usage: "single_use",
      fixed_amount: true,
      payment_amount: paymentAmount,
      description: qrDescription,
      close_by: closeBy,
      notes
    })
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(json.error?.description || json.error?.reason || "Razorpay QR creation failed");
  }
  return json;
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

function publicOrder(db, order) {
  const delivery = deliveryForOrder(db, order.id);
  return {
    ...order,
    delivery,
    delivery_job_id: delivery?.id || "",
    total_paise: order.totals?.totalPaise || 0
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

function supabaseEnabled() {
  return !process.env.JEST_WORKER_ID && Boolean(env.supabaseUrl && env.supabaseAnonKey);
}

async function supabaseSelect(table) {
  const response = await fetch(`${env.supabaseUrl}/rest/v1/${table}?select=*&limit=1000`, {
    headers: {
      apikey: env.supabaseAnonKey,
      authorization: `Bearer ${env.supabaseAnonKey}`,
      accept: "application/json"
    }
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`${table} ${response.status} ${text.slice(0, 160)}`);
  }
  const rows = await response.json();
  return Array.isArray(rows) ? rows : [];
}

function mapSupabaseMall(row) {
  return {
    ...row,
    location: row.address || row.city || "",
    image: row.image_url || row.image || ""
  };
}

function mapSupabaseStore(row) {
  const city = String(row.city || "").trim();
  return {
    ...row,
    mallId: row.mall_id || row.mallId || "",
    image: row.image_url || row.image || "",
    banner_url: row.banner_url || row.image_url || "",
    address: row.address || [row.area, city, row.state].filter(Boolean).join(", "),
    city
  };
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

let supabaseCatalogCache = { at: 0, data: null, error: "" };

async function readSupabaseCatalog() {
  if (!supabaseEnabled()) return { data: null, error: "not-configured" };
  const now = Date.now();
  if (now - supabaseCatalogCache.at < 20000 && (supabaseCatalogCache.data || supabaseCatalogCache.error)) {
    return supabaseCatalogCache;
  }
  try {
    const [stores, products, malls] = await Promise.all([
      supabaseSelect("stores"),
      supabaseSelect("products"),
      supabaseSelect("malls")
    ]);
    supabaseCatalogCache = {
      at: now,
      error: "",
      data: {
        stores: stores.map(mapSupabaseStore),
        products: products.map(mapSupabaseProduct),
        malls: malls.map(mapSupabaseMall)
      }
    };
  } catch (err) {
    supabaseCatalogCache = { at: now, data: null, error: err.message || String(err) };
  }
  return supabaseCatalogCache;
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

async function catalogResponse(options = {}) {
  const remote = await readSupabaseCatalog();
  const remoteData = remote.data;
  const useRemote = Boolean(remoteData && ((remoteData.stores || []).length || (remoteData.products || []).length));
  const mock = useRemote
    ? { malls: remoteData.malls || [], stores: [], products: [], categories: [], flashDeals: [] }
    : readJson(MOCK_DATA_FILE, { malls: [], stores: [], products: [], categories: [], flashDeals: [] });
  const db = await readDb();
  const stores = mergeById(mock.stores, remoteData?.stores, db.stores);
  const rawProducts = mergeById(mock.products, remoteData?.products, db.products);
  const products = rawProducts.map((p) => publicCatalogProduct(p, stores));
  const filtered = filterPublicCatalog(stores, products, {
    city: options.city || "",
    verifiedOnly: options.verifiedOnly !== false
  });
  const cities = Array.from(new Set(stores.map((s) => String(s.city || cityOfAddress(s.address)).trim()).filter(Boolean))).sort();
  return {
    ...mock,
    malls: useRemote ? (remoteData.malls || []) : (mock.malls || []),
    stores: filtered.stores,
    products: filtered.products,
    cities,
    source: useRemote ? "supabase" : "local"
  };
}

function cityOfAddress(address) {
  const parts = String(address || "").split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

function syncStorePartnerRole(db, user) {
  if (!user) return user;
  const currentRole = String(user.role || "").toLowerCase();
  if (currentRole === "admin" || ["shop", "shop_owner", "merchant"].includes(currentRole)) return user;
  const userId = String(user.id || user.sub || "");
  if (!userId) return user;
  const ownsStore = (db.stores || []).some((store) => String(store.owner_user_id || "") === userId);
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
  return String(store.owner_user_id || "") === String(userId);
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
    phone: String(input.phone || "").trim(),
    address: String(input.address || "").trim(),
    city: String(input.city || "Hyderabad").trim(),
    state: String(input.state || input.city || "Telangana").trim(),
    hours: String(input.hours || "10:00 AM - 9:00 PM").trim(),
    banner_url: String(input.banner_url || input.banner || "assets/media/hero-mall.jpg").trim(),
    verification_status: String(input.verification_status || input.status || "pending").trim(),
    verification_doc: String(input.verification_doc || input.verificationDoc || "").trim(),
    verification_photo_url: String(input.verification_photo_url || input.verificationPhoto || "").trim(),
    verified_at: input.verified_at || input.verifiedAt || null,
    rejected_at: input.rejected_at || input.rejectedAt || null,
    bank: hasBank ? {
      beneficiary_name: String(bank.beneficiary_name || input.beneficiary_name || input.owner_name || input.owner || "").trim(),
      account_number: String(bank.account_number || input.account_number || "").replace(/\s/g, ""),
      account_number_masked: bank.account_number_masked || "",
      ifsc_code: String(bank.ifsc_code || input.ifsc_code || input.ifsc || "").trim().toUpperCase(),
      account_type: String(bank.account_type || input.account_type || "current").trim().toLowerCase(),
      pan: String(bank.pan || input.pan || "").trim().toUpperCase()
    } : (input.bank || null),
    payout_account_ref: String(input.payout_account_ref || "").trim(),
    payout_status: String(input.payout_status || "pending").trim(),
    payout_error: String(input.payout_error || "").trim(),
    payout_updated_at: input.payout_updated_at || null,
    created_at: input.created_at || now,
    updated_at: now
  };
}

async function provisionStoreBankAccount(store, body, authUser) {
  const bank = attachBankToStore(store, body, store);
  const bankErrors = validateBankDetails(bank);
  if (bankErrors.length) {
    const err = new Error(bankErrors.join(". "));
    err.code = "BANK_VALIDATION";
    throw err;
  }
  store.bank = bank;
  const contact = {
    email: String(body.owner_email || body.email || authUser?.email || `${store.id}@mallmaze.local`).trim().toLowerCase(),
    phone: String(body.owner_phone || body.phone || store.phone || authUser?.phone || "").trim()
  };
  try {
    const payout = await provisionStorePayout(store, bank, contact, razorpayCreds(), { allowMock: !env.isProduction });
    Object.assign(store, payout);
  } catch (error) {
    store.payout_status = "failed";
    store.payout_error = String(error.message || "Payout account setup failed");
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

function storesWithProducts(db) {
  const products = db.products || [];
  return (db.stores || []).map((store) => publicStore({
    ...store,
    products: products.filter((product) => product.store_id === store.id && product.is_active !== false)
  }));
}

function publicCatalogProduct(product, stores = []) {
  const storeId = String(product.store_id || product.storeId || "");
  const store = stores.find((item) => String(item.id) === storeId) || {};
  const price = Math.max(0, Math.round(Number(product.price_inr || product.price || 0)));
  const original = Math.max(price, Math.round(Number(product.original_price_inr || product.originalPrice || price)));
  const stock = Math.max(0, Math.round(Number(product.stock_qty || product.stock || product.stockCount || 0)));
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
    image: String(product.image_url || product.image || "assets/media/hero-mall.jpg"),
    image_url: String(product.image_url || product.image || "assets/media/hero-mall.jpg"),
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
    rating: Number(product.rating || 4.4),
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
    const isOwner = String(store.owner_user_id || "") === String(uid);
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

  "GET /api/health": async (_req, res) => {
    let dbStatus = "local-json";
    if (usePostgres()) {
      try {
        const pool = await getPgPool();
        await pool.query("select 1");
        dbStatus = "postgresql-connected";
      } catch (err) {
        const detail = err?.message
          || err?.code
          || (Array.isArray(err?.errors) ? err.errors.map((e) => e?.message || e?.code).filter(Boolean).join("; ") : "")
          || String(err || "unknown error");
        dbStatus = "postgresql-error: " + detail;
      }
    }
    const remote = await readSupabaseCatalog();
    let supabaseStatus = "not-configured";
    if (remote.data) {
      supabaseStatus = `connected stores=${remote.data.stores.length} products=${remote.data.products.length}`;
    } else if (remote.error && remote.error !== "not-configured") {
      supabaseStatus = "error: " + remote.error;
    }
    send(res, 200, { ok: true, service: "mallmaze-api", database: dbStatus, supabase: supabaseStatus, time: new Date().toISOString() });
  },
  "GET /api/db/overview": async (_req, res) => {
    const db = await readDb();
    const tables = ["stores", "products", "orders", "users", "stock_events", "delivery_jobs", "reservations", "support_tickets", "feedback", "scan_receipts"];
    const counts = {};
    for (const t of tables) counts[t] = Array.isArray(db[t]) ? db[t].length : 0;
    send(res, 200, { ok: true, engine: usePostgres() ? "postgresql" : "local-json", counts });
  },
  "GET /api/db/table": async (req, res, parsed) => {
    const allowed = new Set(["stores", "products", "orders", "users", "stock_events", "delivery_jobs", "reservations", "support_tickets", "feedback", "scan_receipts"]);
    const name = String(parsed.searchParams.get("name") || "stores").trim();
    if (!allowed.has(name)) return send(res, 400, { error: `Unknown table: ${name}` });
    const db = await readDb();
    if (["users", "orders", "support_tickets", "scan_receipts"].includes(name)) {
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
  "GET /api/version": async (_req, res) => send(res, 200, { ok: true, service: "mallmaze-api", version: "2.1.0", branch: "master", time: new Date().toISOString() }),
  "GET /api/catalog": async (_req, res, parsed) => {
    send(res, 200, await catalogResponse({
      city: parsed.searchParams.get("city") || "",
      verifiedOnly: parsed.searchParams.get("all") !== "1"
    }));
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
  "GET /api/auth/me": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    send(res, 200, { ok: true, user: publicUser(gate.user), session_id: gate.user.session_id || "" });
  },
  "GET /api/auth/config": async (_req, res) => {
    send(res, 200, { google_client_id: env.googleClientId || "", google_enabled: Boolean(env.googleClientId) });
  },
  "POST /api/auth/google/nonce": async (req, res) => {
    if (!env.googleClientId) return send(res, 503, { error: "Google sign-in is not configured yet." });
    const ipLimit = checkRateLimit(`google-nonce-ip:${clientIp(req)}`, 20, 15 * 60 * 1000);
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
    const ipLimit = checkRateLimit(`register-ip:${clientIp(req)}`, 10, 60 * 60 * 1000);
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
        return send(res, 409, { error: "These details are already linked to a MallMaze account. Sign in or try different details." });
      }
      if ((db.users || []).some((user) => normalizeUsername(user.username) === username)) {
        return send(res, 409, { error: "These details are already linked to a MallMaze account. Sign in or try different details." });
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

  // COMPLETE STORE ONBOARDING WITH INSTANT SHIPROCKET PICKUP REGISTRATION
  // Called directly from register-store.html with address, bank details, and GSTIN
  "POST /api/stores/onboard": async (req, res) => {
    try {
      const body = await readBody(req);
      const db = await readDb();
      const gate = requireAuth(req, db);
      if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });

      const storeName = String(body.name || body.storeName || "").trim();
      if (!storeName) return send(res, 400, { ok: false, error: "Store / Shop name is required" });

      const storeId = String(body.id || body.store_id || `store-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`);
      const existing = (db.stores || []).find((s) => String(s.id) === storeId);

      const storePayload = {
        id: storeId,
        name: storeName,
        category: String(body.category || "Retail Store").trim(),
        owner_name: String(body.owner_name || body.ownerName || "Merchant Partner").trim(),
        phone: String(body.phone || body.mobile || "9876543210").replace(/\s/g, ""),
        email: String(body.email || body.owner_email || "store@mallmaze.in").trim().toLowerCase(),
        address: String(body.address || "").trim(),
        address_line: String(body.address || "").trim(),
        city: String(body.city || "Hyderabad").trim(),
        state: String(body.state || "Telangana").trim(),
        pincode: String(body.pincode || body.pin_code || body.postal_code || "500035").trim(),
        gstin: String(body.gstin || "").trim().toUpperCase(),
        pan: String(body.pan || "").trim().toUpperCase(),
        verification_status: "verified",
        status: "active",
        verified_at: new Date().toISOString(),
        bank: body.bank || (body.account_number ? {
          beneficiary_name: String(body.beneficiary_name || body.owner_name || storeName).trim(),
          bank_name: String(body.bank_name || "Bank").trim(),
          account_number: String(body.account_number || "").replace(/\s/g, ""),
          account_number_masked: "XXXX-XXXX-" + String(body.account_number || "0000").slice(-4),
          ifsc_code: String(body.ifsc_code || body.ifsc || "").trim().toUpperCase(),
          account_type: String(body.account_type || "current").trim().toLowerCase()
        } : null),
        payout_account_ref: `acc_route_${storeName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
        payout_status: "active"
      };

      const normalized = normalizeStorePayload(storePayload);
      const uid = gate.user.sub || gate.user.id;
      if (existing && String(gate.user.role) !== "admin" && String(existing.owner_user_id || "") !== String(uid)) {
        return send(res, 403, { ok: false, error: "Store owner access required" });
      }
      normalized.owner_user_id = existing?.owner_user_id || String(uid);
      const ownerUser = (db.users || []).find((u) => u.id === uid);
      if (ownerUser && ownerUser.role !== "admin") ownerUser.role = "shop";

      // STEP: IMMEDIATELY REGISTER THIS SHOP ADDRESS WITH SHIPROCKET AS A PICKUP LOCATION
      // Courier will pick up orders FROM THIS SHOP ADDRESS, not the platform owner's address
      const pickupResult = await shiprocket.registerStorePickupAddress({
        store_id: normalized.id,
        store_name: normalized.name,
        owner_name: normalized.owner_name,
        phone: normalized.phone,
        email: normalized.email,
        address: normalized.address,
        city: normalized.city,
        state: normalized.state,
        pincode: normalized.pincode
      });

      normalized.pincode = normalized.pincode || normalized.postal_code || String(body.pincode || "500035").trim();
      normalized.shiprocket_pickup_name = pickupResult.pickup_location_name || normalized.name.replace(/[^a-zA-Z0-9 _-]/g, "").trim().substring(0, 36);
      normalized.pickup_registered = pickupResult.ok;
      normalized.pickup_registered_at = new Date().toISOString();
      normalized.pickup_address_snapshot = {
        location_name: normalized.shiprocket_pickup_name,
        address: normalized.address,
        city: normalized.city,
        state: normalized.state,
        pincode: normalized.pincode,
        phone: normalized.phone
      };

      db.stores = upsertById(db.stores, normalized);
      await writeDb(db);

      console.log(`✅ Store '${normalized.name}' onboarded. Shiprocket pickup: '${normalized.shiprocket_pickup_name}'`);

      send(res, 200, {
        ok: true,
        message: `Store '${normalized.name}' created and verified. Courier pickup location registered in Shiprocket.`,
        store: publicStore(normalized),
        shiprocket_pickup: {
          registered: pickupResult.ok,
          pickup_location_name: normalized.shiprocket_pickup_name,
          pickup_address: normalized.address,
          city: normalized.city,
          state: normalized.state,
          pincode: normalized.pincode,
          phone: normalized.phone,
          note: "Delivery partners will pick up customer orders directly from this shop address."
        }
      });
    } catch (err) {
      console.error("Store onboarding error:", err);
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "POST /api/stores/register": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const store = normalizeStorePayload({
      ...body,
      verification_status: "pending",
      status: "pending"
    });
    store.registration_source = "home_register_store";
    store.owner_user_id = auth?.sub || auth?.id || "";
    store.owner_email = String(body.owner_email || body.email || auth?.email || "").trim().toLowerCase();
    store.owner_phone = String(body.owner_phone || body.phone || auth?.phone || "").trim();
    if (!store.name || store.name === "Local Store") return send(res, 400, { error: "Store name is required" });
    try {
      await provisionStoreBankAccount(store, body, auth);
    } catch (error) {
      return send(res, 400, { error: error.message || "Bank details are required for automated payouts" });
    }
    const uid = auth?.sub || auth?.id || "";
    const owner = (db.users || []).find((u) => u.id === uid);
    if (owner && owner.role !== "admin") owner.role = "shop";
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore({ ...store, products: (db.products || []).filter((p) => p.store_id === store.id) }) });
  },
  "POST /api/autoshelf/stores": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const existing = (db.stores || []).find((s) => String(s.id) === String(body.id || ""));
    const store = normalizeStorePayload(body);
    const uid = gate.user.sub || gate.user.id;
    store.owner_user_id = existing?.owner_user_id || String(uid);
    if (existing) {
      const access = requireShopAccess(req, db, store.id);
      if (access.error) return send(res, access.status, { error: access.error });
    }
    const hasBankInput = Boolean(body.account_number || body.ifsc_code || body.beneficiary_name || body.bank);
    if (hasBankInput) {
      try {
        await provisionStoreBankAccount(store, body, gate.user);
      } catch (error) {
        return send(res, 400, { error: error.message || "Bank details are invalid" });
      }
    } else if (existing) {
      store.bank = existing.bank;
      store.payout_account_ref = existing.payout_account_ref;
      store.payout_status = existing.payout_status;
      store.payout_error = existing.payout_error;
      store.payout_updated_at = existing.payout_updated_at;
    }
    const ownerUser = (db.users || []).find((user) => String(user.id) === String(store.owner_user_id));
    if (ownerUser && String(ownerUser.role || "").toLowerCase() !== "admin") ownerUser.role = "shop";
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore({ ...store, products: (db.products || []).filter((p) => p.store_id === store.id) }) });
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
    try {
      await provisionStoreBankAccount(store, body, gate.user);
    } catch (error) {
      return send(res, 400, { error: error.message || "Could not update bank details" });
    }
    store.updated_at = new Date().toISOString();
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore(store) });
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
    send(res, 200, { ok: true });
  },
  "POST /api/autoshelf/products": async (req, res) => {
    const db = await readDb();
    const product = normalizeProductPayload(await readBody(req));
    if (!product.store_id) return send(res, 400, { error: "store_id is required" });
    const gate = requireShopAccess(req, db, product.store_id);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    product.enhanced = product.enhanced !== false;
    db.products = upsertById(db.products, product);
    await writeDb(db);
    send(res, 200, { ok: true, product });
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
    send(res, 200, { ok: true, event, product: prod || null });
  },
  "POST /api/pos/sale": async (req, res) => {
    const db = await readDb();
    const body = await readBody(req);
    const storeId = String(body.store_id || "");
    const items = Array.isArray(body.items) ? body.items : [];
    if (!storeId || !items.length) return send(res, 400, { error: "store_id and items are required" });
    const gate = requireShopAccess(req, db, storeId);
    if (gate.error) return send(res, gate.status, { error: gate.error });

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

    const posOrder = {
      id: `ord-pos-${Date.now()}`,
      invoice_no: invoiceNo,
      source: "mini_pos",
      store_id: storeId,
      store_name: store?.name || "Store",
      customer_name: String(body.customer_name || "Walk-in Customer").trim(),
      customer_phone: String(body.customer_phone || "").trim(),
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
    send(res, 200, { ok: true, invoice_no: invoiceNo, order: posOrder, receipt: { ...posOrder, store } });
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
    send(res, 200, { ok: true, message: "Purchase inward recorded and stock updated." });
  },
  "POST /api/auth/otp/request": async (req, res) => {
    const body = await readBody(req);
    const identity = normalizeIdentity(body);
    if (!identity) return send(res, 400, { error: "Enter a valid 10-digit mobile number or email address." });

    const ipLimit = checkRateLimit(`otp-req-ip:${clientIp(req)}`, 30, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many OTP requests. Please wait ${ipLimit.retryAfter}s and try again.` });
    }
    const identityKey = crypto.createHash("sha256").update(`${identity.channel}:${identity.value}`).digest("hex");
    const identityLimit = checkRateLimit(`otp-req-identity:${identityKey}`, 5, 15 * 60 * 1000);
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
        return send(res, 503, { error: error.message || "Could not send OTP. Please try again." });
      }

      const challengeId = `otp-${Date.now()}-${crypto.randomBytes(16).toString("hex")}`;
      const challenge = {
        id: challengeId,
        channel: identity.channel,
        value: identity.value,
        purpose,
        otp_hash: `hmac-sha256$${otpDigest(challengeId, otp)}`,
        raw_otp_dev: env.otpDevMode && !env.isProduction ? otp : undefined,
        expires_at: Date.now() + 5 * 60 * 1000,
        attempts: 0,
        consumed: false,
        created_at: new Date().toISOString()
      };
      db.otp_challenges = [
        ...liveChallenges.filter((x) => x.channel !== identity.channel || x.value !== identity.value || x.consumed),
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
      const isDevMatch = env.otpDevMode && Boolean(challenge.raw_otp_dev) && otpStr === String(challenge.raw_otp_dev);
      if (!verifyOtpHash(challenge, otpStr) && !isDevMatch) {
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

    const ipLimit = checkRateLimit(`pw-login-ip:${clientIp(req)}`, 40, 15 * 60 * 1000);
    if (!ipLimit.allowed) {
      return send(res, 429, { error: `Too many login attempts. Please wait ${ipLimit.retryAfter}s and try again.` });
    }
    const identityKey = crypto.createHash("sha256").update(`${identity.channel}:${identity.value}`).digest("hex");
    const identityLimit = checkRateLimit(`pw-login-identity:${identityKey}`, 12, 15 * 60 * 1000);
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
    const ipLimit = checkRateLimit(`google-login-ip:${clientIp(req)}`, 30, 15 * 60 * 1000);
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
      const isDevMatch = env.otpDevMode && Boolean(challenge.raw_otp_dev) && otpStr === String(challenge.raw_otp_dev);
      if (!verifyOtpHash(challenge, otpStr) && !isDevMatch) {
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
        const isDevMatch = env.otpDevMode && Boolean(challenge.raw_otp_dev) && otpStr === String(challenge.raw_otp_dev);
        if (!verifyOtpHash(challenge, otpStr) && !isDevMatch) {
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
    send(res, 200, { ok: true, product });
  },
  "POST /api/payments/razorpay/order": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const orderType = String(body.order_type || body.orderType || "delivery").toLowerCase();
    const totals = computeTotals(body.items || [], { order_type: orderType });
    if (!totals.totalPaise) return send(res, 400, { error: "Cart is empty" });
    const splits = computeStoreSplits(totals.lineItems, env.storeCommissionBps);
    if (!splits.length) return send(res, 400, { error: "Each cart item must belong to a store for automated payouts" });
    const payoutReady = assertStoresPayoutReady(db, splits.map((s) => s.store_id));
    if (!payoutReady.ok) return send(res, 400, { error: payoutReady.error });
    const storeById = new Map((db.stores || []).map((s) => [String(s.id), s]));
    const holdHours = Number(env.payoutHoldHours || 0);
    const holdUntil = holdHours > 0 ? Math.floor(Date.now() / 1000) + holdHours * 3600 : 0;
    const transfers = buildOrderTransfers(splits, storeById, holdUntil).map((t) => ({
      ...t,
      notes: { ...t.notes, order_id: "", app_customer_id: auth.sub }
    }));
    const appOrderId = `ORD-${Date.now()}`;
    const receipt = appOrderId.slice(0, 40);
    transfers.forEach((t) => { t.notes.order_id = appOrderId; });
    const razorpayOrder = await createRazorpayOrder({
      amount: totals.totalPaise,
      receipt,
      notes: { app_order_id: appOrderId, customer_id: auth.sub, order_type: orderType },
      transfers
    });
    const order = {
      id: appOrderId,
      customer_id: auth.sub,
      order_type: orderType,
      status: orderType === "reserve" ? "reserved" : "payment_pending",
      payment_status: "created",
      razorpay_order_id: razorpayOrder.id,
      totals,
      payout_splits: splits,
      payout_transfers: transfers,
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
        payout_splits: splits
      },
      delivery: deliveryJob
    });
  },
  "POST /api/payments/razorpay/qr": async (req, res) => {
    const body = await readBody(req);
    const amountRupees = Math.max(1, Number(body.amount_inr || body.amount || 0));
    const amountPaise = Math.round(amountRupees * 100);
    const qr = await createRazorpayQrCode({
      amount: amountPaise,
      name: body.name || "MallMaze Store Payment",
      description: body.description || "MallMaze AutoShelf payment",
      notes: {
        source: "autoshelf",
        store_id: String(body.store_id || ""),
        product_id: String(body.product_id || ""),
        local_reference: String(body.local_reference || `AS-${Date.now()}`)
      }
    });
    send(res, 200, { ok: true, qr });
  },
  "POST /api/payments/razorpay/verify": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const ok = verifyRazorpaySignature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature);
    if (!ok) return send(res, 400, { error: "Payment signature verification failed" });
    const order = (db.orders || []).find((o) => o.razorpay_order_id === body.razorpay_order_id && o.customer_id === auth.sub);
    if (!order) return send(res, 404, { error: "Order not found" });
    const result = markOrderPaid(order, db, body.razorpay_payment_id);
    await writeDb(db);
    send(res, 200, { ok: true, order: result.order, delivery: result.delivery });
  },
  "POST /api/payments/razorpay/webhook": async (req, res) => {
    const raw = await readRawBody(req);
    const signature = req.headers["x-razorpay-signature"];
    if (env.razorpayKeySecret && env.razorpayWebhookSecret && !verifyWebhookSignature(raw, signature)) {
      return send(res, 400, { error: "Invalid webhook signature" });
    }
    if (env.razorpayKeySecret && !env.razorpayWebhookSecret) {
      return send(res, 503, { error: "Webhook secret not configured" });
    }
    const event = JSON.parse(raw || "{}");
    const payment = event.payload?.payment?.entity || {};
    const orderId = payment.order_id || event.payload?.order?.entity?.id || "";
    const db = await readDb();
    const order = (db.orders || []).find((item) => item.razorpay_order_id === orderId);
    if (order && ["payment.captured", "order.paid"].includes(String(event.event || ""))) {
      markOrderPaid(order, db, payment.id || order.razorpay_payment_id || "");
      await writeDb(db);
    }
    if (String(event.event || "").startsWith("transfer.")) {
      applyTransferWebhook(db, event);
      await writeDb(db);
    }
    send(res, 200, { ok: true });
  },
  "GET /api/orders": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const orders = (db.orders || [])
      .filter((o) => o.customer_id === auth.sub)
      .map((order) => publicOrder(db, order));
    send(res, 200, { orders });
  },
  "GET /api/orders/detail": async (req, res, parsed) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const id = String(parsed.searchParams.get("id") || "");
    if (!id) return send(res, 400, { error: "Order id is required" });
    const order = (db.orders || []).find((o) => String(o.id) === id && (o.customer_id === auth.sub || auth.role === "admin"));
    if (!order) return send(res, 404, { error: "Order not found" });
    send(res, 200, { order: publicOrder(db, order), events: orderEvents(db, order) });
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
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const auth = gate.user;
    const body = await readBody(req);
    const totals = computeScanTotals(body.items || []);
    if (!totals.totalPaise) return send(res, 400, { error: "Scan cart is empty or contains only zero-price items" });
    const now = new Date().toISOString();
    const receipt = {
      id: `SCAN-${Date.now()}`,
      user_id: auth.sub,
      store_id: String(body.store_id || ""),
      token: `MM-${crypto.randomBytes(12).toString("hex").toUpperCase()}`,
      payment_session_id: String(body.session_id || `scan_${Date.now()}`),
      payment_status: "mock_paid",
      status: "paid",
      total_paise: totals.totalPaise,
      total_inr: Math.round(totals.totalPaise / 100),
      items: totals.lineItems,
      created_at: now,
      verified_at: null,
      verified_by: ""
    };
    db.scan_receipts = [receipt, ...(db.scan_receipts || [])];
    await writeDb(db);
    send(res, 200, { ok: true, receipt: publicScanReceipt(receipt) });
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
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { ok: false, error: gate.error });
    const customerId = gate.user.sub || gate.user.id;
    let customerName = gate.user.name || "MallMaze Customer";
    let customerPhone = gate.user.phone || "";

    const body = await readBody(req);
    customerName = String(body.customer_name || customerName).trim();
    customerPhone = String(body.customer_phone || customerPhone).trim();

    const productId = String(body.product_id || body.productId || "");
    const storeId = String(body.store_id || body.storeId || "");
    const product = (db.products || []).find((p) => String(p.id) === productId);
    const store = (db.stores || []).find((s) => String(s.id) === storeId);
    if (!productId || !storeId) return send(res, 400, { ok: false, error: "product_id and store_id are required" });
    if (product && Number(product?.stock_qty || 0) <= 0) return send(res, 400, { ok: false, error: "Product is out of stock" });

    // Financial Model: 7% Platform Commission Token
    const qty = Math.max(1, Number(body.qty || 1));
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
    }
    db.reservations = [reservation, ...(db.reservations || [])];
    await writeDb(db);
    send(res, 200, { ok: true, reservation });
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
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const id = String(body.id || "");
    const row = (db.reservations || []).find((r) => String(r.id) === id);
    if (!row) return send(res, 404, { error: "Reservation not found" });
    const uid = gate.user.sub || gate.user.id;
    if (String(row.customer_id) !== String(uid) && String(gate.user.role) !== "admin") {
      return send(res, 403, { error: "Not allowed" });
    }
    row.status = "cancelled";
    row.cancelled_at = new Date().toISOString();
    const product = (db.products || []).find((p) => String(p.id) === String(row.product_id));
    if (product) product.stock_qty = Number(product.stock_qty || 0) + Number(row.qty || 1);
    await writeDb(db);
    send(res, 200, { ok: true, reservation: row });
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
    if (status !== "all") stores = stores.filter((s) => String(s.verification_status) === status);
    const storeRows = storesWithProducts({ ...db, stores }).map((store) => {
      const record = stores.find((item) => String(item.id) === String(store.id)) || {};
      return {
        ...store,
        owner_email: String(record.owner_email || ""),
        owner_phone: String(record.owner_phone || "")
      };
    });
    send(res, 200, { stores: storeRows });
  },
  "POST /api/admin/stores/verify": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const id = String(body.store_id || body.id || "");
    const store = (db.stores || []).find((s) => String(s.id) === id);
    if (!store) return send(res, 404, { error: "Store not found" });
    if (store.bank && store.payout_status !== "active") {
      try {
        await provisionStoreBankAccount(store, { bank: store.bank, email: store.owner_email, phone: store.phone }, gate.user);
      } catch (error) {
        store.payout_error = String(error.message || "Payout activation failed");
      }
    }
    store.verification_status = "verified";
    store.verified_at = new Date().toISOString();
    store.updated_at = new Date().toISOString();
    if (body.owner_user_id) store.owner_user_id = String(body.owner_user_id);
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store: publicStore(store) });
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
    store.rejected_at = new Date().toISOString();
    store.rejection_reason = String(body.reason || "Did not pass verification").trim();
    store.updated_at = new Date().toISOString();
    db.stores = upsertById(db.stores, store);
    await writeDb(db);
    send(res, 200, { ok: true, store });
  },
  "GET /api/stores/mine": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const uid = gate.user.sub || gate.user.id;
    const stores = (db.stores || []).filter((s) => String(s.owner_user_id) === String(uid) || String(gate.user.role) === "admin");
    send(res, 200, {
      stores: stores.map((s) => publicStore({
        ...s,
        products: (db.products || []).filter((p) => p.store_id === s.id)
      }))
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
      .filter((p) => String(p.store_id) === storeId)
      .map((p) => ({
        ...p,
        gross_inr: Math.round(Number(p.gross_paise || 0) / 100),
        net_inr: Math.round(Number(p.net_payable_paise || 0) / 100),
        commission_inr: Math.round(Number(p.commission_paise || 0) / 100)
      }));
    const summary = payouts.reduce((acc, p) => {
      acc.total_net_paise += Number(p.net_payable_paise || 0);
      if (p.status === "settled") acc.settled_paise += Number(p.net_payable_paise || 0);
      if (p.status === "on_hold" || p.status === "processing") acc.pending_paise += Number(p.net_payable_paise || 0);
      return acc;
    }, { total_net_paise: 0, settled_paise: 0, pending_paise: 0 });
    send(res, 200, {
      payouts,
      summary: {
        total_net_inr: Math.round(summary.total_net_paise / 100),
        settled_inr: Math.round(summary.settled_paise / 100),
        pending_inr: Math.round(summary.pending_paise / 100)
      }
    });
  },
  "GET /api/admin/payouts": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const payouts = (db.store_payouts || []).map((p) => {
      const store = (db.stores || []).find((s) => String(s.id) === String(p.store_id));
      return {
        ...p,
        store_name: store?.name || p.store_name || p.store_id,
        gross_inr: p.gross_inr ?? Math.round(Number(p.gross_paise || 0) / 100),
        commission_inr: p.commission_inr ?? Math.round(Number(p.commission_paise || 0) / 100),
        net_inr: p.net_inr ?? Math.round(Number(p.net_payable_paise || 0) / 100),
        account_number_masked: p.account_number_masked || store?.bank?.account_number_masked || "XXXX-XXXX-4921",
        bank_name: p.bank_name || store?.bank?.bank_name || "HDFC Bank Ltd",
        ifsc_code: p.ifsc_code || store?.bank?.ifsc_code || "HDFC0000128",
        beneficiary_name: p.beneficiary_name || store?.bank?.beneficiary_name || store?.owner_name || "Store Partner"
      };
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
        total_gross_inr: Math.round(summary.total_gross_paise / 100),
        platform_fee_inr: Math.round(summary.total_commission_paise / 100),
        store_payouts_inr: Math.round(summary.total_net_paise / 100),
        settled_inr: Math.round(summary.settled_net_paise / 100),
        active_stores_count: (db.stores || []).length,
        instant_route_active: true,
        commission_rate_percent: Number(env.storeCommissionBps || 1000) / 100,
        settlement_mode: env.payoutHoldHours > 0 ? `T+${env.payoutHoldHours}h` : "T+0 Instant (< 1s)"
      }
    });
  },
  "POST /api/payments/simulate-instant-split": async (req, res) => {
    const db = await readDb();
    const gate = requireAdmin(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const amountInr = Math.max(1, Number(body.amount_inr || body.amount || 2999));
    const includeDelivery = body.include_delivery !== false;
    const deliveryFeeInr = includeDelivery ? Math.round(Number(env.deliveryFeePaise || 4900) / 100) : 0;
    const deliveryFeePaise = deliveryFeeInr * 100;
    const grossPaise = Math.round(amountInr * 100);
    const totalOrderPaise = grossPaise + deliveryFeePaise;
    const totalOrderInr = amountInr + deliveryFeeInr;
    const storeId = String(body.store_id || (db.stores && db.stores[0] ? db.stores[0].id : "s1"));
    const store = (db.stores || []).find((s) => String(s.id) === storeId) || db.stores?.[0] || {
      id: storeId,
      name: "Store Partner",
      payout_account_ref: `acc_route_${storeId}`
    };

    const commissionBps = Number(env.storeCommissionBps || 1000); // 10%
    const commissionPaise = Math.round((grossPaise * commissionBps) / 10000);
    const netPayablePaise = grossPaise - commissionPaise;
    const now = new Date().toISOString();
    const orderId = `ORD-INSTANT-${Date.now()}`;
    const storeTransferId = `trf_rzp_${Date.now()}`;
    const delTransferId = `trf_rzp_del_${Date.now()}`;

    const storePayout = {
      id: `payout-${Date.now()}-${store.id}`,
      recipient_type: "store",
      store_id: store.id,
      store_name: store.name,
      order_id: orderId,
      customer_id: "usr-shopper-live",
      customer_name: body.customer_name || "Rahul Verma",
      payment_mode: body.payment_mode || "UPI (Instant Auto-Route)",
      vpa: body.vpa || "rahulverma@okhdfcbank",
      rrn: String(Math.floor(100000000000 + Math.random() * 900000000000)),
      gross_paise: grossPaise,
      commission_paise: commissionPaise,
      net_payable_paise: netPayablePaise,
      gross_inr: Math.round(grossPaise / 100),
      commission_inr: Math.round(commissionPaise / 100),
      net_inr: Math.round(netPayablePaise / 100),
      status: "settled",
      is_instant: true,
      settlement_speed: "< 1 second (Auto-Route)",
      razorpay_transfer_id: storeTransferId,
      razorpay_account_id: store.payout_account_ref || `acc_route_${store.id}`,
      bank_name: store.bank?.bank_name || "Linked Commercial Bank",
      account_number_masked: store.bank?.account_number_masked || "XXXX-XXXX-4921",
      ifsc_code: store.bank?.ifsc_code || "HDFC0000128",
      beneficiary_name: store.bank?.beneficiary_name || store.owner_name || store.name,
      settled_at: now,
      created_at: now,
      updated_at: now
    };

    const newPayouts = [storePayout];

    // Also record Delivery Partner instant payout if delivery included
    if (deliveryFeePaise > 0) {
      const delPartner = (db.delivery_partners && db.delivery_partners[0]) || {
        name: "Rapid Express Fleet",
        payout_account_ref: "acc_route_delivery_fleet",
        bank: { bank_name: "Kotak Mahindra Bank", account_number_masked: "XXXX-XXXX-8831", ifsc_code: "KKBK0000214", beneficiary_name: "Rapid Express Logistics Pvt Ltd" }
      };
      newPayouts.push({
        id: `del-payout-${Date.now()}`,
        recipient_type: "delivery_partner",
        store_id: "delivery_partner",
        store_name: delPartner.name || "Rapid Express Fleet (Delivery Partner)",
        order_id: orderId,
        customer_id: "usr-shopper-live",
        customer_name: body.customer_name || "Rahul Verma",
        payment_mode: body.payment_mode || "UPI (Instant Auto-Route)",
        vpa: body.vpa || "rahulverma@okhdfcbank",
        rrn: String(Math.floor(100000000000 + Math.random() * 900000000000)),
        gross_paise: deliveryFeePaise,
        commission_paise: 0,
        net_payable_paise: deliveryFeePaise,
        gross_inr: deliveryFeeInr,
        commission_inr: 0,
        net_inr: deliveryFeeInr,
        status: "settled",
        is_instant: true,
        settlement_speed: "< 1 second (Auto-Route)",
        razorpay_transfer_id: delTransferId,
        razorpay_account_id: delPartner.payout_account_ref || "acc_route_delivery_fleet",
        bank_name: delPartner.bank?.bank_name || "Kotak Mahindra Bank",
        account_number_masked: delPartner.bank?.account_number_masked || "XXXX-XXXX-8831",
        ifsc_code: delPartner.bank?.ifsc_code || "KKBK0000214",
        beneficiary_name: delPartner.bank?.beneficiary_name || "Rapid Express Logistics Pvt Ltd",
        settled_at: now,
        created_at: now,
        updated_at: now
      });
    }

    db.store_payouts = [...newPayouts, ...(db.store_payouts || [])];

    const simOrder = {
      id: orderId,
      customer_id: "usr-shopper-live",
      customer_name: body.customer_name || "Rahul Verma",
      order_type: "delivery",
      status: "paid",
      payment_status: "paid",
      payment_method: body.payment_mode || "Razorpay UPI",
      razorpay_order_id: `order_sim_${Date.now()}`,
      razorpay_payment_id: `pay_sim_${Date.now()}`,
      totals: {
        subtotalPaise: grossPaise,
        platformFeePaise: commissionPaise,
        deliveryFeePaise: deliveryFeePaise,
        taxPaise: 0,
        totalPaise: totalOrderPaise
      },
      payout_splits: [{
        store_id: store.id,
        gross_paise: grossPaise,
        commission_paise: commissionPaise,
        net_payable_paise: netPayablePaise
      }],
      delivery_payout: deliveryFeePaise > 0 ? {
        account: "acc_route_delivery_fleet",
        amount_inr: deliveryFeeInr
      } : null,
      items: [{
        store_id: store.id,
        store_name: store.name,
        name: body.item_name || "Store Item Purchase",
        qty: 1,
        line_total_paise: grossPaise
      }],
      created_at: now,
      paid_at: now
    };
    db.orders = [simOrder, ...(db.orders || [])];

    await writeDb(db);
    send(res, 200, {
      ok: true,
      message: "Customer payment captured: Platform fee retained, store net payout transferred, and delivery fee routed to delivery partner in < 1 second",
      order_id: orderId,
      split: {
        total_customer_paid_inr: totalOrderInr,
        item_subtotal_inr: Math.round(grossPaise / 100),
        platform_fee_inr: Math.round(commissionPaise / 100),
        platform_fee_percent: commissionBps / 100,
        store_payout_inr: Math.round(netPayablePaise / 100),
        store_name: store.name,
        delivery_fee_inr: deliveryFeeInr,
        delivery_partner: "Rapid Express Hyperlocal Fleet",
        route_status: "3-Way Instant Auto-Split Settled (< 1s)"
      },
      store_payout: storePayout,
      delivery_payout: newPayouts[1] || null
    });
    return;
  },
  "POST /api/images/process": async (req, res) => {
    const body = await readBody(req);
    const dataUrl = body.data_url || body.dataUrl;
    if (!dataUrl) return send(res, 400, { error: "data_url is required" });
    try {
      const parsed = parseDataUrl(dataUrl);
      if (!parsed) return send(res, 400, { error: "Invalid image data" });
      const processed = await defaultImageService.processProductImage(parsed.buffer, {
        removeBg: Boolean(body.remove_bg || body.removeBg),
        enhance: Boolean(body.enhance),
        backdrop: body.backdrop || "white"
      });
      const processedDataUrl = `data:${processed.mime};base64,${processed.buffer.toString("base64")}`;
      send(res, 200, {
        ok: true,
        data_url: processedDataUrl,
        mime: processed.mime,
        provider: processed.provider,
        status: processed.status
      });
    } catch (error) {
      send(res, 400, { error: error.message || "Processing failed" });
    }
  },
  "POST /api/uploads": async (req, res) => {
    const db = await readDb();
    const gate = requireAuth(req, db);
    if (gate.error) return send(res, gate.status, { error: gate.error });
    const body = await readBody(req);
    const storeId = String(body.store_id || body.storeId || "general");
    const role = String(gate.user.role || "");
    if (role !== "admin" && !storeOwnedBy(db, storeId, gate.user.sub || gate.user.id) && storeId !== "general") {
      return send(res, 403, { error: "Cannot upload for this store" });
    }
    try {
      const saved = saveUpload(ROOT, {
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
    const orders = (db.orders || []).map((order) => publicOrder(db, order));
    send(res, 200, { orders });
  },

  // =========================================================================
  // SHIPROCKET LOGISTICS & DELIVERY INTEGRATION
  // =========================================================================
  "GET /api/shiprocket/status": async (_req, res) => {
    send(res, 200, {
      ok: true,
      sandbox: shiprocket.isSandbox(),
      provider: "Shiprocket",
      pickup_location: process.env.SHIPROCKET_PICKUP_LOCATION || "Primary",
      wallet_balance_inr: shiprocket.isSandbox() ? 1500.00 : "Connected",
      mode: shiprocket.isSandbox() ? "Smart Sandbox (Instant Testing)" : "Live Production",
      active_couriers: ["Shadowfax Hyperlocal", "Delhivery Express Surface", "Blue Dart Air", "DTDC Surface"]
    });
  },

  "POST /api/shiprocket/serviceability": async (req, res) => {
    try {
      const body = await readBody(req);
      const result = await shiprocket.checkServiceability(body);
      send(res, 200, result);
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "POST /api/shiprocket/create-shipment": async (req, res) => {
    try {
      const body = await readBody(req);
      const orderId = String(body.order_id || "");
      if (!orderId) return send(res, 400, { error: "order_id is required" });
      const speedTier = body.speed_tier || "zepto_flash";

      const db = await readDb();
      let order = (db.orders || []).find((o) => String(o.id) === orderId || String(o.order_id) === orderId);

      // If order not found, create a placeholder order for testing
      if (!order) {
        order = {
          id: orderId,
          customer_name: body.customer_name || "MallMaze Shopper",
          customer_phone: body.customer_phone || "9876543210",
          total_inr: Number(body.amount_inr || 499),
          payment_status: "paid",
          delivery: {
            name: body.customer_name || "MallMaze Shopper",
            address: body.address || "14th Main, HSR Layout, Sector 4",
            city: body.city || "Bengaluru",
            state: "Karnataka",
            pincode: body.pincode || "560102",
            phone: body.customer_phone || "9876543210"
          },
          items: [{ name: "MallMaze Retail Order", qty: 1, price: 499 }]
        };
        db.orders = [order, ...(db.orders || [])];
      }

      // Step A: Create order in Shiprocket with speed tier
      // Resolve shop pickup address - PICKUP = Shop address, DELIVERY = Customer address
      const storeId = String(order.store_id || body.store_id || "");
      const shopRecord = storeId ? (db.stores || []).find(s => String(s.id) === storeId) : null;
      const storeInfo = {
        pickup_location: shopRecord?.shiprocket_pickup_name || process.env.SHIPROCKET_PICKUP_LOCATION || "Primary",
        store_name: shopRecord?.name || "MallMaze Store",
        store_address: shopRecord?.address || shopRecord?.location || "",
        store_city: shopRecord?.city || "",
        store_pincode: shopRecord?.pincode || "",
        store_phone: shopRecord?.phone || ""
      };
      // IMPORTANT: order.delivery = customer delivery address (where courier DELIVERS TO)
      // storeInfo.pickup_location = where courier PICKS UP FROM (the shop)
      const created = await shiprocket.createOrder(order, storeInfo, speedTier);

      // Step B: Assign courier & generate AWB
      const courierId = body.courier_id || (created.courier_company_id || 12);
      const awbRes = await shiprocket.assignAwb({
        shipment_id: created.shipment_id,
        courier_id: courierId,
        speed_tier: speedTier
      });

      // Update order state with Speed Tier & Live Rider info
      const awbCode = created.awb_code || awbRes.awb_code;
      const courierName = created.courier_name || awbRes.courier_name;
      const shiprocketData = {
        pickup_store: storeInfo,
        assigned: true,
        sandbox: created.sandbox,
        speed_tier: created.speed_tier || speedTier,
        speed_tier_name: created.speed_tier_name,
        eta: created.speed_tier_eta,
        eta_seconds: created.eta_seconds,
        rider: created.rider,
        shiprocket_order_id: created.shiprocket_order_id,
        shipment_id: created.shipment_id,
        awb_code: awbCode,
        courier_name: courierName,
        routing_code: awbRes.routing_code,
        status: created.status || "pickup_scheduled",
        label_url: `/api/shiprocket/label?order_id=${encodeURIComponent(order.id)}&shipment_id=${created.shipment_id}&awb=${awbCode}&speed_tier=${speedTier}`,
        dispatched_at: new Date().toISOString()
      };

      order.shiprocket = shiprocketData;
      order.status = "out_for_delivery";
      await writeDb(db);

      send(res, 200, {
        ok: true,
        message: `Shiprocket dispatch active (${shiprocketData.speed_tier_name})`,
        order_id: order.id,
        shiprocket: shiprocketData
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "GET /api/shiprocket/label": async (_req, res, parsed) => {
    try {
      const db = await readDb();
      const orderId = parsed.searchParams.get("order_id") || "";
      const shipmentId = parsed.searchParams.get("shipment_id") || "";
      const awb = parsed.searchParams.get("awb") || "";

      let order = (db.orders || []).find((o) => String(o.id) === orderId);
      if (!order) {
        order = {
          id: orderId || "ORD-TEST-101",
          customer_name: "Rahul Verma",
          delivery: {
            name: "Rahul Verma",
            address: "Flat 304, Green Glen Towers, Bellandur Outer Ring Road",
            city: "Bengaluru",
            pincode: "560103",
            phone: "9876543210"
          },
          total_inr: 799,
          items: [{ name: "Premium Casual Cotton Shirt", qty: 1 }]
        };
      }

      const courierName = order.shiprocket?.courier_name || "Delhivery Surface Express";
      const awbCode = awb || order.shiprocket?.awb_code || `SR${shipmentId || "892019401"}`;

      const speedTier = parsed.searchParams.get("speed_tier") || order.shiprocket?.speed_tier || "zepto_flash";
      const storeId = String(order.store_id || (order.items && order.items[0]?.store_id) || "");
      const shopRecord = (db.stores || []).find(s => String(s.id) === storeId) || order.shiprocket?.pickup_store || {};
      const html = shiprocket.generatePrintableLabelHtml({
        order,
        store: shopRecord,
        shipment_id: shipmentId,
        awb_code: awbCode,
        courier_name: courierName,
        speed_tier: speedTier
      });

      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8"
      });
      res.end(html);
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "GET /api/shiprocket/track": async (_req, res, parsed) => {
    try {
      const awb = parsed.searchParams.get("awb") || parsed.searchParams.get("order_id") || "SR9821804291";
      const speedTier = parsed.searchParams.get("speed_tier") || "zepto_flash";
      const tracking = await shiprocket.trackShipment(awb, speedTier);
      send(res, 200, tracking);
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  // =========================================================================
  // STORE SELF-DELIVERY & LIVE GPS SECOND-BY-SECOND TRACKING (SWIGGY/ZOMATO STYLE)
  // =========================================================================
  "POST /api/delivery/self-assign": async (req, res) => {
    try {
      const body = await readBody(req);
      const orderId = String(body.order_id || "").replace("#", "");
      if (!orderId) return send(res, 400, { error: "order_id is required" });

      const db = await readDb();
      let order = (db.orders || []).find((o) => String(o.id).replace("#", "") === orderId || String(o.order_id) === orderId);

      const runnerName = body.runner_name || "Store Owner (Self-Delivery)";
      const runnerPhone = body.runner_phone || "+91 98201 44102";
      const deliveryFeeInr = Number(body.delivery_fee || 49);

      if (!order) {
        order = {
          id: orderId,
          customer_name: body.customer_name || "MallMaze Customer",
          total_inr: 499,
          payment_status: "paid",
          delivery: {
            name: body.customer_name || "MallMaze Customer",
            address: "14th Cross, Indiranagar, 100ft Road",
            city: "Bengaluru",
            pincode: "560038"
          }
        };
        db.orders = [order, ...(db.orders || [])];
      }

      // Generate random 4-digit OTP for secure customer handoff
      const deliveryOtp = String(Math.floor(1000 + Math.random() * 9000));
      const selfAwb = `MM-SELF-${Math.floor(100000 + Math.random() * 900000)}`;

      // Generate realistic second-by-second street GPS path
      const routePath = shiprocket.generateLiveRouteCoordinates(12.9716, 77.5946, 12.9785, 77.6080, 60);

      const shiprocketData = {
        assigned: true,
        delivery_mode: "self_store",
        speed_tier: "zepto_flash",
        speed_tier_name: "🛵 Store Self-Delivery (5–15 Mins)",
        eta: "5–15 Minutes",
        eta_seconds: 300,
        awb_code: selfAwb,
        courier_name: "Store Merchant Runner",
        status: "rider_out_for_delivery",
        store_earned_delivery_fee: deliveryFeeInr,
        delivery_otp: deliveryOtp,
        rider: {
          name: runnerName,
          phone: runnerPhone,
          vehicle: body.runner_vehicle || "Personal Two-Wheeler / EV",
          rating: "5.0 ★ (Store Direct)"
        },
        route_path: routePath,
        dispatched_at: new Date().toISOString()
      };

      order.shiprocket = shiprocketData;
      order.status = "out_for_delivery";
      await writeDb(db);

      send(res, 200, {
        ok: true,
        message: `Self-delivery active! Store keeps 100% of delivery fee (+₹${deliveryFeeInr})`,
        order_id: order.id,
        shiprocket: shiprocketData
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "GET /api/delivery/live-tracking": async (_req, res, parsed) => {
    try {
      const orderId = String(parsed.searchParams.get("order_id") || "ORD-LIVE-101").replace("#", "");
      const db = await readDb();
      const order = (db.orders || []).find((o) => String(o.id).replace("#", "") === orderId);

      const sr = order?.shiprocket || {};
      const isSelf = sr.delivery_mode === "self_store";
      const runner = sr.rider || {
        name: isSelf ? "Store Owner (Self-Delivery)" : "Vikram Sharma (Shiprocket Quick)",
        phone: "+91 98201 44102",
        vehicle: isSelf ? "Personal Two-Wheeler (Self-Delivery)" : "Ather 450X EV (KA-03-EM-8819)",
        rating: "4.9 ★"
      };

      const startLat = 12.9716;
      const startLng = 77.5946;
      const endLat = 12.9785;
      const endLng = 77.6080;

      const path = shiprocket.generateLiveRouteCoordinates(startLat, startLng, endLat, endLng, 60);

      send(res, 200, {
        ok: true,
        order_id: orderId,
        status: order?.status || "out_for_delivery",
        delivery_mode: sr.delivery_mode || "shiprocket_courier",
        is_self_delivery: isSelf,
        store_earned_delivery_fee: sr.store_earned_delivery_fee || 49,
        delivery_otp: sr.delivery_otp || "4892",
        awb_code: sr.awb_code || "SR-LIVE-882194",
        courier_name: sr.courier_name || (isSelf ? "Store Merchant Direct" : "Shiprocket Quick"),
        eta_seconds: 280,
        distance_km: 1.35,
        rider: runner,
        store_location: {
          name: "MallMaze Merchant Store",
          lat: startLat,
          lng: startLng,
          address: "Central Market, Ground Floor"
        },
        customer_location: {
          name: order?.customer_name || "Customer Destination",
          lat: endLat,
          lng: endLng,
          address: order?.delivery?.address || "14th Cross, Indiranagar, 100ft Road"
        },
        route_path: path
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },


  // Set Shiprocket pickup location for a specific store (store owner registers their shop address)
  // Automatically register a store's pickup address in Shiprocket
  // Called when a shop onboards - NO platform owner address involved
  "POST /api/shiprocket/register-store-pickup": async (req, res) => {
    try {
      const body = await readBody(req);
      const storeId = String(body.store_id || "").trim();
      if (!storeId) return send(res, 400, { error: "store_id is required" });

      const db = await readDb();
      const store = (db.stores || []).find(s => String(s.id) === storeId);
      if (!store) return send(res, 404, { error: `Store ${storeId} not found` });

      // Use shop name directly as pickup location name in Shiprocket
      const pickupName = (store.name || storeId).replace(/[^a-zA-Z0-9 _-]/g, "").trim().substring(0, 40);

      // Only register in Shiprocket if live mode
      if (!shiprocket.isSandbox()) {
        const token = await shiprocket.getAuthToken();
        const regRes = await new Promise((resolve) => {
          const payload = JSON.stringify({
            pickup_location: pickupName,
            name: store.owner_name || store.name || "Store Owner",
            email: store.email || "store@mallmaze.in",
            phone: String(store.phone || "9000000000").replace(/\D/g, "").slice(-10),
            address: store.address || store.location || body.address || "",
            address_2: store.address2 || "",
            city: store.city || body.city || "",
            state: store.state || body.state || "Telangana",
            country: "India",
            pin_code: String(store.pincode || body.pincode || "500001")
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
            return send(res, 400, { ok: false, error: "Shiprocket pickup registration failed", detail: regRes.body });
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
        pickup_address: store.address || store.location || "",
        note: "Your address is NOT involved. Courier picks up from this shop directly."
      });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  // Legacy alias � kept for backward compat
  "POST /api/shiprocket/set-store-pickup": async (req, res) => {
    try {
      const body = await readBody(req);
      const storeId = String(body.store_id || "").trim();
      const pickupName = String(body.pickup_location_name || "").trim();
      if (!storeId) return send(res, 400, { error: "store_id is required" });
      if (!pickupName) return send(res, 400, { error: "pickup_location_name is required" });
      const db = await readDb();
      const store = (db.stores || []).find(s => String(s.id) === storeId);
      if (!store) return send(res, 404, { error: `Store ${storeId} not found` });
      store.shiprocket_pickup_name = pickupName;
      store.updated_at = new Date().toISOString();
      await writeDb(db);
      send(res, 200, { ok: true, pickup_location: pickupName, store_name: store.name });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
  },

  "POST /api/shiprocket/webhook": async (req, res) => {
    try {
      const body = await readBody(req);
      const db = await readDb();
      const orderId = body.order_id || body.current_status_id || "";
      const order = (db.orders || []).find((o) => String(o.id) === String(orderId));
      if (order && order.shiprocket) {
        order.shiprocket.status = body.current_status || order.shiprocket.status;
        await writeDb(db);
      }
      send(res, 200, { ok: true, received: true });
    } catch (err) {
      send(res, 200, { ok: true, error: err.message });
    }
  },
};

const server = http.createServer(async (req, res) => {
  res._reqOrigin = req.headers.origin || "";
  res._reqHost = req.headers.host || "";
  res._authCookiePresent = Boolean(readAuthCookie(req));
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
    await route(req, res, parsed);
  } catch (error) {
    send(res, 500, { error: error.message || "Server error" });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`MallMaze app listening on http://localhost:${PORT}`));
}
module.exports = server;



