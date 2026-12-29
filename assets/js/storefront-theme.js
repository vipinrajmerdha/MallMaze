/* Shared branded storefront theme & component renderer
 * Reused identically by store.html (live page) and autoshelf.html?view=create (live preview).
 */
(function (global) {
  "use strict";

  const BRAND_PRESETS = [
    { id: "red", label: "Red", hex: "#d91f26" },
    { id: "cobalt", label: "Blue", hex: "#2545e6" },
    { id: "emerald", label: "Green", hex: "#0f766e" },
    { id: "amber", label: "Gold", hex: "#d97706" },
    { id: "charcoal", label: "Black", hex: "#111315" },
    { id: "plum", label: "Plum", hex: "#7e22ce" }
  ];

  const STYLE_PRESETS = [
    { id: "bold", label: "Bold", font: "'Poppins', system-ui, -apple-system, sans-serif", radius: "4px", desc: "Clean sans, sharp 4px corners" },
    { id: "elegant", label: "Elegant", font: "'Lora', Georgia, 'Times New Roman', serif", radius: "16px", desc: "Classic serif, soft 16px corners" },
    { id: "fresh", label: "Fresh", font: "'Nunito', 'Poppins', system-ui, sans-serif", radius: "999px", desc: "Rounded sans, pill buttons" }
  ];

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHex(color, fallback = "#d91f26") {
    const raw = String(color || "").trim();
    return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toLowerCase() : fallback;
  }

  /** Choose black (#111315) or white (#ffffff) text for best WCAG contrast on brand color */
  function contrastTextOn(hexColor) {
    const hex = safeHex(hexColor).slice(1);
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const toLin = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
    return lum > 0.42 ? "#111315" : "#ffffff";
  }

  function slugify(input) {
    return String(input || "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "store";
  }

  function formatPrice(val) {
    const num = Math.max(0, Number(val || 0));
    return "₹" + Math.round(num).toLocaleString("en-IN");
  }

  function normalizeTheme(store) {
    const brandColor = safeHex(store?.brand_color || store?.brandColor, "#d91f26");
    const styleId = String(store?.style_preset || store?.stylePreset || "bold").toLowerCase();
    const style = STYLE_PRESETS.find((s) => s.id === styleId) || STYLE_PRESETS[0];
    return {
      brandColor,
      onBrand: contrastTextOn(brandColor),
      styleId: style.id,
      font: style.font,
      radius: style.radius
    };
  }

  function themeStyleAttr(store) {
    const t = normalizeTheme(store);
    return `--store-brand:${t.brandColor};--store-on-brand:${t.onBrand};--store-font:${t.font};--store-radius:${t.radius};`;
  }

  function quickFactsList(store) {
    const facts = [];
    const showHours = store?.show_hours !== false;
    const hours = String(store?.hours || "").trim();
    if (showHours && hours) {
      facts.push(hours.toLowerCase().startsWith("open") ? hours : `Open ${hours}`);
    }
    if (store?.offers_delivery !== false && store?.offers_delivery !== undefined) {
      facts.push("Delivery today");
    } else if (store?.offers_delivery === undefined) {
      facts.push("Delivery today");
    }
    facts.push("Reserve & try in store");
    if (store?.offers_scan_go === true || store?.offers_scan_go === undefined) {
      facts.push("Scan & Go");
    }
    return facts;
  }

  function renderHeader(store, opts = {}) {
    const name = String(store?.name || "").trim() || "Your store name";
    const logoUrl = String(store?.logo_url || store?.logoUrl || "").trim();
    const initial = name.charAt(0).toUpperCase() || "S";
    const cartCount = Number(opts.cartCount || 0);
    const searchVal = String(opts.searchQuery || "");
    const showFull = !opts.preview;

    return `
      <header class="sb-header">
        <div class="sb-header-inner">
          <div class="sb-header-left">
            <a class="sb-brand-link" href="${opts.preview ? "javascript:void(0)" : "#top"}">
              <span class="sb-logo ${logoUrl || store?.name ? "" : "is-placeholder"}">
                ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(name)} logo" />` : esc(initial)}
              </span>
              <span class="sb-store-name">${esc(name)}</span>
            </a>
            ${showFull ? `
              <nav class="sb-nav-links" aria-label="Store navigation">
                <a href="#shop">Shop</a>
                <a href="#visit">Visit</a>
              </nav>
            ` : ""}
          </div>
          <div class="sb-header-right">
            ${showFull ? `
              <div class="sb-search-wrap">
                <input id="sb-search-desktop" class="sb-search-input" type="search" placeholder="Search this store" value="${esc(searchVal)}" autocomplete="off" aria-label="Search this store" />
              </div>
            ` : ""}
            <a href="/" class="sb-btn-explore">Explore MallMaze</a>
            ${showFull ? `
              <button type="button" id="sb-cart-btn" class="sb-btn-brand" aria-label="Open cart">Cart <span id="sb-cart-count">${cartCount}</span></button>
            ` : ""}
          </div>
          ${showFull ? `
            <div class="sb-header-mobile-search">
              <div class="sb-header-mobile-row">
                <button type="button" id="sb-cart-btn-mobile" class="sb-btn-brand">Cart <span id="sb-cart-count-mobile">${cartCount}</span></button>
              </div>
              <input id="sb-search-mobile" class="sb-search-input" type="search" placeholder="Search this store" value="${esc(searchVal)}" autocomplete="off" aria-label="Search this store" />
            </div>
          ` : ""}
        </div>
      </header>
    `;
  }

  function renderBanner(store, opts = {}) {
    const desktopBanner = String(store?.banner_url || store?.banner || "").trim();
    const phoneBanner = String(store?.phone_banner_url || store?.phoneBannerUrl || "").trim();
    const hasBanner = Boolean(desktopBanner || phoneBanner);
    const headline = String(store?.headline || "").trim() || (hasBanner ? String(store?.name || "Welcome") : "Your banner goes here");
    const ctaText = String(store?.cta_text || store?.ctaText || "Shop new arrivals").trim();

    return `
      <section id="top" class="sb-banner ${hasBanner ? "" : "is-placeholder"}" aria-label="${esc(store?.name || "Store")} banner">
        ${desktopBanner ? `<img class="sb-banner-img sb-banner-img--desktop ${phoneBanner ? "has-phone" : ""}" src="${esc(desktopBanner)}" alt="${esc(headline)}" />` : ""}
        ${phoneBanner ? `<img class="sb-banner-img sb-banner-img--phone" src="${esc(phoneBanner)}" alt="${esc(headline)}" />` : ""}
        ${hasBanner ? `<div class="sb-banner-scrim"></div>` : ""}
        <div class="sb-banner-content">
          <h1 class="sb-headline">${esc(headline)}</h1>
          ${!opts.preview && hasBanner ? `<a href="#shop" class="sb-btn-brand sb-banner-cta">${esc(ctaText)}</a>` : ""}
        </div>
      </section>
    `;
  }

  function renderFacts(store, opts = {}) {
    const facts = quickFactsList(store);
    if (!facts.length) return "";
    return `
      <div class="sb-facts" aria-label="Store details">
        <div class="sb-facts-inner">
          ${facts.map((fact, idx) => `
            ${opts.preview && idx > 0 ? `<span class="sb-fact-sep" aria-hidden="true">|</span>` : ""}
            <span class="sb-fact">${esc(fact)}</span>
          `).join("")}
        </div>
      </div>
    `;
  }

  function renderStorePhotos(store) {
    const photos = Array.isArray(store?.store_photos) ? store.store_photos.filter(Boolean).slice(0, 4) : [];
    if (!photos.length) return "";
    return `
      <section class="sb-shop-gallery" aria-label="Photos from ${esc(store?.name || "this store")}">
        <div class="sb-shop-gallery-inner">
          <div class="sb-shop-gallery-heading"><span>From the shop</span><strong>Take a look around</strong></div>
          <div class="sb-shop-gallery-grid">${photos.map((photo, index) => `<img src="${esc(photo)}" alt="${esc(store?.name || "Store")} shop photo ${index + 1}" loading="lazy" decoding="async" />`).join("")}</div>
        </div>
      </section>
    `;
  }

  function renderProductCard(product, opts = {}) {
    if (product?.placeholder) {
      return `
        <div class="sb-product-card is-placeholder" aria-hidden="true">
          <div class="sb-product-media">
            <span class="sb-product-placeholder-label">Your product</span>
          </div>
        </div>
      `;
    }
    const id = String(product.id || "");
    const name = String(product.name || "Product").trim();
    const price = Number(product.price_inr ?? product.price ?? 0);
    const img = String(product.image_url || product.image || "").trim();
    const stockRaw = product.stock_qty ?? product.stock;
    const outOfStock = stockRaw !== undefined && stockRaw !== null && Number(stockRaw) <= 0;

    return `
      <button type="button" class="sb-product-card" data-sb-product-id="${esc(id)}" ${opts.preview ? "tabindex='-1'" : ""}>
        <div class="sb-product-media">
          ${img ? `<img src="${esc(img)}" alt="${esc(name)}" loading="lazy" decoding="async" />` : `<span class="sb-product-placeholder-label">${esc(name.slice(0, 12))}</span>`}
          ${outOfStock && !opts.preview ? `<span class="sb-product-oos">Out of stock</span>` : ""}
        </div>
        <p class="sb-product-name">${esc(name)}</p>
        ${!opts.preview ? `<p class="sb-product-price">${esc(formatPrice(price))}</p>` : ""}
      </button>
    `;
  }

  function renderPreview(store, products, opts = {}) {
    const mode = opts.device === "phone" ? "phone" : "laptop";
    const t = normalizeTheme(store);
    const list = Array.isArray(products) && products.length
      ? products.slice(0, mode === "phone" ? 4 : 4)
      : [{ placeholder: true }, { placeholder: true }, { placeholder: true }, { placeholder: true }];

    const factsStore = opts.step === 1 || opts.step === 2 || opts.step === 3
      ? {
          ...store,
          offers_delivery: opts.includeFulfillment ? store.offers_delivery : false,
          offers_reserve: true,
          offers_scan_go: opts.includeFulfillment ? store.offers_scan_go : false
        }
      : store;

    return `
      <div class="sb-root sb-is-preview ${mode === "phone" ? "sb-preview-phone" : ""}" data-style="${esc(t.styleId)}" style="${esc(themeStyleAttr(store))}">
        ${renderHeader(store, { preview: true })}
        ${renderBanner(store, { preview: true })}
        ${renderFacts(factsStore, { preview: true })}
        ${renderStorePhotos(store)}
        <section class="sb-shop">
          <div class="sb-container">
            <div class="sb-products-grid">
              ${list.map((p) => renderProductCard(p, { preview: true })).join("")}
            </div>
          </div>
        </section>
      </div>
    `;
  }

  global.MM_STORE_THEME = {
    BRAND_PRESETS,
    STYLE_PRESETS,
    esc,
    safeHex,
    contrastTextOn,
    slugify,
    formatPrice,
    normalizeTheme,
    themeStyleAttr,
    quickFactsList,
    renderHeader,
    renderBanner,
    renderFacts,
    renderStorePhotos,
    renderProductCard,
    renderPreview
  };
})(window);
