/* Dedicated Branded Store Page Controller (matches mallmaze-design-reference.pdf pages 1-2)
 * Zero MallMaze chrome: only a single "Explore MallMaze" button to "/".
 * Preserves the account-scoped MallMaze cart, reservations (/api/reservations), and Scan & Go.
 */
(function () {
  "use strict";

  const T = window.MM_STORE_THEME;
  const rootEl = document.getElementById("store-app");
  if (!rootEl || !T) return;
  let resolvedCartStorageKey = null;

  const state = {
    store: null,
    products: [],
    canEdit: false,
    searchQuery: "",
    activeCategory: "All",
    selectedProduct: null,
    selectedSize: "",
    cart: readCart()
  };

  function readCart() {
    try {
      const parsed = JSON.parse(localStorage.getItem(cartStorageKey()) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeCart(items) {
    state.cart = items;
    try { localStorage.setItem(cartStorageKey(), JSON.stringify(items)); } catch { /* ignore */ }
    if (window.MM_API?.saveCart && (window.MM_API.token?.() || window.MM_API.usesHttpOnlyCookie?.())) {
      window.MM_API.saveCart(items).catch(() => {});
    }
    updateCartBadges();
  }

  function cartStorageKey() {
    if (resolvedCartStorageKey) return resolvedCartStorageKey;
    if (typeof window.MM_GET_CART_STORAGE_KEY === "function") return window.MM_GET_CART_STORAGE_KEY();
    try {
      const raw = sessionStorage.getItem("mm_user") || localStorage.getItem("mm_user");
      const user = raw ? JSON.parse(raw) : null;
      const identity = user?.id || user?.user_id || user?.sub || user?.email;
      return identity ? `mm_cart_v2_user:${encodeURIComponent(String(identity).trim().toLowerCase())}` : "mm_cart_v2_guest";
    } catch { return "mm_cart_v2_guest"; }
  }

  function cartCount() {
    return state.cart.reduce((sum, item) => sum + Math.max(0, Number(item.quantity || item.qty || 1)), 0);
  }

  function updateCartBadges() {
    const count = String(cartCount());
    ["sb-cart-count", "sb-cart-count-mobile", "sb-bottom-cart-count"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = count;
    });
  }

  function showToast(msg) {
    const existing = document.querySelector(".sb-toast");
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.className = "sb-toast";
    el.setAttribute("role", "status");
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  function resolveStoreKey() {
    const path = window.location.pathname || "";
    const match = path.match(/^\/store\/([^/?#]+)/i);
    if (match && match[1]) return decodeURIComponent(match[1]);
    const params = new URLSearchParams(window.location.search);
    return params.get("slug") || params.get("id") || "";
  }

  function publicStoreUrl(store) {
    const slug = String(store?.slug || store?.id || "").trim();
    return `${window.location.origin}/store/${encodeURIComponent(slug)}`;
  }

  function getCategories() {
    const cats = new Set();
    state.products.forEach((p) => {
      const c = String(p.category || "").trim();
      if (c) cats.add(c);
    });
    return ["All", ...Array.from(cats)];
  }

  function filteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.products.filter((p) => {
      const catOk = state.activeCategory === "All" || String(p.category || "").toLowerCase() === state.activeCategory.toLowerCase();
      if (!catOk) return false;
      if (!q) return true;
      return `${p.name || ""} ${p.category || ""} ${p.brand || ""}`.toLowerCase().includes(q);
    });
  }

  function renderProductsSection() {
    const grid = document.getElementById("sb-products-grid");
    const filtersEl = document.getElementById("sb-filters");
    if (filtersEl) {
      const cats = getCategories();
      filtersEl.innerHTML = cats.map((cat) => `
        <button type="button" class="sb-filter-btn ${state.activeCategory === cat ? "is-active" : ""}" data-sb-cat="${T.esc(cat)}">${T.esc(cat)}</button>
      `).join("");
      filtersEl.querySelectorAll("[data-sb-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeCategory = btn.getAttribute("data-sb-cat") || "All";
          renderProductsSection();
        });
      });
    }
    if (!grid) return;
    const list = filteredProducts();
    if (!list.length) {
      grid.innerHTML = `<div class="sb-empty">No products match your filter. Try another category or clear search.</div>`;
      return;
    }
    grid.innerHTML = list.map((p) => T.renderProductCard(p, { preview: false })).join("");
    grid.querySelectorAll("[data-sb-product-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.getAttribute("data-sb-product-id");
        const prod = state.products.find((p) => String(p.id) === String(pid));
        if (prod) openProductModal(prod);
      });
    });
  }

  function closeModal() {
    state.selectedProduct = null;
    const backdrop = document.getElementById("sb-modal-backdrop");
    if (backdrop) backdrop.hidden = true;
  }

  function openProductModal(product) {
    state.selectedProduct = product;
    const sizes = Array.isArray(product.sizes) && product.sizes.length
      ? product.sizes
      : (product.size ? [String(product.size)] : []);
    state.selectedSize = sizes[0] || "";

    const backdrop = document.getElementById("sb-modal-backdrop");
    const modal = document.getElementById("sb-modal");
    if (!backdrop || !modal) return;

    const price = Number(product.price_inr ?? product.price ?? 0);
    const img = String(product.image_url || product.image || "").trim();
    const stockRaw = product.stock_qty ?? product.stock;
    const outOfStock = stockRaw !== undefined && stockRaw !== null && Number(stockRaw) <= 0;
    const canReserve = true;

    modal.innerHTML = `
      <button type="button" class="sb-modal-close" id="sb-modal-close" aria-label="Close product details">×</button>
      <div class="sb-modal-media">
        ${img ? `<img src="${T.esc(img)}" alt="${T.esc(product.name)}" />` : `<span class="sb-product-placeholder-label">${T.esc(product.name)}</span>`}
      </div>
      <div class="sb-modal-body">
        ${product.category ? `<p class="sb-modal-cat">${T.esc(product.category)}</p>` : ""}
        <h2 class="sb-modal-title">${T.esc(product.name)}</h2>
        <p class="sb-modal-price">${T.esc(T.formatPrice(price))}</p>
        ${product.description ? `<p class="sb-modal-desc">${T.esc(product.description)}</p>` : ""}
        ${sizes.length ? `
          <div>
            <p class="sb-sizes-label">Select size</p>
            <div class="sb-sizes" role="group" aria-label="Available sizes">
              ${sizes.map((sz) => `
                <button type="button" class="sb-size-btn ${state.selectedSize === sz ? "is-active" : ""}" data-sb-size="${T.esc(sz)}">${T.esc(sz)}</button>
              `).join("")}
            </div>
          </div>
        ` : ""}
        <div class="sb-modal-actions">
          <button type="button" id="sb-modal-add-cart" class="sb-btn-brand" style="width:100%;height:44px;" ${outOfStock ? "disabled" : ""}>
            ${outOfStock ? "Out of stock" : "Add to cart"}
          </button>
          ${canReserve && !outOfStock ? `
            <button type="button" id="sb-modal-reserve" class="sb-btn-secondary" style="width:100%;">Reserve &amp; try in store</button>
          ` : ""}
        </div>
      </div>
    `;

    backdrop.hidden = false;
    document.getElementById("sb-modal-close")?.addEventListener("click", closeModal);
    modal.querySelectorAll("[data-sb-size]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedSize = btn.getAttribute("data-sb-size") || "";
        modal.querySelectorAll("[data-sb-size]").forEach((b) => b.classList.toggle("is-active", b === btn));
      });
    });

    document.getElementById("sb-modal-add-cart")?.addEventListener("click", () => {
      const itemId = String(product.id);
      const next = [...state.cart];
      const existing = next.find((x) => String(x.id) === itemId && String(x.size || "") === state.selectedSize);
      if (existing) {
        existing.quantity = Math.max(1, Number(existing.quantity || existing.qty || 1)) + 1;
        existing.qty = existing.quantity;
      } else {
        next.push({
          id: itemId,
          product_id: itemId,
          name: product.name,
          price,
          quantity: 1,
          qty: 1,
          size: state.selectedSize,
          image: img,
          storeId: state.store.id,
          store_id: state.store.id,
          storeName: state.store.name
        });
      }
      writeCart(next);
      showToast(`Added ${product.name} to cart`);
      closeModal();
    });

    document.getElementById("sb-modal-reserve")?.addEventListener("click", async () => {
      const btn = document.getElementById("sb-modal-reserve");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Reserving…";
      }
      try {
        const res = await window.MM_API.createReservation({
          product_id: product.id,
          store_id: state.store.id,
          product_name: product.name,
          product_image: img,
          store_name: state.store.name,
          price,
          size: state.selectedSize,
          qty: 1
        });
        showToast(`Reserved! Pickup code: ${res?.reservation?.otp_code || "Ready"}`);
        closeModal();
        setTimeout(() => { window.location.href = "/reservations.html"; }, 900);
      } catch (err) {
        if (/login required|401/i.test(String(err?.message || ""))) {
          window.location.href = `/signin.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
          return;
        }
        showToast(err?.message || "Could not reserve this item");
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Reserve & try in store";
        }
      }
    });
  }

  function renderFullPage() {
    const store = state.store;
    const t = T.normalizeTheme(store);
    const url = publicStoreUrl(store);
    const rawAddr = String(store.address || store.address_line || "").trim();
    const rawCity = String(store.city || "").trim();
    const addressLine = rawCity && !rawAddr.toLowerCase().includes(rawCity.toLowerCase())
      ? [rawAddr, rawCity].filter(Boolean).join(", ")
      : (rawAddr || rawCity);
    const hoursLine = store.show_hours !== false && store.hours ? store.hours : "";
    const metaParts = [addressLine, hoursLine, store.phone].filter(Boolean);
    const directionsTarget = store.latitude != null && store.longitude != null
      ? `${store.latitude},${store.longitude}`
      : addressLine;
    const directionsUrl = directionsTarget
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(directionsTarget)}`
      : "";

    document.title = `${store.name} | MallMaze`;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", t.brandColor);

    rootEl.className = "sb-root";
    rootEl.setAttribute("data-style", t.styleId);
    rootEl.setAttribute("style", T.themeStyleAttr(store));

    rootEl.innerHTML = `
      ${T.renderHeader(store, { preview: false, cartCount: cartCount(), searchQuery: state.searchQuery })}
      ${T.renderBanner(store, { preview: false })}
      ${T.renderFacts(store, { preview: false })}
      ${T.renderStorePhotos?.(store) || ""}

      <main id="shop" class="sb-shop">
        <div class="sb-container">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
            <h2 class="sb-section-title" style="margin:0;">Shop the store</h2>
            ${state.canEdit ? `<a href="/autoshelf.html?view=create&edit=${encodeURIComponent(store.id)}" class="sb-btn-explore">Edit storefront</a>` : ""}
          </div>
          <div id="sb-filters" class="sb-filters" role="tablist" aria-label="Filter products by category"></div>
          <div id="sb-products-grid" class="sb-products-grid"></div>
        </div>
      </main>

      <section id="visit" class="sb-visit">
        <div class="sb-container">
          <div class="sb-visit-card">
            <div class="sb-visit-copy">
              <h2>Visit ${T.esc(store.name)}</h2>
              <p>Scan to open this store on your phone.</p>
              ${metaParts.length ? `<div class="sb-visit-meta">${metaParts.map((m) => `<span>${T.esc(m)}</span>`).join("")}</div>` : ""}
              <div class="sb-visit-actions">${directionsUrl ? `<a href="${T.esc(directionsUrl)}" class="sb-btn-explore" target="_blank" rel="noopener noreferrer">Get directions</a>` : ""}${store.offers_scan_go !== false ? `<a href="/scan.html?store_id=${encodeURIComponent(store.id)}" class="sb-btn-brand">Open Scan &amp; Go</a>` : ""}</div>
            </div>
            <div class="sb-visit-qr-box">
              <canvas id="sb-visit-qr" width="112" height="112" aria-label="QR code for ${T.esc(store.name)}"></canvas>
            </div>
          </div>
        </div>
      </section>

      <footer class="sb-footer">
        <div class="sb-container sb-footer-inner">
          <span>${T.esc(store.name)} ·</span>
          ${hoursLine ? `<span>${T.esc(hoursLine)}</span>` : ""}
        </div>
      </footer>

      <nav class="sb-bottom-bar" aria-label="Mobile store navigation">
        <a href="#top" class="is-active">Home</a>
        <a href="#shop">Shop</a>
        <a href="#visit">Visit</a>
        <button type="button" id="sb-bottom-cart-btn">Cart <span id="sb-bottom-cart-count">${cartCount()}</span></button>
      </nav>

      <div id="sb-modal-backdrop" class="sb-modal-backdrop" hidden>
        <div id="sb-modal" class="sb-modal" role="dialog" aria-modal="true" aria-label="Product details"></div>
      </div>
    `;

    renderProductsSection();

    const qrCanvas = document.getElementById("sb-visit-qr");
    if (qrCanvas && window.MM_QR?.draw) {
      window.MM_QR.draw(qrCanvas, url, 240);
    }

    let searchDebounceTimer = null;
    const syncSearch = (val) => {
      state.searchQuery = val;
      const d = document.getElementById("sb-search-desktop");
      const m = document.getElementById("sb-search-mobile");
      if (d && d.value !== val) d.value = val;
      if (m && m.value !== val) m.value = val;
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => renderProductsSection(), 180);
    };
    document.getElementById("sb-search-desktop")?.addEventListener("input", (e) => syncSearch(e.target.value));
    document.getElementById("sb-search-mobile")?.addEventListener("input", (e) => syncSearch(e.target.value));

    const goCart = () => { window.location.href = "/cart.html"; };
    document.getElementById("sb-cart-btn")?.addEventListener("click", goCart);
    document.getElementById("sb-cart-btn-mobile")?.addEventListener("click", goCart);
    document.getElementById("sb-bottom-cart-btn")?.addEventListener("click", goCart);

    document.getElementById("sb-modal-backdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "sb-modal-backdrop") closeModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });
  }

  function renderError(msg) {
    rootEl.className = "sb-root";
    rootEl.innerHTML = `
      <header class="sb-header">
        <div class="sb-header-inner">
          <div class="sb-header-left">
            <span class="sb-logo is-placeholder">M</span>
            <span class="sb-store-name">Store unavailable</span>
          </div>
          <div class="sb-header-right">
            <a href="/" class="sb-btn-explore">Explore MallMaze</a>
          </div>
        </div>
      </header>
      <main class="sb-container" style="padding:72px 24px;text-align:center;">
        <h1 style="font-size:26px;font-weight:700;margin:0 0 10px;">${T.esc(msg)}</h1>
        <p style="color:#6b7280;margin:0 0 24px;">Check the store link or browse other local stores on MallMaze.</p>
        <a href="/" class="sb-btn-brand">Explore MallMaze</a>
      </main>
    `;
  }

  function renderSkeleton() {
    rootEl.className = "sb-root";
    rootEl.innerHTML = `
      <header class="sb-header">
        <div class="sb-header-inner">
          <div class="sb-header-left">
            <span class="sb-logo sb-skeleton" style="border:none;"></span>
            <span class="sb-skeleton" style="display:inline-block;width:140px;height:20px;"></span>
          </div>
          <div class="sb-header-right">
            <a href="/" class="sb-btn-explore">Explore MallMaze</a>
          </div>
        </div>
      </header>
      <section class="sb-banner sb-skeleton" style="border-radius:0;"></section>
      <main class="sb-shop">
        <div class="sb-container">
          <div class="sb-products-grid">
            ${Array.from({ length: 5 }).map(() => `
              <div>
                <div class="sb-skeleton" style="aspect-ratio:1/1;width:100%;margin-bottom:8px;"></div>
                <div class="sb-skeleton" style="height:14px;width:78%;margin-bottom:6px;"></div>
                <div class="sb-skeleton" style="height:14px;width:40%;"></div>
              </div>
            `).join("")}
          </div>
        </div>
      </main>
    `;
  }

  async function init() {
    // The dedicated storefront does not load main.js. Resolve an HttpOnly session
    // before choosing a local cart key so one signed-in account never reuses another's.
    if (!resolvedCartStorageKey && !sessionUserIdentity() && window.MM_API?.me &&
        (window.MM_API.token?.() || window.MM_API.usesHttpOnlyCookie?.())) {
      try {
        const auth = await window.MM_API.me();
        const identity = userIdentity(auth?.user);
        if (identity) {
          resolvedCartStorageKey = `mm_cart_v2_user:${encodeURIComponent(identity)}`;
          state.cart = readCart();
        }
      } catch { /* unauthenticated storefront visitors use the guest cart */ }
    }
    const key = resolveStoreKey();
    if (!key) {
      renderError("No store specified");
      return;
    }
    renderSkeleton();
    try {
      const data = await window.MM_API.storeBySlug(key);
      if (!data?.store) throw new Error("Store not found");
      state.store = data.store;
      state.products = Array.isArray(data.products) ? data.products : [];
      state.canEdit = Boolean(data.can_edit);
      renderFullPage();
    } catch (err) {
      renderError(err?.message || "Store not found");
    }
  }

  function userIdentity(user) {
    const identity = user?.id || user?.user_id || user?.sub || user?.email;
    return identity ? String(identity).trim().toLowerCase() : "";
  }

  function sessionUserIdentity() {
    try {
      const raw = sessionStorage.getItem("mm_user") || localStorage.getItem("mm_user");
      return userIdentity(raw ? JSON.parse(raw) : null);
    } catch { return ""; }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
