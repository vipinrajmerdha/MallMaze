"use strict";

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/i;
const ACCOUNT_RE = /^\d{5,20}$/;

const INDIAN_STATES = new Set([
  "ANDAMAN AND NICOBAR ISLANDS", "ANDHRA PRADESH", "ARUNACHAL PRADESH", "ASSAM", "BIHAR",
  "CHANDIGARH", "CHHATTISGARH", "DADRA AND NAGAR HAVELI AND DAMAN AND DIU", "DELHI", "GOA",
  "GUJARAT", "HARYANA", "HIMACHAL PRADESH", "JAMMU AND KASHMIR", "JHARKHAND", "KARNATAKA",
  "KERALA", "LADAKH", "LAKSHADWEEP", "MADHYA PRADESH", "MAHARASHTRA", "MANIPUR", "MEGHALAYA",
  "MIZORAM", "NAGALAND", "ODISHA", "PUDUCHERRY", "PUNJAB", "RAJASTHAN", "SIKKIM", "TAMIL NADU",
  "TELANGANA", "TRIPURA", "UTTAR PRADESH", "UTTARAKHAND", "WEST BENGAL"
]);

function maskAccountNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length <= 4) return `****${digits}`;
  return `${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function safeMaskedAccount(value, fallback = "") {
  const candidate = String(value || "").trim();
  if (/[x*]/i.test(candidate) && /^[x*\d\s-]+$/i.test(candidate)) {
    const digits = candidate.replace(/\D/g, "");
    return `****${digits.slice(-4)}`;
  }
  return maskAccountNumber(candidate || fallback);
}

function normalizeState(value) {
  const state = String(value || "").trim().toUpperCase();
  if (!state) return "TELANGANA";
  if (INDIAN_STATES.has(state)) return state;
  const alias = {
    AP: "ANDHRA PRADESH", TS: "TELANGANA", TG: "TELANGANA", KA: "KARNATAKA",
    TN: "TAMIL NADU", MH: "MAHARASHTRA", DL: "DELHI", UP: "UTTAR PRADESH", WB: "WEST BENGAL"
  };
  return alias[state] || state;
}

function extractPostalCode(address) {
  const match = String(address || "").match(/\b(\d{6})\b/);
  return match ? match[1] : "";
}

function extractBankFromBody(body) {
  const bank = body.bank || body.bank_details || {};
  return {
    beneficiary_name: String(bank.beneficiary_name || body.beneficiary_name || body.account_holder_name || body.owner_name || body.owner || "").trim(),
    account_number: String(bank.account_number || body.account_number || "").replace(/\s/g, ""),
    ifsc_code: String(bank.ifsc_code || body.ifsc_code || body.ifsc || "").trim().toUpperCase(),
    account_type: String(bank.account_type || body.account_type || "current").trim().toLowerCase(),
    pan: String(bank.pan || body.pan || body.owner_pan || "").trim().toUpperCase()
  };
}

function validateBankDetails(bank) {
  const errors = [];
  if (!bank.beneficiary_name || bank.beneficiary_name.length < 4) errors.push("Enter the recipient's full legal name as it appears on the bank account (at least 4 characters).");
  if (!ACCOUNT_RE.test(bank.account_number)) errors.push("Valid bank account number is required (5-20 digits)");
  if (!IFSC_RE.test(bank.ifsc_code)) errors.push("Valid IFSC code is required (e.g. HDFC0001234)");
  if (!["current", "savings"].includes(bank.account_type)) errors.push("Account type must be current or savings");
  if (bank.pan && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(bank.pan)) errors.push("PAN must contain 10 valid letters and digits");
  return errors;
}

function publicBankDetails(store) {
  const bank = store.bank || {};
  return {
    beneficiary_name: bank.beneficiary_name || store.owner_name || "",
    account_number_masked: safeMaskedAccount(bank.account_number_masked, bank.account_number),
    ifsc_code: bank.ifsc_code || "",
    account_type: bank.account_type || "",
    verification_status: store.bank_verification_status || "pending",
    pan_last4: bank.pan_last4 || (bank.pan ? String(bank.pan).slice(-4) : "")
  };
}

function publicStore(store, { includeBank = false } = {}) {
  if (!store) return store;
  const {
    bank, account_number, account_number_masked, bank_name, ifsc_code, pan, owner_email, owner_phone, owner_user_id, verification_doc, business_documents, business_documents_metadata,
    legal_business_name, business_type, business_email, business_phone, gstin, gst_verification_status, gst_verification_checked_at, gst_verification_result,
    gst_name_match, google_place_id, google_place_name, formatted_address, representative_name, representative_email, representative_phone,
    representative_relationship, representative_email_verified, representative_phone_verified, application_status, duplicate_review,
    potential_duplicates, application_audit, access_requests, additional_information_request, rejected_at, rejection_reason,
    suspended_at, suspension_reason, submitted_at, registration_source, payout_account_ref, payout_bank_fingerprint,
    payout_status, bank_verification_status, payout_provider_status, payout_verified_at, payout_updated_at,
    payout_error, payout_mock, ...rest
  } = store;
  if (!includeBank) return rest;
  return {
    ...rest,
    legal_business_name, business_type, business_email, business_phone, gstin, gst_verification_status, gst_verification_checked_at,
    gst_verification_result, gst_name_match, google_place_id, google_place_name, formatted_address, representative_name, representative_email,
    representative_phone, representative_relationship, representative_email_verified, representative_phone_verified,
    application_status, duplicate_review, potential_duplicates, application_audit,
    access_requests: Array.isArray(access_requests) ? access_requests : [],
    additional_information_request, rejected_at, rejection_reason, suspended_at, suspension_reason, submitted_at, registration_source,
    business_documents_metadata: Array.isArray(store.business_documents_metadata) ? store.business_documents_metadata : [],
    payout_status,
    bank_verification_status,
    payout_provider_status,
    payout_verified_at,
    payout_updated_at,
    payout_error,
    payout_mock,
    bank: publicBankDetails(store),
    has_payout_account: Boolean(payout_account_ref),
    payout_ready: String(payout_status || "") === "active"
      && String(bank_verification_status || "") === "verified"
      && (String(store.recipient_type || "") === "delivery_partner"
        ? String(store.verification_status || store.status || "verified").toLowerCase() === "verified"
        : ["verified", "active"].includes(String(store.verification_status || store.status || "").toLowerCase()))
      && Boolean(payout_account_ref)
      && payout_mock !== true
  };
}

async function razorpayRequest(path, { method = "GET", body, headers: extraHeaders = {} } = {}, creds) {
  const auth = Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString("base64");
  const response = await fetch(`https://api.razorpay.com${path}`, {
    method,
    headers: {
      authorization: `Basic ${auth}`,
      "content-type": "application/json",
      ...extraHeaders
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = json.error?.description || json.error?.reason || json.message || `Razorpay ${method} ${path} failed`;
    const error = new Error(message);
    error.status = response.status;
    error.payload = json;
    throw error;
  }
  return json;
}

async function createLinkedAccountForStore(store, bank, contact, creds, idempotencyKey, tncAccepted) {
  const address = String(store.address || "").trim();
  const city = String(store.city || "").trim();
  const suppliedState = String(store.state || "").trim();
  const state = normalizeState(suppliedState);
  const postal = String(store.postal_code || extractPostalCode(address)).trim();
  const phone = String(contact.phone || store.phone || "").replace(/\D/g, "");
  const email = String(contact.email || "").trim().toLowerCase();
  if (address.length < 10 || city.length < 2 || !suppliedState || !INDIAN_STATES.has(state) || !/^[1-9]\d{5}$/.test(postal)) {
    throw new Error("Enter the recipient's full registered street address, city, a valid Indian state, and 6-digit PIN code before setting up payouts.");
  }
  if (!/^\d{8,15}$/.test(phone)) {
    throw new Error("Enter the recipient's real business phone number (8–15 digits). Payout setup cannot use a placeholder number.");
  }
  const payload = {
    type: "route",
    tnc_accepted: tncAccepted === true,
    // Razorpay requires reference_id to be unique per linked account. Bind it to
    // the stable, bank-fingerprint-derived idempotency key so bank updates can
    // create a new linked account without colliding with the previous one.
    reference_id: `mm-${String(idempotencyKey || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)}`,
    legal_business_name: String(bank.beneficiary_name || store.owner_name || store.name || "").slice(0, 200),
    customer_facing_business_name: String(store.name || "Local Store").slice(0, 200),
    business_type: "proprietorship",
    contact_name: String(store.owner_name || bank.beneficiary_name || "Store Owner").slice(0, 120),
    profile: {
      category: "ecommerce",
      subcategory: "others",
      addresses: {
        registered: {
          street1: address.slice(0, 100) || "Main Road",
          street2: city.slice(0, 100),
          city: city.slice(0, 64),
          state,
          postal_code: postal,
          country: "IN"
        }
      }
    },
    settlement_accounts: [{
      method: "bank_account",
      bank_account: {
        account_number: bank.account_number,
        beneficiary_name: bank.beneficiary_name,
        code_type: "ifsc",
        code: bank.ifsc_code,
        currency: "INR",
        is_default: true
      }
    }]
  };
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) payload.email = email.slice(0, 64);
  payload.phone = phone;
  if (bank.pan && /^[A-Z]{5}\d{4}[A-Z]$/i.test(bank.pan)) {
    payload.legal_info = { pan: bank.pan.toUpperCase() };
  }
  return razorpayRequest("/v2/accounts", {
    method: "POST",
    body: payload,
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}
  }, creds);
}

function bankVerificationFromAccount(account) {
  const product = account?.product_config || {};
  const settlement = product.active_configuration?.settlement_accounts?.find((item) => item.method === "bank_account")
    || product.settlement_accounts?.find((item) => item.method === "bank_account")
    || {};
  const status = String(settlement.verification_status || "pending").toLowerCase();
  const active = settlement.active === true;
  const productActive = String(product.activation_status || "").toLowerCase() === "activated";
  const verified = status === "verified" && active && productActive && String(account?.status || "").toLowerCase() === "created";
  const failed = ["failed", "rejected", "invalid"].includes(status) || String(product.activation_status || "").toLowerCase() === "rejected";
  return {
    status: verified ? "verified" : (failed ? "failed" : "pending"),
    account_number_masked: settlement.bank_account?.account_number || "",
    ifsc_code: settlement.bank_account?.code || "",
    verified_at: settlement.verified_at ? new Date(Number(settlement.verified_at) * 1000).toISOString() : null,
    provider_status: String(product.activation_status || account?.status || "pending").toLowerCase()
  };
}

async function refreshLinkedAccount(accountId, creds) {
  return razorpayRequest(`/v2/accounts/${encodeURIComponent(accountId)}`, {}, creds);
}

async function fetchTransfersForSettlement(settlementId, creds) {
  const id = String(settlementId || "").trim();
  if (!id) return [];
  const response = await razorpayRequest(`/v1/transfers?recipient_settlement_id=${encodeURIComponent(id)}`, {}, creds);
  return Array.isArray(response.items) ? response.items : [];
}

function storedBank(bank, providerResult = {}) {
  return {
    beneficiary_name: bank.beneficiary_name,
    account_number_masked: safeMaskedAccount(providerResult.account_number_masked, bank.account_number),
    ifsc_code: providerResult.ifsc_code || bank.ifsc_code,
    account_type: bank.account_type,
    pan_last4: bank.pan ? String(bank.pan).slice(-4) : ""
  };
}

function bankFingerprint(storeId, bank, secret, recipient = {}) {
  if (!secret) throw new Error("A provider secret is required to protect bank fingerprints.");
  return require("crypto").createHmac("sha256", String(secret))
    .update(JSON.stringify({
      store_id: String(storeId || ""),
      beneficiary_name: String(bank.beneficiary_name || "").trim(),
      account_number: String(bank.account_number || ""),
      ifsc_code: String(bank.ifsc_code || "").trim().toUpperCase(),
      account_type: String(bank.account_type || "").trim().toLowerCase(),
      pan: String(bank.pan || "").trim().toUpperCase(),
      business_name: String(recipient.name || "").trim(),
      owner_name: String(recipient.owner_name || "").trim(),
      address: String(recipient.address || "").trim(),
      city: String(recipient.city || "").trim(),
      state: String(recipient.state || "").trim(),
      postal_code: String(recipient.postal_code || "").trim(),
      phone: String(recipient.phone || "").trim(),
      email: String(recipient.owner_email || recipient.email || "").trim().toLowerCase()
    }))
    .digest("hex");
}

async function provisionStorePayout(store, bankInput, contact, creds, options = {}) {
  if (options.tncAccepted !== true) {
    const error = new Error("Razorpay Route terms must be accepted before creating a payout account.");
    error.code = "BANK_CONSENT_REQUIRED";
    throw error;
  }
  const bank = { ...extractBankFromBody({ bank: bankInput, ...bankInput }) };
  const errors = validateBankDetails(bank);
  if (errors.length) {
    const err = new Error(errors.join(". "));
    err.code = "BANK_VALIDATION";
    throw err;
  }

  const now = new Date().toISOString();

  if (!creds.keyId || !creds.keySecret) {
    if (options.allowMock === false) {
      const error = new Error("Payout account verification is unavailable. Please try again after Razorpay payout setup is configured.");
      error.code = "PAYOUT_PROVIDER_NOT_CONFIGURED";
      throw error;
    }
    return {
      bank: storedBank(bank),
      payout_account_ref: "",
      payout_bank_fingerprint: "",
      bank_verification_status: "pending",
      payout_provider_status: "not_configured",
      payout_status: "pending",
      payout_error: "",
      payout_updated_at: now,
      payout_mock: true
    };
  }

  const fingerprint = bankFingerprint(store.id, bank, options.fingerprintSecret || creds.keySecret, store);

  let account;
  if (store.payout_account_ref && store.payout_bank_fingerprint === fingerprint) {
    try {
      account = await refreshLinkedAccount(store.payout_account_ref, creds);
    } catch (error) {
      if (Number(error.status) !== 404) throw error;
      const idempotencyKey = require("crypto").createHash("sha256").update(`mallmaze-route-account:${fingerprint}`).digest("hex").slice(0, 36);
      account = await createLinkedAccountForStore(store, bank, contact, creds, idempotencyKey, options.tncAccepted);
    }
  } else {
    const idempotencyKey = require("crypto").createHash("sha256")
      .update(`mallmaze-route-account:${fingerprint}`)
      .digest("hex")
      .slice(0, 36);
    account = await createLinkedAccountForStore(store, bank, contact, creds, idempotencyKey, options.tncAccepted);
  }
  if (!account?.id) throw new Error("Razorpay did not return a linked payout account.");
  const verification = bankVerificationFromAccount(account);

  return {
    bank: storedBank(bank, verification),
    payout_account_ref: account.id,
    payout_bank_fingerprint: fingerprint,
    bank_verification_status: verification.status,
    payout_provider_status: verification.provider_status,
    payout_verified_at: verification.verified_at,
    payout_status: verification.status === "verified" ? "active" : verification.status,
    payout_error: verification.status === "failed" ? "Razorpay could not verify this bank account. Check the account number and IFSC, then submit the details again." : "",
    payout_updated_at: now,
    payout_mock: false
  };
}

async function refreshStorePayoutStatus(store, creds) {
  if (!store?.payout_account_ref || !creds.keyId || !creds.keySecret) {
    const error = new Error("No Razorpay payout account is available to verify.");
    error.code = "PAYOUT_PROVIDER_NOT_CONFIGURED";
    throw error;
  }
  const account = await refreshLinkedAccount(store.payout_account_ref, creds);
  const verification = bankVerificationFromAccount(account);
  store.bank_verification_status = verification.status;
  store.payout_provider_status = verification.provider_status;
  store.payout_status = verification.status === "verified" ? "active" : verification.status;
  store.payout_verified_at = verification.verified_at;
  store.payout_updated_at = new Date().toISOString();
  store.payout_error = verification.status === "failed"
    ? "Razorpay could not verify this bank account. Check the account number and IFSC, then submit the details again."
    : "";
  if (store.bank) {
    store.bank.account_number_masked = safeMaskedAccount(verification.account_number_masked, store.bank.account_number_masked || "");
    store.bank.ifsc_code = verification.ifsc_code || store.bank.ifsc_code || "";
  }
  return store;
}

function computeStoreSplits(lineItems, commissionBps) {
  const byStore = new Map();
  for (const line of lineItems || []) {
    const storeId = String(line.store_id || "");
    if (!storeId) continue;
    const gross = Number(line.line_total_paise || 0);
    if (!byStore.has(storeId)) byStore.set(storeId, { store_id: storeId, gross_paise: 0 });
    byStore.get(storeId).gross_paise += gross;
  }
  return [...byStore.values()].map((row) => {
    const commission = Math.round((row.gross_paise * commissionBps) / 10000);
    const net = Math.max(0, row.gross_paise - commission);
    return {
      store_id: row.store_id,
      gross_paise: row.gross_paise,
      commission_paise: commission,
      net_payable_paise: net
    };
  });
}

function assertStoresPayoutReady(db, storeIds) {
  const missing = [];
  const notReady = [];
  for (const storeId of storeIds) {
    const store = (db.stores || []).find((s) => String(s.id) === String(storeId));
    if (!store) {
      missing.push(storeId);
      continue;
    }
    const storeVerification = String(store.verification_status || store.status || "").toLowerCase();
    const storeApproved = ["verified", "active"].includes(storeVerification);
    if (!storeApproved || String(store.payout_status) !== "active" || String(store.bank_verification_status) !== "verified" || !store.payout_account_ref || store.payout_mock) {
      notReady.push(store.name || storeId);
    }
  }
  if (missing.length) {
    return { ok: false, error: `Unknown store in cart: ${missing.join(", ")}` };
  }
  if (notReady.length) {
    return {
      ok: false,
      error: `These stores are not ready for online payouts. Store approval and Razorpay bank verification must both be complete: ${notReady.join(", ")}`
    };
  }
  return { ok: true };
}

function buildOrderTransfers(splits, storeById, holdUntilUnix) {
  return splits
    .filter((split) => split.net_payable_paise > 0)
    .map((split) => {
      const store = storeById.get(String(split.store_id)) || {};
      const transfer = {
        account: store.payout_account_ref,
        amount: split.net_payable_paise,
        currency: "INR",
        notes: {
          store_id: String(split.store_id),
          gross_paise: String(split.gross_paise),
          commission_paise: String(split.commission_paise)
        }
      };
      if (holdUntilUnix && Number(holdUntilUnix) > 0) {
        transfer.on_hold = true;
        transfer.on_hold_until = Number(holdUntilUnix);
      } else {
        transfer.on_hold = false;
      }
      return transfer;
    });
}

function buildDeliveryPartnerTransfer(partner, amountPaise, holdUntilUnix) {
  const amount = Math.max(0, Math.round(Number(amountPaise || 0)));
  if (!amount) return null;
  if (!partner?.payout_account_ref || partner.payout_status !== "active" || partner.bank_verification_status !== "verified" || partner.payout_mock) {
    return null;
  }
  const transfer = {
    account: partner.payout_account_ref,
    amount,
    currency: "INR",
    notes: {
      recipient_type: "delivery_partner",
      delivery_partner_id: String(partner.id),
      delivery_fee_paise: String(amount)
    }
  };
  if (holdUntilUnix && Number(holdUntilUnix) > 0) {
    transfer.on_hold = true;
    transfer.on_hold_until = Number(holdUntilUnix);
  } else transfer.on_hold = false;
  return transfer;
}

async function createRazorpayOrderWithTransfers({ amount, receipt, notes, transfers, allowMock = false }, creds) {
  if (!creds.keyId || !creds.keySecret) {
    if (!allowMock) {
      const error = new Error("Online payments are not configured. Please try again later.");
      error.code = "PAYMENT_PROVIDER_NOT_CONFIGURED";
      throw error;
    }
    return {
      id: `order_mock_${Date.now()}`,
      amount,
      currency: "INR",
      receipt,
      status: "created",
      mock: true,
      notes,
      transfers: transfers || []
    };
  }
  const payload = { amount, currency: "INR", receipt, notes };
  if (Array.isArray(transfers) && transfers.length) payload.transfers = transfers;
  return razorpayRequest("/v1/orders", { method: "POST", body: payload }, creds);
}

async function confirmCapturedPayment(paymentId, expectedOrderId, expectedAmount, creds) {
  const id = String(paymentId || "").trim();
  if (!/^pay_[a-zA-Z0-9]+$/.test(id)) {
    const error = new Error("Razorpay payment reference is invalid.");
    error.code = "PAYMENT_REFERENCE_INVALID";
    throw error;
  }
  const fetchPayment = () => razorpayRequest(`/v1/payments/${encodeURIComponent(id)}`, {}, creds);
  let payment = await fetchPayment();
  const amount = Math.round(Number(expectedAmount || 0));
  if (String(payment.order_id || "") !== String(expectedOrderId || "")
    || Number(payment.amount) !== amount
    || String(payment.currency || "").toUpperCase() !== "INR") {
    const error = new Error("Razorpay payment does not match this MallMaze order.");
    error.code = "PAYMENT_MISMATCH";
    throw error;
  }
  if (String(payment.status || "").toLowerCase() === "authorized") {
    try {
      payment = await razorpayRequest(`/v1/payments/${encodeURIComponent(id)}/capture`, {
        method: "POST",
        body: { amount, currency: "INR" }
      }, creds);
    } catch (captureError) {
      // Automatic capture can race this request. Re-fetch and accept only the
      // provider's captured record with the exact order and amount.
      payment = await fetchPayment().catch(() => { throw captureError; });
    }
  }
  const captured = String(payment.status || "").toLowerCase() === "captured"
    && payment.captured === true
    && Number(payment.amount) === amount
    && String(payment.currency || "").toUpperCase() === "INR"
    && Number(payment.amount_refunded || 0) === 0
    && String(payment.order_id || "") === String(expectedOrderId || "");
  return { ok: captured, status: String(payment.status || "unknown").toLowerCase() };
}

function recordStorePayouts(db, order, splits, meta = {}) {
  const mock = Boolean(meta.mock);
  if (mock) return;
  const transfers = Array.isArray(meta.transfers) ? meta.transfers : [];
  const now = new Date().toISOString();
  db.store_payouts = db.store_payouts || [];

  for (const split of splits || []) {
    const existing = db.store_payouts.find(
      (p) => p.order_id === order.id && String(p.store_id) === String(split.store_id)
    );
    if (existing) continue;

    const transfer = transfers.find((t) => t.notes?.recipient_type !== "delivery_partner" && String(t.notes?.store_id) === String(split.store_id));
    db.store_payouts.unshift({
      id: `payout-${Date.now()}-${split.store_id}`,
      store_id: split.store_id,
      order_id: order.id,
      gross_paise: split.gross_paise,
      commission_paise: split.commission_paise,
      net_payable_paise: split.net_payable_paise,
      status: transfer?.on_hold ? "on_hold" : "processing",
      razorpay_transfer_id: transfer?.id || "",
      razorpay_account_id: transfer?.account || "",
      hold_until: transfer?.on_hold_until ? new Date(transfer.on_hold_until * 1000).toISOString() : null,
      settled_at: null,
      created_at: now,
      updated_at: now
    });
  }

  const deliveryPaise = Math.max(0, Math.round(Number(order.totals?.deliveryFeePaise || 0)));
  const partnerId = String(order.delivery_partner_id || "");
  const deliveryTransfer = transfers.find((t) => t.notes?.recipient_type === "delivery_partner");
  if (deliveryPaise && partnerId && deliveryTransfer && !db.store_payouts.some((p) => p.order_id === order.id && p.recipient_type === "delivery_partner")) {
    const partner = (db.delivery_partners || []).find((p) => String(p.id) === partnerId) || {};
    db.store_payouts.unshift({
      id: `del-payout-${Date.now()}-${partnerId}`,
      recipient_type: "delivery_partner",
      delivery_partner_id: partnerId,
      store_id: `delivery_partner:${partnerId}`,
      store_name: partner.name || "Delivery partner",
      order_id: order.id,
      gross_paise: deliveryPaise,
      commission_paise: 0,
      net_payable_paise: deliveryPaise,
      status: deliveryTransfer.on_hold ? "on_hold" : "processing",
      razorpay_transfer_id: deliveryTransfer.id || "",
      razorpay_account_id: deliveryTransfer.account || "",
      hold_until: deliveryTransfer.on_hold_until ? new Date(deliveryTransfer.on_hold_until * 1000).toISOString() : null,
      created_at: now,
      updated_at: now
    });
  }
}

function applyTransferWebhook(db, event) {
  const transfer = event.payload?.transfer?.entity || {};
  const eventName = String(event.event || "");
  if (eventName.startsWith("settlement.")) {
    const settlement = event.payload?.settlement?.entity || {};
    if (!settlement.id) return;
    db.store_payouts = db.store_payouts || [];
    const now = new Date().toISOString();
    for (const payout of db.store_payouts) {
      if (String(payout.razorpay_settlement_id || "") !== String(settlement.id)) continue;
      payout.updated_at = now;
      if (eventName === "settlement.processed") {
        payout.status = "settled";
        payout.settled_at = now;
      } else if (eventName === "settlement.failed") {
        payout.status = "failed";
        payout.failure_reason = "Razorpay settlement failed.";
      }
    }
    return;
  }
  const notes = transfer.notes && typeof transfer.notes === "object" && !Array.isArray(transfer.notes) ? transfer.notes : {};
  const source = String(transfer.source || "");
  const sourceOrder = (db.orders || []).find((item) =>
    String(item.razorpay_order_id || "") === source || String(item.razorpay_payment_id || "") === source
  );
  const destination = String(transfer.recipient || transfer.account || "");
  const expectedTransfer = (sourceOrder?.payout_transfers || []).find((item) =>
    String(item.account || "") === destination && Number(item.amount || 0) === Number(transfer.amount || 0)
  );
  const expectedNotes = expectedTransfer?.notes && typeof expectedTransfer.notes === "object" ? expectedTransfer.notes : {};
  const storeId = notes.store_id || expectedNotes.store_id || "";
  const partnerId = notes.delivery_partner_id || expectedNotes.delivery_partner_id || "";
  const recipientType = notes.recipient_type || expectedNotes.recipient_type || (partnerId ? "delivery_partner" : "store");
  const orderId = notes.order_id || expectedNotes.order_id || sourceOrder?.id || "";
  if (!storeId && !transfer.id) return;

  db.store_payouts = db.store_payouts || [];
  let payout = db.store_payouts.find((p) => {
    if (transfer.id && p.razorpay_transfer_id === transfer.id) return true;
    if (!orderId) return false;
    if (recipientType === "delivery_partner" && partnerId) return p.order_id === orderId && String(p.delivery_partner_id || "") === String(partnerId);
    if (storeId) return p.order_id === orderId && String(p.store_id) === String(storeId);
    return false;
  });
  if (!payout && orderId && transfer.id) {
    const amount = Math.round(Number(transfer.amount || 0));
    const now = new Date().toISOString();
    if (recipientType === "delivery_partner" && partnerId) {
      const deliveryFee = Math.round(Number(transfer.notes?.delivery_fee_paise || 0));
      if (deliveryFee > 0 && amount === deliveryFee) {
        const partner = (db.delivery_partners || []).find((item) => String(item.id) === String(partnerId)) || {};
        payout = {
          id: `del-payout-${Date.now()}-${partnerId}`,
          recipient_type: "delivery_partner",
          delivery_partner_id: String(partnerId),
          store_id: `delivery_partner:${partnerId}`,
          store_name: partner.name || "Delivery partner",
          order_id: orderId,
          gross_paise: deliveryFee,
          commission_paise: 0,
          net_payable_paise: deliveryFee,
          status: "processing",
          razorpay_transfer_id: transfer.id,
          razorpay_account_id: transfer.recipient || transfer.account || "",
          created_at: now,
          updated_at: now
        };
        db.store_payouts.unshift(payout);
      }
    } else if (recipientType === "store" && storeId) {
      const gross = Math.round(Number(transfer.notes?.gross_paise || 0));
      const commission = Math.round(Number(transfer.notes?.commission_paise || 0));
      if (gross > 0 && commission >= 0 && gross - commission === amount) {
        payout = {
          id: `payout-${Date.now()}-${storeId}`,
          store_id: String(storeId),
          order_id: orderId,
          gross_paise: gross,
          commission_paise: commission,
          net_payable_paise: amount,
          status: "processing",
          razorpay_transfer_id: transfer.id,
          razorpay_account_id: transfer.recipient || transfer.account || "",
          created_at: now,
          updated_at: now
        };
        db.store_payouts.unshift(payout);
      }
    }
  }
  if (!payout) return;

  const now = new Date().toISOString();
  payout.updated_at = now;
  payout.razorpay_transfer_id = transfer.id || payout.razorpay_transfer_id;
  payout.razorpay_settlement_id = transfer.recipient_settlement_id || payout.razorpay_settlement_id || "";

  const transferStatus = String(transfer.status || transfer.transfer_status || "").toLowerCase();
  const settlementStatus = String(transfer.settlement_status || "").toLowerCase();
  if (["transfer.failed", "transfer.reversed"].includes(eventName) || ["failed", "reversed"].includes(transferStatus)) {
    payout.status = transferStatus === "reversed" || eventName === "transfer.reversed" ? "reversed" : "failed";
    payout.failure_reason = transfer.error?.description || transfer.error?.reason || transfer.status || eventName;
  } else if (settlementStatus === "failed") {
    payout.status = "failed";
    payout.failure_reason = transfer.error?.description || transfer.error?.reason || "Razorpay settlement failed.";
  } else if (["transfer.settled"].includes(eventName) || settlementStatus === "settled") {
    payout.status = "settled";
    payout.settled_at = now;
  } else if (transfer.on_hold === true || settlementStatus === "on_hold") {
    payout.status = "on_hold";
  } else if (["transfer.processed", "transfer.pending"].includes(eventName) || ["created", "pending", "processed"].includes(transferStatus)) {
    payout.status = "processing";
  }
}

function attachBankToStore(store, bankBody, existingStore) {
  const incoming = extractBankFromBody(bankBody);
  return {
    beneficiary_name: incoming.beneficiary_name || store.owner_name || "",
    account_number: incoming.account_number,
    account_number_masked: maskAccountNumber(incoming.account_number),
    ifsc_code: incoming.ifsc_code,
    account_type: incoming.account_type || "current",
    pan: incoming.pan || ""
  };
}


function recordDeliveryPayout(db, order, meta = {}) {
  return recordStorePayouts(db, order, [], meta);
}

module.exports = {
  recordDeliveryPayout,
  validateBankDetails,
  extractBankFromBody,
  attachBankToStore,
  maskAccountNumber,
  publicStore,
  publicBankDetails,
  provisionStorePayout,
  refreshStorePayoutStatus,
  fetchTransfersForSettlement,
  computeStoreSplits,
  assertStoresPayoutReady,
  buildOrderTransfers,
  buildDeliveryPartnerTransfer,
  createRazorpayOrderWithTransfers,
  confirmCapturedPayment,
  recordStorePayouts,
  applyTransferWebhook,
  normalizeState
};
