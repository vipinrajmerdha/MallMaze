"use strict";

const https = require("https");

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

// In-memory cache for Shiprocket Auth Token
let cachedToken = null;
let tokenExpiresAt = 0;
let connectionStatusCache = null;
const CONNECTION_STATUS_CACHE_MS = 5 * 60 * 1000;

function isSandbox() {
  const email = (process.env.SHIPROCKET_EMAIL || "").trim();
  const pass = (process.env.SHIPROCKET_PASSWORD || "").trim();
  const forceSandbox = (process.env.SHIPROCKET_SANDBOX || "true").toLowerCase() === "true";
  return forceSandbox || !email || !pass;
}

function httpsRequest(options, postData) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, body: parsed });
        } catch (e) {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });
    req.on("error", (err) => reject(err));
    req.setTimeout(15000, () => req.destroy(new Error("Shiprocket request timed out.")));
    if (postData) {
      req.write(typeof postData === "string" ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

/**
 * Get valid Shiprocket Bearer Token (auto-cached for 9 days)
 */
async function getAuthToken() {
  if (isSandbox()) {
    return "sr_sandbox_token_mallmaze_verified";
  }

  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt) {
    return cachedToken;
  }

  const email = process.env.SHIPROCKET_EMAIL;
  const password = process.env.SHIPROCKET_PASSWORD;

  const res = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/auth/login",
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    }
  }, { email, password });

  if (res.status === 200 && res.body && res.body.token) {
    cachedToken = res.body.token;
    tokenExpiresAt = now + (8 * 24 * 60 * 60 * 1000);
    return cachedToken;
  }

  throw new Error(res.body?.message || "Failed to authenticate with Shiprocket API");
}

/** Verify credentials with a read-only Shiprocket API call. */
async function verifyConnection() {
  const now = Date.now();
  if (connectionStatusCache && now - connectionStatusCache.checkedAt < CONNECTION_STATUS_CACHE_MS) {
    return connectionStatusCache;
  }

  if (isSandbox()) {
    connectionStatusCache = {
      verified: false,
      checkedAt: now,
      error: "Shiprocket production credentials are not enabled."
    };
    return connectionStatusCache;
  }

  try {
    const token = await getAuthToken();
    const response = await httpsRequest({
      hostname: "apiv2.shiprocket.in",
      path: "/v1/external/courier/courierListWithCounts",
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status !== 200) {
      const error = response.status === 401 || response.status === 403
        ? "Shiprocket rejected the configured credentials. Check the Shiprocket login email and password in Render."
        : `Shiprocket API returned HTTP ${Number(response.status) || 0} during the connection check.`;
      connectionStatusCache = { verified: false, checkedAt: now, error };
      return connectionStatusCache;
    }
    connectionStatusCache = { verified: true, checkedAt: now, error: "" };
    return connectionStatusCache;
  } catch (error) {
    const message = String(error?.message || "");
    const readableError = /invalid email and password/i.test(message)
      ? "Shiprocket rejected the configured credentials. Check the Shiprocket login email and password in Render."
      : /timed out/i.test(message)
        ? "Shiprocket did not respond before the connection check timed out."
        : "MallMaze could not reach Shiprocket. Check the provider status and try again.";
    connectionStatusCache = { verified: false, checkedAt: now, error: readableError };
    return connectionStatusCache;
  }
}

/**
 * 4 MULTI-TIER DELIVERY SPEED PROFILES (Zepto 5-min to Amazon 3-days)
 */
const DELIVERY_TIERS = {
  self_store: {
    id: "self_store",
    name: "🛵 Store Self-Delivery (Earn 100% Delivery Fee)",
    short_name: "Store Self-Delivery",
    provider: "Store Merchant Runner (Direct)",
    eta: "5–20 Minutes",
    eta_seconds: 420,
    rate_inr: 49.00,
    courier_id: 999,
    badge: "🛵 Self-Delivery (+₹49 Store Profit)",
    description: "Shopkeeper or staff delivers in free time. 100% customer delivery fee kept by store!"
  },
  zepto_flash: {
    id: "zepto_flash",
    name: "⚡ Zepto Flash Delivery (5–15 Mins)",
    short_name: "Zepto 5-Min Flash",
    provider: "Shiprocket Quick (Hyperlocal Rider)",
    eta: "5–15 Minutes",
    eta_seconds: 480,
    rate_inr: 29.00,
    courier_id: 101,
    badge: "5-Min Flash",
    description: "Instant store floor runner & dedicated EV rider direct to your doorstep."
  },
  rapid_hyperlocal: {
    id: "rapid_hyperlocal",
    name: "🚀 45-Min Express Local (Shadowfax / Dunzo)",
    short_name: "45-Min Express",
    provider: "Shadowfax Hyperlocal",
    eta: "30–45 Minutes",
    eta_seconds: 2400,
    rate_inr: 39.00,
    courier_id: 12,
    badge: "45-Min Rapid",
    description: "Direct city courier for delivery within 10 km from store."
  },
  amazon_prime: {
    id: "amazon_prime",
    name: "📦 Next-Day Air Express (Amazon Prime Speed)",
    short_name: "Next-Day Air",
    provider: "Blue Dart Express Air",
    eta: "Next Day by 1 PM",
    eta_seconds: 86400,
    rate_inr: 75.00,
    courier_id: 24,
    badge: "Prime Next-Day",
    description: "Priority air dispatch across state & metropolitan hubs."
  },
  standard_surface: {
    id: "standard_surface",
    name: "🚚 Standard Domestic (Amazon Speed: 2–3 Days)",
    short_name: "Standard 2–3 Days",
    provider: "Delhivery Surface / DTDC",
    eta: "2–3 Days",
    eta_seconds: 172800,
    rate_inr: 45.00,
    courier_id: 31,
    badge: "Standard 2–3 Days",
    description: "Reliable surface courier connecting all 29,000+ Indian pincodes."
  }
};

/**
 * Check courier serviceability with 4 Speed Tiers
 */
async function checkServiceability({ pickup_postcode, delivery_postcode, weight = 0.5, cod = 0, declared_value = 0 }) {
  const pickup = String(pickup_postcode || "").trim();
  const delivery = String(delivery_postcode || "").trim();
  const parcelWeight = Number(weight);
  const codValue = Number(cod) ? 1 : 0;
  const orderValue = Math.max(0, Number(declared_value) || 0);
  if (!/^[1-9]\d{5}$/.test(pickup) || !/^[1-9]\d{5}$/.test(delivery)) {
    throw new Error("Valid 6-digit pickup and delivery PIN codes are required to check courier availability.");
  }
  if (!Number.isFinite(parcelWeight) || parcelWeight <= 0 || parcelWeight > 1000) {
    throw new Error("Parcel weight must be greater than zero and no more than 1000 kg.");
  }

  if (isSandbox()) {
    const samePrefix = pickup.slice(0, 3) === delivery.slice(0, 3);
    return {
      ok: true,
      sandbox: true,
      simulated: true,
      pickup_postcode: pickup,
      delivery_postcode: delivery,
      tiers: [
        { ...DELIVERY_TIERS.zepto_flash, available: samePrefix },
        { ...DELIVERY_TIERS.rapid_hyperlocal, available: samePrefix },
        { ...DELIVERY_TIERS.amazon_prime, available: true },
        { ...DELIVERY_TIERS.standard_surface, available: true }
      ],
      recommended_tier: samePrefix ? "zepto_flash" : "standard_surface"
    };
  }

  const token = await getAuthToken();
  const query = new URLSearchParams({
    pickup_postcode: pickup,
    delivery_postcode: delivery,
    weight: String(parcelWeight),
    cod: String(codValue),
    ...(orderValue > 0 ? { declared_value: String(orderValue) } : {})
  });
  const response = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: `/v1/external/courier/serviceability/?${query.toString()}`,
    method: "GET",
    headers: { Authorization: `Bearer ${token}` }
  });
  const couriers = response.body?.data?.available_courier_companies;
  if (response.status !== 200 || !Array.isArray(couriers)) {
    const error = new Error("Shiprocket could not verify courier availability for these PIN codes.");
    error.providerStatus = response.status;
    throw error;
  }
  const normalizedCouriers = couriers.map((courier) => ({
    courier_company_id: Number(courier.courier_company_id || courier.id || 0),
    courier_name: String(courier.courier_name || "Courier"),
    rate_inr: Number(courier.freight_charge || courier.rate || 0),
    estimated_delivery: String(courier.etd || courier.estimated_delivery_days || ""),
    cod_available: Boolean(Number(courier.cod || 0)),
    realtime_tracking: String(courier.realtime_tracking || "")
  })).filter((courier) => courier.courier_company_id > 0);
  const recommendedId = Number(response.body?.data?.recommended_courier_company_id || 0);
  const recommended = normalizedCouriers.find((courier) => courier.courier_company_id === recommendedId)
    || [...normalizedCouriers].sort((a, b) => a.rate_inr - b.rate_inr)[0]
    || null;
  return {
    ok: true,
    sandbox: false,
    simulated: false,
    pickup_postcode: pickup,
    delivery_postcode: delivery,
    couriers: normalizedCouriers,
    recommended_courier_company_id: recommended?.courier_company_id || null
  };
}

/**
 * Create Shiprocket Order with Speed Tier Specification
 */
async function createOrder(order, store = {}, speedTierKey = "zepto_flash") {
  const tier = DELIVERY_TIERS[speedTierKey] || DELIVERY_TIERS.zepto_flash;
  const pickupLocation = store.pickup_location || process.env.SHIPROCKET_PICKUP_LOCATION || "Primary";
  const customerName = String(order.customer_name || order.delivery?.name || order.customer?.name || "").trim();
  const customerPhone = String(order.customer_phone || order.delivery?.phone || "").replace(/\D/g, "").slice(-10);
  const address = order.delivery?.address || order.shipping_address || "";
  const city = order.delivery?.city || "";
  const state = order.delivery?.state || "";
  const pincode = String(order.delivery?.pincode || order.delivery?.postal_code || "");
  const subTotal = Number(order.totals?.subtotalPaise || 0) / 100;

  if (!customerName || !/^\d{10}$/.test(customerPhone) || !address || !city || !state || !/^[1-9][0-9]{5}$/.test(pincode)) {
    throw new Error("Complete recipient name, mobile, street address, city, state, and PIN code before booking delivery.");
  }

  const orderItems = (order.items || []).map((it, idx) => ({
    name: it.title || it.name || `MallMaze Item ${idx + 1}`,
    sku: it.sku || `SKU-${it.product_id || it.id || idx + 1}`,
    units: Number(it.qty || it.quantity || 1),
    selling_price: String(Number(it.unit_amount_paise || 0) / 100)
  }));

  if (!orderItems.length || orderItems.some((item) => !item.name || !item.units || Number(item.selling_price) <= 0)) {
    throw new Error("Shiprocket booking requires valid product lines from this order.");
  }

  // Realistic mock rider fleet for Zepto/Quick deliveries
  const mockRiders = [
    { name: "Vikram Sharma", phone: "+91 98201 44102", vehicle: "Ather 450X (KA-03-EM-8819)", rating: "4.9 ★ (1,420 trips)" },
    { name: "Kiran Gowda", phone: "+91 98450 11928", vehicle: "Ola S1 Pro (KA-04-JJ-3910)", rating: "4.8 ★ (890 trips)" },
    { name: "Deepak Yadav", phone: "+91 99160 38291", vehicle: "Hero Electric (KA-01-EQ-5520)", rating: "4.9 ★ (2,100 trips)" }
  ];
  const assignedRider = mockRiders[Math.floor(Math.random() * mockRiders.length)];

  if (isSandbox()) {
    const srOrderId = 9840000 + Math.floor(Math.random() * 90000);
    const shipmentId = 4820000 + Math.floor(Math.random() * 90000);
    const awbSuffix = Math.floor(1000000000 + Math.random() * 9000000000);
    const awbCode = speedTierKey === "zepto_flash" ? `ZF-${awbSuffix.toString().slice(0, 8)}` : `SR${awbSuffix}`;

    return {
      ok: true,
      sandbox: true,
      order_id: String(order.id).replace("#", ""),
      speed_tier: tier.id,
      speed_tier_name: tier.name,
      speed_tier_eta: tier.eta,
      eta_seconds: tier.eta_seconds,
      rate_inr: tier.rate_inr,
      shiprocket_order_id: srOrderId,
      shipment_id: shipmentId,
      awb_code: awbCode,
      courier_name: tier.provider,
      rider: speedTierKey === "zepto_flash" || speedTierKey === "rapid_hyperlocal" ? assignedRider : null,
      status: speedTierKey === "zepto_flash" ? "rider_allocated_en_route" : "pickup_scheduled",
      pickup_location: pickupLocation,
      dispatched_at: new Date().toISOString()
    };
  }

  // Live Shiprocket API Call
  const token = await getAuthToken();
  const res = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/orders/create/adhoc",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    }
  }, {
    order_id: String(order.id).replace("#", ""),
    order_date: new Date().toISOString().slice(0, 19).replace("T", " "),
    pickup_location: pickupLocation,
    billing_customer_name: customerName.split(" ")[0] || customerName,
    billing_last_name: customerName.split(" ").slice(1).join(" ") || ".",
    billing_address: address,
    billing_city: city,
    billing_pincode: pincode,
    billing_state: state,
    billing_country: "India",
    billing_phone: customerPhone,
    billing_email: order.customer_email || order.delivery?.email || "",
    shipping_is_billing: 1,
    order_items: orderItems,
    payment_method: order.payment_method === "cod" ? "COD" : "Prepaid",
    sub_total: subTotal,
    weight: 0.5,
    length: 10,
    breadth: 10,
    height: 5
  });

  const responseData = res.body?.data || res.body || {};
  const shipment = Array.isArray(responseData.shipments) ? responseData.shipments[0] : null;
  const shipmentId = responseData.shipment_id || shipment?.id || shipment?.shipment_id;
  if (![200, 201].includes(res.status) || !shipmentId) {
    const error = new Error("Shiprocket did not return a shipment ID for this order.");
    error.providerStatus = res.status;
    throw error;
  }
  return {
    ok: true,
    sandbox: false,
    order_id: String(order.id).replace("#", ""),
    shiprocket_order_id: responseData.order_id || responseData.id || "",
    shipment_id: shipmentId,
    speed_tier: tier.id,
    speed_tier_name: tier.name,
    speed_tier_eta: tier.eta,
    eta_seconds: tier.eta_seconds,
    status: responseData.status || "order_created"
  };
}

async function requestPickup({ shipment_id }) {
  if (!shipment_id || !Number.isFinite(Number(shipment_id))) {
    throw new Error("A valid Shiprocket shipment ID is required to schedule pickup.");
  }
  if (isSandbox()) return { ok: true, sandbox: true, pickup_status: "sandbox_pickup_scheduled" };
  const token = await getAuthToken();
  const response = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/courier/generate/pickup",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    }
  }, { shipment_id: [Number(shipment_id)] });
  if (![200, 201].includes(response.status) || ![1, "1"].includes(response.body?.pickup_status)) {
    throw new Error("Shiprocket could not schedule a pickup for this shipment.");
  }
  return { ok: true, sandbox: false, pickup_status: response.body?.pickup_status || "pickup_requested" };
}

async function generateManifest({ shipment_id }) {
  if (!shipment_id || !Number.isFinite(Number(shipment_id))) {
    throw new Error("A valid Shiprocket shipment ID is required to generate a manifest.");
  }
  if (isSandbox()) return { ok: true, sandbox: true, manifest_url: "" };
  const token = await getAuthToken();
  const response = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/manifests/generate",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    }
  }, { shipment_id: [Number(shipment_id)] });
  const manifestUrl = String(response.body?.manifest_url || response.body?.data?.manifest_url || "").trim();
  if (![200, 201].includes(response.status) || !manifestUrl) {
    throw new Error("Shiprocket could not generate a manifest for this shipment.");
  }
  return { ok: true, sandbox: false, manifest_url: manifestUrl };
}

async function generateLabel({ shipment_id }) {
  if (!shipment_id || !Number.isFinite(Number(shipment_id))) {
    throw new Error("A valid Shiprocket shipment ID is required to generate a label.");
  }
  if (isSandbox()) return { ok: true, sandbox: true, label_url: "" };
  const token = await getAuthToken();
  const response = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/courier/generate/label",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    }
  }, { shipment_id: [Number(shipment_id)] });
  const labelUrl = String(response.body?.label_url || response.body?.data?.label_url || "").trim();
  if (![200, 201].includes(response.status) || !labelUrl) {
    throw new Error("Shiprocket could not generate a shipping label for this shipment.");
  }
  return { ok: true, sandbox: false, label_url: labelUrl };
}

/**
 * Assign Courier & Generate AWB
 */
async function assignAwb({ shipment_id, courier_id, speed_tier = "zepto_flash" }) {
  const tier = DELIVERY_TIERS[speed_tier] || DELIVERY_TIERS.zepto_flash;
  if (isSandbox()) {
    const awbSuffix = Math.floor(1000000000 + Math.random() * 9000000000);
    return {
      ok: true,
      sandbox: true,
      shipment_id: Number(shipment_id),
      awb_code: `SR${awbSuffix}`,
      speed_tier: tier.id,
      courier_name: tier.provider,
      eta: tier.eta,
      label_ready: true
    };
  }

  if (!shipment_id || !Number.isFinite(Number(shipment_id))) {
    throw new Error("A valid Shiprocket shipment ID is required to assign a courier.");
  }
  const token = await getAuthToken();
  const response = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: "/v1/external/courier/assign/awb",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    }
  }, {
    shipment_id: Number(shipment_id),
    ...(courier_id ? { courier_id: Number(courier_id) } : {})
  });
  const data = response.body?.response?.data || response.body?.data || response.body || {};
  const awbCode = String(data.awb_code || "").trim();
  if (![200, 201].includes(response.status) || !awbCode) {
    throw new Error("Shiprocket could not assign a courier to this shipment.");
  }
  return {
    ok: true,
    sandbox: false,
    shipment_id: Number(data.shipment_id || shipment_id),
    awb_code: awbCode,
    speed_tier: tier.id,
    courier_name: data.courier_name || data.courier_company_name || "",
    courier_company_id: data.courier_company_id || 0,
    assigned_at: data.assigned_date_time?.date || new Date().toISOString()
  };
}

/**
 * Generate Printable Thermal Shipping Label (4x6 format with Speed Stamp)
 */
function generatePrintableLabelHtml({ order, store = {}, shipment_id, awb_code, courier_name, speed_tier }) {
  const tier = DELIVERY_TIERS[speed_tier] || DELIVERY_TIERS.zepto_flash;
  const storeName = escapeHtml(store.name || order.store_name || "Store");
  const storeAddress = escapeHtml(store.address_line || store.address || "");
  const storeCity = escapeHtml(store.city || "");
  const storeState = escapeHtml(store.state || "");
  const storePincode = escapeHtml(store.postal_code || store.pincode || "");
  const storePhone = escapeHtml(store.phone || "");
  const customerName = escapeHtml(order.customer_name || order.delivery?.name || "");
  const address = escapeHtml(order.delivery?.address || "");
  const city = escapeHtml(order.delivery?.city || "");
  const pincode = escapeHtml(order.delivery?.pincode || "");
  const phone = escapeHtml(order.customer_phone || order.delivery?.phone || "");
  const awb = escapeHtml(awb_code || shipment_id || "");
  const courier = escapeHtml(String(courier_name || tier.provider).toUpperCase());
  const orderId = escapeHtml(order.id || "");
  const total = Number(order.totals?.totalPaise || 0) > 0
    ? Math.round(Number(order.totals.totalPaise) / 100)
    : Number(order.total_inr || 0);
  const items = Array.isArray(order.items) ? order.items : [];
  const paymentMethod = String(order.payment_method || "").toLowerCase();
  const paymentLabel = paymentMethod === "cod"
    ? "CASH ON DELIVERY"
    : String(order.payment_status || "").toLowerCase() === "paid" ? "PREPAID" : "PAYMENT NOT CONFIRMED";

  const isFlash = tier.id === "zepto_flash";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Shipping Label - ${awb}</title>
  <style>
    @page { size: 100mm 150mm; margin: 4mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      margin: 0;
      padding: 12px;
      color: #000;
      background: #fff;
      font-size: 11px;
      line-height: 1.3;
    }
    .label-box {
      border: 3px solid #000;
      padding: 10px;
      max-width: 380px;
      margin: 0 auto;
      border-radius: 4px;
    }
    .flash-banner {
      background: ${isFlash ? '#10b981' : '#0f172a'};
      color: #fff;
      text-align: center;
      padding: 6px;
      font-weight: 900;
      font-size: 13px;
      letter-spacing: 1px;
      margin: -10px -10px 10px -10px;
      border-top-left-radius: 2px;
      border-top-right-radius: 2px;
    }
    .header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #000;
      padding-bottom: 8px;
      margin-bottom: 8px;
    }
    .brand-title {
      font-size: 18px;
      font-weight: 900;
      letter-spacing: 0.5px;
    }
    .partner-tag {
      font-size: 10px;
      font-weight: 700;
      background: #000;
      color: #fff;
      padding: 3px 6px;
      border-radius: 4px;
    }
    .barcode-section {
      text-align: center;
      padding: 8px 0;
      border-bottom: 2px dashed #000;
    }
    .barcode-svg {
      width: 85%;
      height: 48px;
    }
    .awb-text {
      font-size: 15px;
      font-weight: 900;
      letter-spacing: 2px;
      margin-top: 4px;
    }
    .courier-info {
      display: flex;
      justify-content: space-between;
      border-bottom: 2px solid #000;
      padding: 6px 0;
      font-weight: 800;
      font-size: 12px;
    }
    .address-grid {
      display: grid;
      grid-template-columns: 1fr;
      gap: 8px;
      padding: 8px 0;
      border-bottom: 1px solid #000;
    }
    .addr-title {
      font-size: 9px;
      font-weight: 800;
      text-transform: uppercase;
      color: #333;
      margin-bottom: 2px;
    }
    .addr-name {
      font-size: 14px;
      font-weight: 900;
    }
    .addr-body {
      font-size: 12px;
      margin-top: 2px;
    }
    .pin-badge {
      display: inline-block;
      font-size: 14px;
      font-weight: 900;
      background: #000;
      color: #fff;
      padding: 3px 8px;
      margin-top: 4px;
      border-radius: 4px;
    }
    .order-summary {
      padding: 6px 0;
      border-bottom: 1px solid #000;
      font-size: 10px;
    }
    .items-list {
      margin: 4px 0;
      padding-left: 14px;
    }
    .footer-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-top: 8px;
      font-size: 10px;
    }
    .btn-print {
      display: block;
      width: 100%;
      max-width: 380px;
      margin: 12px auto;
      padding: 10px;
      background: #0f172a;
      color: #fff;
      border: none;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    @media print {
      .btn-print { display: none; }
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <button class="btn-print" onclick="window.print()">🖨️ Print Thermal Label / Save PDF</button>

  <div class="label-box">
    <div class="flash-banner">
      ${isFlash ? '⚡ ZEPTO SPEED: 5–15 MIN FLASH DELIVERY' : escapeHtml(tier.name.toUpperCase())}
    </div>

    <div class="header-row">
      <div>
        <div class="brand-title">MALLMAZE</div>
        <div style="font-size:9px; color:#444;">Express Local & Hyperlocal Delivery</div>
      </div>
      <div class="partner-tag">POWERED BY SHIPROCKET</div>
    </div>

    <div class="barcode-section">
      <svg class="barcode-svg" viewBox="0 0 240 45" preserveAspectRatio="none">
        <rect x="0" y="0" width="240" height="45" fill="#fff"/>
        <g fill="#000">
          <rect x="10" y="0" width="3" height="45"/><rect x="15" y="0" width="2" height="45"/>
          <rect x="20" y="0" width="4" height="45"/><rect x="26" y="0" width="1" height="45"/>
          <rect x="30" y="0" width="3" height="45"/><rect x="36" y="0" width="4" height="45"/>
          <rect x="44" y="0" width="2" height="45"/><rect x="48" y="0" width="5" height="45"/>
          <rect x="56" y="0" width="3" height="45"/><rect x="62" y="0" width="2" height="45"/>
          <rect x="68" y="0" width="4" height="45"/><rect x="75" y="0" width="1" height="45"/>
          <rect x="80" y="0" width="3" height="45"/><rect x="86" y="0" width="5" height="45"/>
          <rect x="94" y="0" width="2" height="45"/><rect x="100" y="0" width="3" height="45"/>
          <rect x="106" y="0" width="4" height="45"/><rect x="113" y="0" width="2" height="45"/>
          <rect x="118" y="0" width="3" height="45"/><rect x="124" y="0" width="5" height="45"/>
          <rect x="132" y="0" width="2" height="45"/><rect x="138" y="0" width="4" height="45"/>
          <rect x="145" y="0" width="3" height="45"/><rect x="152" y="0" width="1" height="45"/>
          <rect x="156" y="0" width="5" height="45"/><rect x="164" y="0" width="2" height="45"/>
          <rect x="170" y="0" width="3" height="45"/><rect x="176" y="0" width="4" height="45"/>
          <rect x="183" y="0" width="2" height="45"/><rect x="188" y="0" width="5" height="45"/>
          <rect x="196" y="0" width="3" height="45"/><rect x="202" y="0" width="2" height="45"/>
          <rect x="208" y="0" width="4" height="45"/><rect x="215" y="0" width="3" height="45"/>
          <rect x="222" y="0" width="2" height="45"/><rect x="227" y="0" width="4" height="45"/>
        </g>
      </svg>
      <div class="awb-text">AWB: ${awb}</div>
    </div>

    <div class="courier-info">
      <span>COURIER: ${courier.toUpperCase()}</span>
       <span>${escapeHtml(paymentLabel)} (₹${total})</span>
    </div>

    <div style="text-align:center; padding:6px; background:#0f172a; color:#f8fafc; font-size:10px; font-weight:800; border-radius:4px; margin-bottom:8px;">
      🚚 DELIVERY PARTNER INSTRUCTION: Collect package from Shop (${storeName}) ➔ Deliver to Customer (${customerName})
    </div>

    <div class="address-grid" style="background:#f8fafc; border:1.5px solid #cbd5e1; border-radius:6px; padding:8px; margin-bottom:8px;">
      <div>
        <div class="addr-title" style="color:#0f172a; font-weight:900;">📍 PICKUP FROM (SHOP LOCATION):</div>
        <div class="addr-name" style="color:#0f172a; font-size:13px;">${storeName}</div>
        <div class="addr-body" style="color:#334155; font-size:11px;">${storeAddress}, ${storeCity}, ${storeState}</div>
        <div style="font-weight:700; margin-top:2px; font-size:11px; color:#1e293b;">PIN: <strong>${storePincode}</strong> | Shop Phone: +91 ${storePhone}</div>
      </div>
    </div>

    <div class="address-grid" style="background:#eff6ff; border:1.5px solid #bfdbfe; border-radius:6px; padding:8px; margin-bottom:8px;">
      <div>
        <div class="addr-title" style="color:#1e40af; font-weight:900;">🏠 DELIVER TO (CUSTOMER DESTINATION):</div>
        <div class="addr-name" style="color:#1e3a8a; font-size:13px;">${customerName}</div>
        <div class="addr-body" style="color:#1e293b; font-size:11px;">${address}, ${city}</div>
        <div style="font-weight:700; margin-top:2px; font-size:11px;">Customer Phone: +91 ${phone}</div>
        <div class="pin-badge" style="background:#1d4ed8; color:#fff; font-size:11px; padding:2px 8px; border-radius:4px; display:inline-block; margin-top:3px;">DELIVERY PIN: ${pincode}</div>
      </div>
    </div>
    </div>

    <div class="order-summary">
      <div style="font-weight:800; display:flex; justify-content:space-between;">
        <span>ORDER ID: ${orderId}</span>
        <span>DATE: ${new Date().toLocaleDateString("en-IN")}</span>
      </div>
      <ul class="items-list">
        ${items.map(it => `<li>${escapeHtml(it.title || it.name || "Item")} (Qty: ${escapeHtml(it.qty || it.quantity || 1)})</li>`).join("")}
      </ul>
      <div style="display:flex; justify-content:space-between; margin-top:4px; font-weight:700;">
        <span>Weight: 0.50 KG</span>
        <span>Speed Tier: ${tier.short_name}</span>
      </div>
    </div>

    <div class="footer-row">
      <span>Routing: ${isFlash ? 'HYPERLOCAL-DARK-STORE-01' : 'BLR/HUB-04-EAST'}</span>
      <span style="font-weight:800;">GST INCL • TAX INVOICE</span>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Track Shipment with dynamic countdown for 5-min Zepto orders
 */
async function trackShipment(awb_or_order_id, speed_tier = "zepto_flash") {
  const code = String(awb_or_order_id || "").trim();
  const isFlash = code.startsWith("ZF-") || speed_tier === "zepto_flash";

  if (isSandbox()) {
    if (isFlash) {
      return {
        ok: true,
        sandbox: true,
        awb_code: code,
        speed_tier: "zepto_flash",
        is_flash_delivery: true,
        current_status: "RIDER OUT FOR 5-MIN DELIVERY",
        rider: {
          name: "Vikram Sharma",
          phone: "+91 98201 44102",
          vehicle: "Ather 450X EV (KA-03-EM-8819)",
          rating: "4.9 ★ (1,420 trips)"
        },
        countdown_seconds: 284,
        estimated_delivery: "Within 4 minutes 44 seconds",
        timeline: [
          { status: "Order Verified on Store Shelf", time: "1 min ago", done: true },
          { status: "Flash Rider Assigned (Vikram S.)", time: "Just now", done: true },
          { status: "Bag Sealed & Out for Doorstep Delivery", time: "En route", done: true },
          { status: "Delivered at Doorstep", time: "Estimated in 4 mins", done: false }
        ]
      };
    }

    return {
      ok: true,
      sandbox: true,
      awb_code: code,
      speed_tier: "standard_surface",
      is_flash_delivery: false,
      current_status: "OUT FOR DELIVERY",
      courier_name: "Delhivery Surface / Blue Dart",
      estimated_delivery: "Within 2 days",
      timeline: [
        { status: "Order Manifested", time: "10:30 AM", done: true },
        { status: "Picked Up by Courier", time: "01:15 PM", done: true },
        { status: "Processed at Sort Facility", time: "05:40 PM", done: true },
        { status: "Out for Delivery", time: "Today", done: true },
        { status: "Delivered to Customer", time: "Pending", done: false }
      ]
    };
  }

  const token = await getAuthToken();
  const res = await httpsRequest({
    hostname: "apiv2.shiprocket.in",
    path: `/v1/external/courier/track/awb/${code}`,
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`
    }
  });

  return {
    ok: res.status === 200,
    sandbox: false,
    data: res.body
  };
}


/**
 * Generate 60-step second-by-second GPS coordinates path between store and customer
 */

/**
 * Register a Store's Physical Address in Shiprocket as a Pickup Location
 * - Pickup location name is set directly to the Store's Name
 * - Courier physically collects from THIS shop and delivers to the customer
 */
async function registerStorePickupAddress(storeDetails = {}) {
  const storeName = String(storeDetails.store_name || storeDetails.name || "Store").trim();
  const storeId = String(storeDetails.store_id || storeDetails.id || "");

  // Pickup location code in Shiprocket: Clean alphanumeric and spaces/hyphens, max 36 chars
  let pickupName = storeName.replace(/[^a-zA-Z0-9 _-]/g, "").trim().substring(0, 36);
  if (!pickupName) {
    pickupName = ("Shop_" + (storeId ? storeId.replace(/[^a-zA-Z0-9]/g, "").slice(-8) : Date.now())).substring(0, 36);
  }

  const rawPhone = String(storeDetails.phone || storeDetails.mobile || "9876543210").replace(/\D/g, "");
  const phone = rawPhone.length >= 10 ? rawPhone.slice(-10) : "9876543210";
  const email = String(storeDetails.email || storeDetails.owner_email || process.env.SHIPROCKET_EMAIL || "store@mallmaze.in").trim();
  const address = String(storeDetails.address || storeDetails.address_line || storeDetails.location || "Main Road").trim();
  const address2 = String(storeDetails.address_2 || storeDetails.area || "").trim();
  const city = String(storeDetails.city || "Hyderabad").trim();
  const state = String(storeDetails.state || "Telangana").trim();
  const pincode = String(storeDetails.pincode || storeDetails.pin_code || storeDetails.postal_code || "500001").trim();
  const ownerName = String(storeDetails.owner_name || storeDetails.owner || storeName).trim();

  if (isSandbox()) {
    return {
      ok: true,
      sandbox: true,
      pickup_location_name: pickupName,
      address,
      city,
      state,
      pincode,
      phone,
      message: `Pickup location '${pickupName}' registered in Sandbox`
    };
  }

  try {
    const token = await getAuthToken();
    const payload = {
      pickup_location: pickupName,
      name: ownerName || storeName,
      email: email,
      phone: phone,
      address: address,
      address_2: address2,
      city: city,
      state: state,
      country: "India",
      pin_code: pincode
    };

    const res = await httpsRequest({
      hostname: "apiv2.shiprocket.in",
      path: "/v1/external/settings/company/addpickup",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + token
      }
    }, payload);

    const isOk = res.status === 200 || res.status === 201;
    const bodyStr = JSON.stringify(res.body || {});
    const alreadyExists = bodyStr.toLowerCase().includes("already");

    if (isOk || alreadyExists) {
      return {
        ok: true,
        sandbox: false,
        pickup_location_name: pickupName,
        address,
        city,
        state,
        pincode,
        phone,
        already_registered: alreadyExists,
        data: res.body
      };
    } else {
      return {
        ok: false,
        error: res.body?.message || "Failed to register pickup in Shiprocket",
        pickup_location_name: pickupName,
        detail: res.body
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: err.message,
      pickup_location_name: pickupName
    };
  }
}

function generateLiveRouteCoordinates(startLat = 12.9716, startLng = 77.5946, endLat = 12.9780, endLng = 77.6050, totalSteps = 60) {
  const steps = [];
  for (let i = 0; i <= totalSteps; i++) {
    const fraction = i / totalSteps;
    // Add realistic street curve jiggle
    const jiggleLat = Math.sin(fraction * Math.PI * 3) * 0.0008;
    const jiggleLng = Math.cos(fraction * Math.PI * 2) * 0.0006;
    const lat = startLat + (endLat - startLat) * fraction + jiggleLat;
    const lng = startLng + (endLng - startLng) * fraction + jiggleLng;
    const distRemaining = Math.max(0, (1.8 * (1 - fraction))).toFixed(2);
    const secsRemaining = Math.round(300 * (1 - fraction));
    steps.push({
      step: i,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      distance_km: Number(distRemaining),
      eta_seconds: secsRemaining,
      speed_kmh: Math.round(24 + Math.sin(i) * 6)
    });
  }
  return steps;
}

module.exports = {
  registerStorePickupAddress,
  generateLiveRouteCoordinates,
  isSandbox,
  getAuthToken,
  verifyConnection,
  DELIVERY_TIERS,
  checkServiceability,
  createOrder,
  assignAwb,
  requestPickup,
  generateManifest,
  generateLabel,
  generatePrintableLabelHtml,
  trackShipment
};
