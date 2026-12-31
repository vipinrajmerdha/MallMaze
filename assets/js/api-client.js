(function () {
  const TOKEN_KEY = "mm_auth_token";
  const HTTP_ONLY_MARKER = "http-only-session";

  function cfg() {
    return window.MM_CONFIG || {};
  }

  function apiBase() {
    return String(cfg().API_BASE_URL || "").replace(/\/+$/, "");
  }

  function usesHttpOnlyCookie() {
    try {
      return window.location.protocol === "https:"
        && new URL(apiBase(), window.location.origin).origin === window.location.origin;
    } catch { return false; }
  }

  function token() {
    try {
      const stored = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
      if (!usesHttpOnlyCookie()) return stored;
      if (stored && stored !== HTTP_ONLY_MARKER) {
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
        return "";
      }
      return stored;
    } catch { return ""; }
  }

  function setToken(value, remember) {
    try {
      const keep = remember !== undefined ? remember : sessionStorage.getItem("mm_session_only") !== "1";
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      if (value) {
        const storedValue = usesHttpOnlyCookie() ? HTTP_ONLY_MARKER : value;
        if (keep === false) sessionStorage.setItem(TOKEN_KEY, storedValue);
        else localStorage.setItem(TOKEN_KEY, storedValue);
      }
    } catch {}
  }

  function newIdempotencyKey() {
    try {
      if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    } catch { /* ignore */ }
    return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  async function request(path, options) {
    const base = apiBase();
    if (!base) throw new Error("API_BASE_URL is missing");
    const headers = { "content-type": "application/json", ...(options?.headers || {}) };
    const cookieAuth = usesHttpOnlyCookie();
    const auth = cookieAuth ? "" : token();
    if (cookieAuth) {
      Object.keys(headers).forEach((key) => {
        if (key.toLowerCase() === "authorization") delete headers[key];
      });
    } else if (auth) headers.authorization = `Bearer ${auth}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutMs = Math.max(1000, Number(options?.timeoutMs || 15000));
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let response;
    try {
      response = await fetch(`${base}${path}`, {
        ...options,
        headers,
        credentials: "same-origin",
        cache: "no-store",
        signal: options?.signal || controller?.signal,
        body: options?.body && typeof options.body !== "string" ? JSON.stringify(options.body) : options?.body
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Request timed out. Please check your connection and try again.");
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 && (auth || cookieAuth) && !path.startsWith("/auth/password/login") && !path.startsWith("/auth/otp/")) {
        setToken("");
        try {
          window.dispatchEvent(new CustomEvent("mm:auth-expired", { detail: { path } }));
        } catch {}
      }
      const error = new Error(data.error || `API request failed (${response.status})`);
      error.data = data;
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function moneyPaiseToRupees(value) {
    return Math.round(Number(value || 0) / 100);
  }

  window.MM_API = {
    token,
    setToken,
    usesHttpOnlyCookie,
    hasApi: () => Boolean(apiBase()),
    getConfig: () => ({
      API_BASE_URL: apiBase(),
      RAZORPAY_KEY_ID: String(cfg().RAZORPAY_KEY_ID || "")
    }),
    health: () => request("/health"),
    catalog: (params) => {
      const q = new URLSearchParams();
      if (params?.city) q.set("city", params.city);
      if (params?.all) q.set("all", "1");
      const qs = q.toString();
      return request(`/catalog${qs ? `?${qs}` : ""}`);
    },
    productReviews: (productId, params = {}) => {
      const q = new URLSearchParams({ product_id: String(productId || "") });
      if (params.sort) q.set("sort", String(params.sort));
      if (params.offset != null) q.set("offset", String(params.offset));
      if (params.limit != null) q.set("limit", String(params.limit));
      return request(`/product-reviews?${q.toString()}`);
    },
    submitProductReview: (payload) => request("/product-reviews", { method: "POST", body: payload }),
    detectLocation: (payload) => request("/location/detect", { method: "POST", body: payload }),
    locationCities: () => request("/location/cities"),
    uploadImage: (payload) => request("/uploads", { method: "POST", body: payload }),
    imageProviders: () => request("/images/providers"),
    processProductImage: (payload) => request(`/images/process?store_id=${encodeURIComponent(String(payload?.store_id || payload?.storeId || ""))}`, { method: "POST", body: payload, timeoutMs: 190000 }),
    searchProductImageMatches: (params) => {
      const q = new URLSearchParams({ store_id: String(params?.store_id || params?.storeId || ""), q: String(params?.q || "") });
      return request(`/images/matches?${q.toString()}`, { timeoutMs: 20000 });
    },
    importProductImageMatch: (payload) => request("/images/import", { method: "POST", body: payload, timeoutMs: 30000 }),
    adminOverview: () => request("/admin/overview"),
    adminUsers: () => request("/admin/users"),
    adminProducts: (storeId) => request(`/admin/products${storeId ? `?store_id=${encodeURIComponent(storeId)}` : ""}`),
    adminOrders: () => request("/admin/orders"),
    session: () => request("/auth/session"),
    me: () => request("/auth/me"),
    authConfig: () => request("/auth/config"),
    mapsConfig: () => request("/maps/config"),
    googleNonce: () => request("/auth/google/nonce", { method: "POST", body: {} }),
    registerAccount: (payload) => request("/auth/register", { method: "POST", body: payload }),
    recommendations: (params) => {
      const q = new URLSearchParams();
      if (params?.category) q.set("category", params.category);
      if (params?.search) q.set("search", params.search);
      if (params?.limit) q.set("limit", params.limit);
      return request(`/recommendations${q.toString() ? `?${q.toString()}` : ""}`);
    },
    requestOtp: (payload) => request("/auth/otp/request", { method: "POST", body: payload }),
    verifyOtp: (payload) => request("/auth/otp/verify", { method: "POST", body: payload }),
    loginWithPassword: (payload) => request("/auth/password/login", { method: "POST", body: payload }),
    loginWithGoogle: (payload) => request("/auth/google", { method: "POST", body: payload }),
    resetPasswordWithOtp: (payload) => request("/auth/password/reset", { method: "POST", body: payload }),
    setPassword: (payload) => request("/auth/password/set", { method: "POST", body: payload }),
    updateProfile: (payload) => request("/auth/profile", { method: "POST", body: payload }),
    sessions: () => request("/auth/sessions"),
    logout: () => request("/auth/logout", { method: "POST", body: {} }),
    logoutAll: () => request("/auth/logout-all", { method: "POST", body: {} }),
    demoLogin: (payload) => request("/auth/demo-login", { method: "POST", body: payload }),
    adminSetUserRole: (payload) => request("/admin/users/role", { method: "POST", body: payload }),
    ragSearch: (payload) => request("/rag/search", { method: "POST", body: payload }),
    trackDelivery: (orderId) => request(`/delivery/track?order_id=${encodeURIComponent(String(orderId || ""))}`),
    registerStore: (payload) => request("/stores/register", { method: "POST", body: payload }),
    businessPlacesAutocomplete: (input, sessionToken) => request("/business/places/autocomplete", { method: "POST", body: { input, session_token: sessionToken } }),
    businessPlaceDetails: (placeId, pin = {}) => request("/business/places/details", { method: "POST", body: { place_id: placeId, ...(pin.latitude != null ? { pin_latitude: pin.latitude } : {}), ...(pin.longitude != null ? { pin_longitude: pin.longitude } : {}) } }),
    verifyBusinessGstin: (gstin) => request("/business/gst/verify", { method: "POST", body: { gstin } }),
    submitStoreApplication: (payload) => request("/store-applications", { method: "POST", body: payload }),
    requestStoreAccess: (payload) => request("/stores/access-requests", { method: "POST", body: payload }),
    requestStoreRegistrationBankOtp: (payload) => request("/stores/register/bank-otp", { method: "POST", body: payload }),
    requestStoreBankChangeOtp: (payload) => request("/stores/bank-details/otp", { method: "POST", body: payload }),
    updateStoreBankDetails: (payload) => request("/stores/bank-details", { method: "POST", body: payload }),
    refreshStoreBankVerification: (payload) => request("/stores/bank-details/refresh", { method: "POST", body: payload }),
    storePayouts: (storeId) => request(`/store/payouts?store_id=${encodeURIComponent(String(storeId || ""))}`),
    adminPayouts: () => request("/admin/payouts"),
    adminDeliveryPartners: () => request("/admin/delivery-partners"),
    requestDeliveryPartnerBankOtp: (payload) => request("/admin/delivery-partners/bank-otp", { method: "POST", body: payload }),
    saveDeliveryPartner: (payload) => request("/admin/delivery-partners", { method: "POST", body: payload }),
    refreshDeliveryPartnerBankVerification: (payload) => request("/admin/delivery-partners/refresh", { method: "POST", body: payload }),
    setDefaultDeliveryPartner: (payload) => request("/admin/delivery-partners/default", { method: "POST", body: payload }),
    quoteCheckout: (payload) => request("/payments/quote", { method: "POST", body: payload }),
    createRazorpayOrder: (payload) => request("/payments/razorpay/order", { method: "POST", body: payload }),
    verifyRazorpayPayment: (payload) => request("/payments/razorpay/verify", { method: "POST", body: payload }),
    orders: () => request("/orders"),
    order: (id) => request(`/orders/detail?id=${encodeURIComponent(String(id || ""))}`),
    returns: (storeId) => request(`/returns${storeId ? `?store_id=${encodeURIComponent(storeId)}` : ""}`),
    createReturn: (payload) => request("/returns", { method: "POST", body: payload }),
    processReturn: (payload) => request("/returns/process", { method: "POST", body: payload }),
    getCart: () => request("/cart"),
    saveCart: (items) => request("/cart", { method: "PUT", body: { items } }),
    getWishlist: () => request("/wishlist"),
    saveWishlist: (items) => request("/wishlist", { method: "PUT", body: { items } }),
    notifications: () => request("/notifications"),
    createScanReceipt: (payload) => request("/scan/receipts", { method: "POST", body: payload }),
    scanReceipt: (params) => {
      const q = new URLSearchParams();
      if (params?.token) q.set("token", params.token);
      if (params?.session_id) q.set("session_id", params.session_id);
      return request(`/scan/receipts?${q.toString()}`);
    },
    verifyScanReceipt: (payload) => request("/scan/receipts/verify", { method: "POST", body: payload }),
    autoshelfStores: () => request("/autoshelf/stores"),
    storeBySlug: (slugOrId) => request(`/stores/by-slug?slug=${encodeURIComponent(String(slugOrId || ""))}`),
    saveAutoshelfStore: (payload) => request("/autoshelf/stores", { method: "POST", body: payload }),
    deleteAutoshelfStore: (id) => request(`/autoshelf/stores?id=${encodeURIComponent(String(id || ""))}`, { method: "DELETE" }),
    saveAutoshelfProduct: (payload) => request("/autoshelf/products", { method: "POST", body: payload }),
    deleteAutoshelfProduct: (id) => request(`/autoshelf/products?id=${encodeURIComponent(String(id || ""))}`, { method: "DELETE" }),
    recordAutoshelfStockEvent: (payload) => request("/autoshelf/stock-events", { method: "POST", body: payload }),
    supportTickets: () => request("/support/tickets"),
    createSupportTicket: (payload) => request("/support/tickets", { method: "POST", body: payload }),
    createFeedback: (payload) => request("/feedback", { method: "POST", body: payload }),
    smartSearch: (params) => {
      const q = new URLSearchParams();
      if (params?.q) q.set("q", params.q);
      if (params?.search) q.set("search", params.search);
      if (params?.city) q.set("city", params.city);
      if (params?.limit) q.set("limit", params.limit);
      return request(`/search/smart?${q.toString()}`);
    },
    createReservation: (payload, idempotencyKey) => request("/reservations", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey || newIdempotencyKey() },
      body: payload
    }),
    subscribeOrderUpdates: (onEvent) => {
      if (typeof EventSource === "undefined" || typeof onEvent !== "function") return () => {};
      const es = new EventSource(`${apiBase()}/orders/stream`, { withCredentials: true });
      es.addEventListener("order_updated", (ev) => {
        try {
          onEvent(JSON.parse(ev.data || "{}"));
        } catch { /* ignore */ }
      });
      return () => es.close();
    },
    reservations: (params) => {
      const q = new URLSearchParams();
      if (params?.store_id) q.set("store_id", params.store_id);
      return request(`/reservations${q.toString() ? `?${q.toString()}` : ""}`);
    },
    createVisitRequest: (payload, idempotencyKey) => request("/visit-requests", {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey || newIdempotencyKey() },
      body: payload,
      timeoutMs: 30000
    }),
    visitRequests: (params) => {
      const q = new URLSearchParams();
      if (params?.store_id) q.set("store_id", params.store_id);
      return request(`/visit-requests${q.toString() ? `?${q.toString()}` : ""}`);
    },
    respondVisitRequest: (payload) => request("/visit-requests/respond", { method: "POST", body: payload }),
    replyToVisitRequest: (payload) => request("/visit-requests/reply", { method: "POST", body: payload }),
    cancelVisitRequest: (payload) => request("/visit-requests/cancel", { method: "POST", body: payload }),
    cancelReservation: (payload) => request("/reservations/cancel", { method: "POST", body: payload }),
    verifyPickup: (payload) => request("/reservations/verify-pickup", { method: "POST", body: payload }),
    storeAnalytics: (storeId) => request(`/store/analytics?store_id=${encodeURIComponent(String(storeId || ""))}`),
    myStores: () => request("/stores/mine"),
    adminStores: (status) => request(`/admin/stores${status ? `?status=${encodeURIComponent(status)}` : ""}`),
    verifyStore: (payload) => request("/admin/stores/verify", { method: "POST", body: payload }),
    rejectStore: (payload) => request("/admin/stores/reject", { method: "POST", body: payload }),
    requestStoreInformation: (payload) => request("/admin/stores/request-info", { method: "POST", body: payload }),
    suspendStore: (payload) => request("/admin/stores/suspend", { method: "POST", body: payload }),
    createPosSale: (payload) => request("/pos/sale", { method: "POST", body: payload }),
    createPosPurchase: (payload) => request("/pos/purchase", { method: "POST", body: payload }),
    
    nearbyStores: (params) => {
      const q = new URLSearchParams();
      if (params?.lat != null) q.set("lat", params.lat);
      if (params?.lng != null) q.set("lng", params.lng);
      if (params?.radius_km != null) q.set("radius_km", params.radius_km);
      if (params?.city) q.set("city", params.city);
      if (params?.area) q.set("area", params.area);
      if (params?.category) q.set("category", params.category);
      if (params?.open_now) q.set("open_now", "true");
      return request(`/stores/nearby?${q.toString()}`);
    },
    resolveStoreQr: (tokenOrId) => {
      const q = new URLSearchParams();
      if (tokenOrId) q.set("token", tokenOrId);
      return request(`/stores/qr?${q.toString()}`);
    },
    regenerateStoreQr: (storeId) => {
      return request("/stores/qr/regenerate", { method: "POST", body: { store_id: storeId } });
    },
    startShoppingSession: (payload) => {
      return request("/shopping-sessions", { method: "POST", body: payload });
    },
    endShoppingSession: (payload) => {
      return request("/shopping-sessions/end", { method: "POST", body: payload });
    },
    activeShoppingSession: (token) => {
      const q = new URLSearchParams();
      if (token) q.set("token", token);
      return request(`/shopping-sessions/active?${q.toString()}`);
    },
    moneyPaiseToRupees
  };
})();
