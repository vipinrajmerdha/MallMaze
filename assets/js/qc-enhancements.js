/* MallMaze Quick-Commerce Enhancements (Steps 6, 7 & 8)
 * - Step 6: Full Search Screen with recent searches, thumbnails & bold match highlighting
 * - Step 7: Quick Sort/Filter chips + Split Two-Pane Bottom Sheet (Sort, Category, Brand, Price, Rating, Stock)
 * - Step 8: Buy Again drawer (real orders API + local history), skeleton loaders, keyboard access
 */
(function () {
  "use strict";

  const RECENT_KEY = "mm_recent_searches";
  const FALLBACK_IMG = "assets/media/hero-mall.jpg";

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatRupees(val) {
    const n = Math.max(0, Math.round(Number(val || 0)));
    return "₹" + n.toLocaleString("en-IN");
  }

  function highlightMatch(text, query) {
    const raw = String(text || "");
    const q = String(query || "").trim();
    if (!q) return esc(raw);
    const tokens = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!tokens.length) return esc(raw);
    const re = new RegExp(`(${tokens.join("|")})`, "ig");
    return esc(raw).replace(re, "<strong>$1</strong>");
  }

  function readRecent() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()).slice(0, 8) : [];
    } catch {
      return [];
    }
  }

  function writeRecent(q) {
    const clean = String(q || "").trim();
    if (!clean) return;
    const next = [clean, ...readRecent().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }

  function clearRecent() {
    try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
  }

  async function ensureCatalogData() {
    if (window.appData && Array.isArray(window.appData.products) && window.appData.products.length) {
      return window.appData;
    }
    try {
      if (window.MM_API?.catalog) {
        const res = await window.MM_API.catalog();
        if (res && Array.isArray(res.products)) {
          window.appData = res;
          return res;
        }
      }
    } catch { /* ignore */ }
    return { products: [], stores: [] };
  }

  /* =================================================================
   * STEP 6: Full Search Screen Overlay
   * ================================================================= */
  let searchOverlay = null;
  let searchInput = null;
  let searchBody = null;
  let searchTimer = null;
  let selectedIdx = -1;

  function buildSearchOverlay() {
    if (searchOverlay) return searchOverlay;
    const el = document.createElement("div");
    el.id = "qc-search-overlay";
    el.className = "qc-search-overlay";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-label", "Search MallMaze");
    el.innerHTML = `
      <div class="qc-search-panel">
        <form class="qc-search-head" id="qc-search-overlay-form" role="search">
          <button type="button" class="qc-search-back" id="qc-search-back" aria-label="Close search">
            <svg class="qc-icon qc-icon-md" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <div class="qc-search-field">
            <svg class="qc-icon qc-icon-sm" viewBox="0 0 24 24" style="color:#64748b"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <input id="qc-search-overlay-input" type="search" placeholder="Search products, brands, or stores..." autocomplete="off" aria-label="Search products, brands, or stores" />
            <button type="button" class="qc-search-clear" id="qc-search-clear" aria-label="Clear search" hidden>&times;</button>
          </div>
        </form>
        <div class="qc-search-body" id="qc-search-overlay-body" aria-live="polite"></div>
      </div>
    `;
    document.body.appendChild(el);
    searchOverlay = el;
    searchInput = el.querySelector("#qc-search-overlay-input");
    searchBody = el.querySelector("#qc-search-overlay-body");
    const clearBtn = el.querySelector("#qc-search-clear");

    el.addEventListener("click", (e) => {
      if (e.target === el) closeSearchOverlay();
    });
    el.querySelector("#qc-search-back").addEventListener("click", closeSearchOverlay);
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      clearBtn.hidden = true;
      selectedIdx = -1;
      renderSearchDefault();
      searchInput.focus();
    });

    el.querySelector("#qc-search-overlay-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = searchInput.value.trim();
      if (!q) return;
      writeRecent(q);
      window.location.href = `products.html?search=${encodeURIComponent(q)}`;
    });

    searchInput.addEventListener("input", () => {
      const q = searchInput.value;
      clearBtn.hidden = !q.length;
      selectedIdx = -1;
      clearTimeout(searchTimer);
      if (!q.trim()) {
        renderSearchDefault();
        return;
      }
      renderSearchSkeleton();
      searchTimer = setTimeout(() => renderSearchSuggestions(q.trim()), 120);
    });

    searchInput.addEventListener("keydown", (e) => {
      const items = Array.from(searchBody.querySelectorAll(".qc-suggestion-item"));
      if (e.key === "ArrowDown" && items.length) {
        e.preventDefault();
        selectedIdx = (selectedIdx + 1) % items.length;
        items.forEach((it, i) => it.classList.toggle("is-selected", i === selectedIdx));
        items[selectedIdx].scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp" && items.length) {
        e.preventDefault();
        selectedIdx = selectedIdx <= 0 ? items.length - 1 : selectedIdx - 1;
        items.forEach((it, i) => it.classList.toggle("is-selected", i === selectedIdx));
        items[selectedIdx].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && selectedIdx >= 0 && items[selectedIdx]) {
        e.preventDefault();
        items[selectedIdx].click();
      } else if (e.key === "Escape") {
        closeSearchOverlay();
      }
    });

    return el;
  }

  function renderSearchSkeleton() {
    searchBody.innerHTML = Array.from({ length: 4 }).map(() => `
      <div style="display:flex;align-items:center;gap:12px;padding:9px 10px;">
        <div class="qc-skeleton" style="width:44px;height:44px;border-radius:8px;flex-shrink:0;"></div>
        <div style="flex:1">
          <div class="qc-skeleton" style="height:14px;width:68%;margin-bottom:6px;"></div>
          <div class="qc-skeleton" style="height:11px;width:36%;"></div>
        </div>
      </div>
    `).join("");
  }

  function renderSearchDefault() {
    const recents = readRecent();
    const popular = ["Grocery", "Electronics", "Fashion", "Sports", "Beauty", "Home & Living", "Deals"];
    searchBody.innerHTML = `
      ${recents.length ? `
        <div class="qc-search-section">
          <div class="qc-search-section-head">
            <h3 class="qc-search-section-title">Recent searches</h3>
            <button type="button" class="qc-search-section-action" id="qc-clear-recents">Clear all</button>
          </div>
          <div class="qc-recent-list">
            ${recents.map((term) => `
              <button type="button" class="qc-recent-chip" data-qc-term="${esc(term)}">
                <svg class="qc-icon qc-icon-sm" viewBox="0 0 24 24" style="color:#64748b"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                <span>${esc(term)}</span>
              </button>
            `).join("")}
          </div>
        </div>
      ` : ""}
      <div class="qc-search-section">
        <div class="qc-search-section-head">
          <h3 class="qc-search-section-title">Browse categories</h3>
        </div>
        <div class="qc-recent-list">
          ${popular.map((cat) => `
            <a class="qc-recent-chip" style="text-decoration:none;" href="${cat === "Deals" ? "deals.html" : `products.html?category=${encodeURIComponent(cat)}`}">
              <span>${esc(cat)}</span>
            </a>
          `).join("")}
        </div>
      </div>
    `;
    searchBody.querySelector("#qc-clear-recents")?.addEventListener("click", () => {
      clearRecent();
      renderSearchDefault();
    });
    searchBody.querySelectorAll("[data-qc-term]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const term = btn.getAttribute("data-qc-term") || "";
        writeRecent(term);
        window.location.href = `products.html?search=${encodeURIComponent(term)}`;
      });
    });
  }

  async function renderSearchSuggestions(query) {
    const data = await ensureCatalogData();
    const q = query.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const matchAll = (str) => {
      const hay = String(str || "").toLowerCase();
      return tokens.every((t) => hay.includes(t));
    };

    const products = (data.products || []).filter((p) =>
      matchAll(`${p.name || ""} ${p.brand || ""} ${p.category || ""} ${p.storeName || p.store_name || ""}`)
    ).slice(0, 8);

    const stores = (data.stores || []).filter((s) =>
      matchAll(`${s.name || ""} ${s.category || ""} ${s.area || ""} ${s.city || ""}`)
    ).slice(0, 4);

    if (!products.length && !stores.length) {
      searchBody.innerHTML = `
        <div class="qc-empty">
          <h3>No matches for "${esc(query)}"</h3>
          <p>Try a simpler word, check spelling, or browse all products.</p>
          <a href="products.html?search=${encodeURIComponent(query)}" class="qc-btn qc-btn-primary">Search full catalog</a>
        </div>
      `;
      return;
    }

    searchBody.innerHTML = `
      ${products.length ? `
        <div class="qc-search-section">
          <div class="qc-search-section-head">
            <h3 class="qc-search-section-title">Products</h3>
            <a class="qc-search-section-action" style="text-decoration:none;" href="products.html?search=${encodeURIComponent(query)}">See all</a>
          </div>
          <div class="qc-suggestion-list">
            ${products.map((p) => {
              const img = p.image || p.image_url || FALLBACK_IMG;
              const price = Number(p.price ?? p.price_inr ?? 0);
              const storeName = p.storeName || p.store_name || p.category || "Local store";
              return `
                <a class="qc-suggestion-item" href="product.html?id=${encodeURIComponent(String(p.id))}" data-qc-save="${esc(query)}">
                  <img class="qc-suggestion-thumb" src="${esc(img)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_IMG}'" />
                  <div class="qc-suggestion-copy">
                    <p class="qc-suggestion-title">${highlightMatch(p.name || "Product", query)}</p>
                    <p class="qc-suggestion-meta">${highlightMatch(storeName, query)}</p>
                  </div>
                  <span class="qc-suggestion-price">${esc(formatRupees(price))}</span>
                </a>
              `;
            }).join("")}
          </div>
        </div>
      ` : ""}
      ${stores.length ? `
        <div class="qc-search-section">
          <div class="qc-search-section-head">
            <h3 class="qc-search-section-title">Local Stores</h3>
          </div>
          <div class="qc-suggestion-list">
            ${stores.map((s) => {
              const img = s.logo_url || s.image || s.image_url || FALLBACK_IMG;
              const slugOrId = s.slug || s.id;
              return `
                <a class="qc-suggestion-item" href="store/${encodeURIComponent(String(slugOrId))}" data-qc-save="${esc(query)}">
                  <img class="qc-suggestion-thumb" src="${esc(img)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_IMG}'" />
                  <div class="qc-suggestion-copy">
                    <p class="qc-suggestion-title">${highlightMatch(s.name || "Store", query)}</p>
                    <p class="qc-suggestion-meta">${esc(s.category || "Store")}${s.city ? " · " + esc(s.city) : ""}</p>
                  </div>
                </a>
              `;
            }).join("")}
          </div>
        </div>
      ` : ""}
    `;

    searchBody.querySelectorAll("[data-qc-save]").forEach((link) => {
      link.addEventListener("click", () => writeRecent(link.getAttribute("data-qc-save") || ""));
    });
  }

  function openSearchOverlay(initialValue = "") {
    buildSearchOverlay();
    searchInput.value = initialValue;
    searchOverlay.querySelector("#qc-search-clear").hidden = !initialValue.length;
    selectedIdx = -1;
    searchOverlay.classList.add("is-open");
    document.body.classList.add("qc-overlay-open");
    if (initialValue.trim()) renderSearchSuggestions(initialValue.trim());
    else renderSearchDefault();
    setTimeout(() => searchInput.focus(), 60);
  }

  function closeSearchOverlay() {
    if (!searchOverlay) return;
    searchOverlay.classList.remove("is-open");
    document.body.classList.remove("qc-overlay-open");
  }

  function bindHeaderSearchTrigger() {
    const isSearchTrigger = (el) => el && (el.id === "sm-nav-search-input" || el.id === "search-hero");
    document.addEventListener("focusin", (e) => {
      const target = e.target;
      if (isSearchTrigger(target)) {
        e.preventDefault();
        const val = target.value || "";
        target.blur();
        openSearchOverlay(val);
      }
    });
    document.addEventListener("click", (e) => {
      const target = e.target.closest("#sm-nav-search-input, #search-hero");
      if (target) {
        e.preventDefault();
        openSearchOverlay(target.value || "");
      }
    });
    document.addEventListener("submit", (e) => {
      if (e.target && e.target.id === "qc-hero-search-form") {
        e.preventDefault();
        const input = e.target.querySelector("#search-hero");
        openSearchOverlay(input?.value || "");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (document.activeElement?.tagName || "").toLowerCase();
        if (["input", "textarea", "select"].includes(tag)) return;
        e.preventDefault();
        openSearchOverlay("");
      } else if (e.key === "Escape" && searchOverlay?.classList.contains("is-open")) {
        closeSearchOverlay();
      }
    });
  }

  /* =================================================================
   * STEP 7: Quick Sort/Filter Chips + Split Two-Pane Bottom Sheet
   * ================================================================= */
  let filterOverlay = null;
  let activeSheetSection = "sort";

  function initSortFilterSheet() {
    const file = (location.pathname.split("/").pop() || "").toLowerCase();
    if (file !== "products.html") return;
    const resultsSection = document.querySelector(".product-results");
    const catSelect = document.getElementById("product-category-filter");
    const sortSelect = document.getElementById("product-sort-filter");
    const minInput = document.getElementById("product-min-price");
    const maxInput = document.getElementById("product-max-price");
    const stockCheck = document.getElementById("product-in-stock");
    const brandWrap = document.getElementById("product-brand-options");
    if (!resultsSection || !catSelect || !sortSelect || document.body.dataset.qcSheetReady === "1") return;
    document.body.dataset.qcSheetReady = "1";

    // Hide bulky duplicate search & popular chips bar on products.html (single-line header search + Filters button handles all)
    const oldSearchForm = document.getElementById("product-search-form");
    if (oldSearchForm) oldSearchForm.style.display = "none";
    const popularBar = document.getElementById("product-popular-searches");
    if (popularBar) popularBar.style.display = "none";
    const oldChipsBar = document.getElementById("qc-sf-chips");
    if (oldChipsBar) oldChipsBar.remove();

    const countActiveFilters = () => {
      let n = 0;
      if (catSelect.value) n += 1;
      if (sortSelect.value && sortSelect.value !== "rec") n += 1;
      if (minInput?.value) n += 1;
      if (maxInput?.value) n += 1;
      if (stockCheck?.checked) n += 1;
      const rating = document.querySelector('input[name="product-rating-filter"]:checked');
      if (rating && Number(rating.value) > 0) n += 1;
      if (brandWrap) n += brandWrap.querySelectorAll('input[type="checkbox"]:checked').length;
      return n;
    };

    const renderChipsBar = () => {
      const count = countActiveFilters();
      const filterBtn = document.getElementById("qc-inline-filters-btn");
      if (filterBtn) {
        filterBtn.classList.toggle("is-active", count > 0);
        filterBtn.innerHTML = `
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>
          <span>Filters</span>
          ${count > 0 ? `<span class="qc-sf-badge">${count}</span>` : ""}
        `;
      }
    };

    document.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-sf-open]");
      if (!openBtn) return;
      e.preventDefault();
      openFilterSheet(openBtn.getAttribute("data-sf-open") || "sort");
    });

    function buildFilterSheet() {
      if (filterOverlay) return filterOverlay;
      const overlay = document.createElement("div");
      overlay.id = "qc-filter-sheet-overlay";
      overlay.className = "qc-sheet-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "Sort and filter products");
      overlay.innerHTML = `
        <div class="qc-filter-sheet">
          <div class="qc-sheet-head">
            <h2 class="qc-sheet-title">Sort &amp; Filters</h2>
            <button type="button" class="qc-sheet-close" id="qc-sheet-close" aria-label="Close filters">&times;</button>
          </div>
          <div class="qc-sheet-body">
            <div class="qc-sheet-nav" id="qc-sheet-nav" role="tablist"></div>
            <div class="qc-sheet-pane" id="qc-sheet-pane"></div>
          </div>
          <div class="qc-sheet-foot">
            <button type="button" class="qc-btn qc-btn-outline" id="qc-sheet-clear">Clear all</button>
            <button type="button" class="qc-btn qc-btn-primary" id="qc-sheet-apply">Show results</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      filterOverlay = overlay;

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeFilterSheet();
      });
      overlay.querySelector("#qc-sheet-close").addEventListener("click", closeFilterSheet);
      overlay.querySelector("#qc-sheet-clear").addEventListener("click", () => {
        const clearBtn = document.getElementById("clear-pending-product-filters") || document.getElementById("clear-all-product-filters");
        clearBtn?.click();
        sortSelect.value = "rec";
        sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
        renderSheetContents();
        updateSheetResultCount();
      });
      overlay.querySelector("#qc-sheet-apply").addEventListener("click", () => {
        const applyBtn = document.getElementById("apply-product-filters");
        if (applyBtn && window.matchMedia("(max-width: 767px)").matches) {
          applyBtn.click();
        }
        renderChipsBar();
        closeFilterSheet();
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && overlay.classList.contains("is-open")) closeFilterSheet();
      });
      return overlay;
    }

    function updateSheetResultCount() {
      const btn = filterOverlay?.querySelector("#qc-sheet-apply");
      if (!btn) return;
      const metaStrong = document.querySelector("#products-meta strong");
      const liveNumRaw = document.getElementById("product-filter-result-count")?.textContent?.trim();
      const liveNum = liveNumRaw && /^\d+$/.test(liveNumRaw) ? Number(liveNumRaw) : null;
      const fallbackText = metaStrong?.textContent?.trim() || "";
      let label = fallbackText || "results";
      if (window.matchMedia("(max-width: 767px)").matches && liveNum !== null && (liveNum > 0 || !fallbackText)) {
        label = `${liveNum} ${liveNum === 1 ? "product" : "products"}`;
      }
      btn.textContent = `Show ${label}`;
    }

    function renderSheetContents() {
      if (!filterOverlay) return;
      const nav = filterOverlay.querySelector("#qc-sheet-nav");
      const pane = filterOverlay.querySelector("#qc-sheet-pane");
      const ratingEl = document.querySelector('input[name="product-rating-filter"]:checked');
      const checkedBrands = brandWrap ? Array.from(brandWrap.querySelectorAll('input[type="checkbox"]:checked')).length : 0;

      const sections = [
        { id: "sort", label: "Sort", active: sortSelect.value !== "rec" },
        { id: "category", label: "Category", active: Boolean(catSelect.value) },
        { id: "brand", label: "Brand", active: checkedBrands > 0 },
        { id: "price", label: "Price", active: Boolean(minInput?.value || maxInput?.value) },
        { id: "rating", label: "Rating", active: Boolean(ratingEl && Number(ratingEl.value) > 0) },
        { id: "stock", label: "Availability", active: Boolean(stockCheck?.checked) }
      ];

      nav.innerHTML = sections.map((s) => `
        <button type="button" role="tab" aria-selected="${activeSheetSection === s.id}" class="qc-sheet-nav-btn ${activeSheetSection === s.id ? "is-active" : ""}" data-sheet-sec="${s.id}">
          <span>${esc(s.label)}</span>
          ${s.active ? `<span class="qc-sheet-dot" aria-hidden="true"></span>` : ""}
        </button>
      `).join("");

      nav.querySelectorAll("[data-sheet-sec]").forEach((b) => {
        b.addEventListener("click", () => {
          activeSheetSection = b.getAttribute("data-sheet-sec");
          renderSheetContents();
        });
      });

      if (activeSheetSection === "sort") {
        const opts = [
          { v: "rec", l: "Recommended" },
          { v: "price_asc", l: "Price: Low to High" },
          { v: "price_desc", l: "Price: High to Low" },
          { v: "discount", l: "Highest Discount" },
          { v: "rating_desc", l: "Top Customer Rating" }
        ];
        pane.innerHTML = opts.map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-sheet-sort" value="${o.v}" ${sortSelect.value === o.v ? "checked" : ""} />
            <span>${esc(o.l)}</span>
          </label>
        `).join("");
        pane.querySelectorAll('input[name="qc-sheet-sort"]').forEach((r) => {
          r.addEventListener("change", () => {
            sortSelect.value = r.value;
            sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
            updateSheetResultCount();
            renderChipsBar();
          });
        });
      } else if (activeSheetSection === "category") {
        const opts = Array.from(catSelect.options);
        pane.innerHTML = opts.map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-sheet-cat" value="${esc(o.value)}" ${catSelect.value === o.value ? "checked" : ""} />
            <span>${esc(o.textContent)}</span>
          </label>
        `).join("");
        pane.querySelectorAll('input[name="qc-sheet-cat"]').forEach((r) => {
          r.addEventListener("change", () => {
            catSelect.value = r.value;
            catSelect.dispatchEvent(new Event("change", { bubbles: true }));
            updateSheetResultCount();
            renderSheetContents();
          });
        });
      } else if (activeSheetSection === "brand") {
        const boxes = brandWrap ? Array.from(brandWrap.querySelectorAll('input[type="checkbox"]')) : [];
        if (!boxes.length) {
          pane.innerHTML = `<p style="color:#64748b;font-size:13px;">No brand options available for these products.</p>`;
        } else {
          pane.innerHTML = boxes.map((cb) => `
            <label class="qc-sheet-option">
              <input type="checkbox" data-qc-brand="${esc(cb.value)}" ${cb.checked ? "checked" : ""} />
              <span>${esc(cb.value)}</span>
            </label>
          `).join("");
          pane.querySelectorAll("[data-qc-brand]").forEach((cb) => {
            cb.addEventListener("change", () => {
              const target = brandWrap.querySelector(`input[type="checkbox"][value="${CSS.escape(cb.getAttribute("data-qc-brand"))}"]`);
              if (target) {
                target.checked = cb.checked;
                target.dispatchEvent(new Event("change", { bubbles: true }));
              }
              updateSheetResultCount();
              renderSheetContents();
            });
          });
        }
      } else if (activeSheetSection === "price") {
        const presets = [
          { label: "Under ₹500", min: "", max: "500" },
          { label: "₹500–₹2,000", min: "500", max: "2000" },
          { label: "₹2,000–₹5,000", min: "2000", max: "5000" },
          { label: "Above ₹5,000", min: "5000", max: "" }
        ];
        pane.innerHTML = `
          <div class="qc-price-preset-grid">
            ${presets.map((p) => `
              <button type="button" class="qc-chip ${String(minInput?.value || "") === p.min && String(maxInput?.value || "") === p.max ? "is-active" : ""}" data-pmin="${p.min}" data-pmax="${p.max}">${esc(p.label)}</button>
            `).join("")}
          </div>
          <div class="qc-price-row">
            <label>Min (₹)<input type="number" id="qc-sheet-min" min="0" inputmode="numeric" value="${esc(minInput?.value || "")}" placeholder="0" /></label>
            <label>Max (₹)<input type="number" id="qc-sheet-max" min="0" inputmode="numeric" value="${esc(maxInput?.value || "")}" placeholder="Any" /></label>
          </div>
        `;
        pane.querySelectorAll("[data-pmin]").forEach((btn) => {
          btn.addEventListener("click", () => {
            if (minInput) { minInput.value = btn.getAttribute("data-pmin"); minInput.dispatchEvent(new Event("change", { bubbles: true })); }
            if (maxInput) { maxInput.value = btn.getAttribute("data-pmax"); maxInput.dispatchEvent(new Event("change", { bubbles: true })); }
            updateSheetResultCount();
            renderSheetContents();
          });
        });
        pane.querySelector("#qc-sheet-min")?.addEventListener("input", (e) => {
          if (minInput) { minInput.value = e.target.value; minInput.dispatchEvent(new Event("change", { bubbles: true })); }
          updateSheetResultCount();
        });
        pane.querySelector("#qc-sheet-max")?.addEventListener("input", (e) => {
          if (maxInput) { maxInput.value = e.target.value; maxInput.dispatchEvent(new Event("change", { bubbles: true })); }
          updateSheetResultCount();
        });
      } else if (activeSheetSection === "rating") {
        const currVal = ratingEl ? Number(ratingEl.value) : 0;
        pane.innerHTML = [
          { v: 0, l: "Any rating" },
          { v: 4, l: "4★ & above" },
          { v: 3, l: "3★ & above" }
        ].map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-sheet-rating" value="${o.v}" ${currVal === o.v ? "checked" : ""} />
            <span>${esc(o.l)}</span>
          </label>
        `).join("");
        pane.querySelectorAll('input[name="qc-sheet-rating"]').forEach((r) => {
          r.addEventListener("change", () => {
            const target = document.querySelector(`input[name="product-rating-filter"][value="${r.value}"]`);
            if (target) {
              target.checked = true;
              target.dispatchEvent(new Event("change", { bubbles: true }));
            }
            updateSheetResultCount();
            renderSheetContents();
          });
        });
      } else if (activeSheetSection === "stock") {
        pane.innerHTML = `
          <label class="qc-sheet-option">
            <input type="checkbox" id="qc-sheet-stock" ${stockCheck?.checked ? "checked" : ""} />
            <span>Hide out-of-stock products</span>
          </label>
        `;
        pane.querySelector("#qc-sheet-stock")?.addEventListener("change", (e) => {
          if (stockCheck) {
            stockCheck.checked = e.target.checked;
            stockCheck.dispatchEvent(new Event("change", { bubbles: true }));
          }
          updateSheetResultCount();
          renderSheetContents();
        });
      }
      updateSheetResultCount();
    }

    function openFilterSheet(section = "sort") {
      activeSheetSection = section;
      buildFilterSheet();
      renderSheetContents();
      filterOverlay.classList.add("is-open");
      document.body.classList.add("qc-overlay-open");
    }

    function closeFilterSheet() {
      if (!filterOverlay) return;
      filterOverlay.classList.remove("is-open");
      document.body.classList.remove("qc-overlay-open");
    }

    renderChipsBar();
    document.addEventListener("change", (e) => {
      if (e.target && e.target.closest("#product-filter-panel, #product-sort-filter")) {
        renderChipsBar();
      }
    });
  }

  /* =================================================================
   * STEP 8: Buy Again Drawer (Real Orders API + Local History)
   * ================================================================= */
  let buyAgainOverlay = null;

  function addItemToLocalCart(item) {
    try {
      const storageKey = typeof window.MM_GET_CART_STORAGE_KEY === "function"
        ? window.MM_GET_CART_STORAGE_KEY()
        : "mm_cart_v2_guest";
      const cart = JSON.parse(localStorage.getItem(storageKey) || "[]");
      const list = Array.isArray(cart) ? cart : [];
      const id = String(item.product_id || item.id || "");
      const idx = list.findIndex((c) => String(c.product_id || c.id || "") === id);
      if (idx >= 0) list[idx].quantity = Number(list[idx].quantity || 1) + 1;
      else list.push({
        id,
        product_id: id,
        store_id: item.store_id || item.storeId || "",
        name: item.name || "Item",
        price: Number(item.price || 0),
        image: item.image || FALLBACK_IMG,
        quantity: 1
      });
      localStorage.setItem(storageKey, JSON.stringify(list));
      if (window.MM_API?.saveCart && (window.MM_API.token?.() || window.MM_API.usesHttpOnlyCookie?.())) {
        window.MM_API.saveCart(list).catch(() => {});
      }
    } catch { /* ignore */ }
  }

  async function openBuyAgainDrawer() {
    if (!buyAgainOverlay) {
      const el = document.createElement("div");
      el.id = "qc-buyagain-overlay";
      el.className = "qc-sheet-overlay";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-modal", "true");
      el.setAttribute("aria-label", "Buy again");
      el.innerHTML = `
        <div class="qc-filter-sheet" style="height:min(70vh,560px);">
          <div class="qc-sheet-head">
            <h2 class="qc-sheet-title">Buy again</h2>
            <button type="button" class="qc-sheet-close" id="qc-buyagain-close" aria-label="Close">&times;</button>
          </div>
          <div class="qc-sheet-pane" id="qc-buyagain-body" style="flex:1;padding:14px 16px;"></div>
        </div>
      `;
      document.body.appendChild(el);
      buyAgainOverlay = el;
      el.addEventListener("click", (e) => { if (e.target === el) closeBuyAgainDrawer(); });
      el.querySelector("#qc-buyagain-close").addEventListener("click", closeBuyAgainDrawer);
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && el.classList.contains("is-open")) closeBuyAgainDrawer();
      });
    }

    const body = buyAgainOverlay.querySelector("#qc-buyagain-body");
    buyAgainOverlay.classList.add("is-open");
    document.body.classList.add("qc-overlay-open");

    body.innerHTML = Array.from({ length: 3 }).map(() => `
      <div class="qc-skeleton" style="height:68px;border-radius:12px;margin-bottom:10px;"></div>
    `).join("");

    const seen = new Map();
    const collect = (orders) => {
      (orders || []).forEach((o) => {
        (o.items || []).forEach((it) => {
          const key = String(it.product_id || it.id || it.name || "").trim();
          if (!key || seen.has(key)) return;
          const unitPrice = it.unit_amount_paise ? Math.round(it.unit_amount_paise / 100) : Number(it.price || it.price_inr || 0);
          seen.set(key, {
            id: key,
            product_id: it.product_id || it.id || key,
            store_id: it.store_id || it.storeId || "",
            name: it.name || "Product",
            price: unitPrice,
            image: it.image || it.image_url || FALLBACK_IMG
          });
        });
      });
    };

    try {
      if (window.MM_API?.orders && (window.MM_API.token?.() || window.MM_API.usesHttpOnlyCookie?.())) {
        const res = await window.MM_API.orders();
        collect(res?.orders || []);
      }
    } catch { /* ignore */ }
    try {
      const localOrders = JSON.parse(localStorage.getItem("mm_orders") || "[]");
      collect(localOrders);
    } catch { /* ignore */ }

    const items = Array.from(seen.values());
    if (!items.length) {
      body.innerHTML = `
        <div class="qc-empty">
          <h3>Nothing to buy again yet</h3>
          <p>Items from your past orders will appear here for one-tap reordering.</p>
          <a href="products.html" class="qc-btn qc-btn-primary">Explore products</a>
        </div>
      `;
      return;
    }

    body.innerHTML = items.map((it, idx) => `
      <div class="qc-buyagain-item">
        <img src="${esc(it.image)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${FALLBACK_IMG}'" />
        <div class="qc-buyagain-info">
          <p class="qc-buyagain-name">${esc(it.name)}</p>
          <p class="qc-buyagain-meta">${esc(formatRupees(it.price))}</p>
        </div>
        <button type="button" class="qc-btn qc-btn-brand" style="min-height:34px;padding:0 12px;font-size:12px;" data-qc-readd="${idx}">+ Add</button>
      </div>
    `).join("");

    body.querySelectorAll("[data-qc-readd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = items[Number(btn.getAttribute("data-qc-readd"))];
        if (!it) return;
        addItemToLocalCart(it);
        btn.textContent = "Added ✓";
        btn.disabled = true;
      });
    });
  }

  function closeBuyAgainDrawer() {
    if (!buyAgainOverlay) return;
    buyAgainOverlay.classList.remove("is-open");
    document.body.classList.remove("qc-overlay-open");
  }

  function bindBuyAgainTriggers() {
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-qc-open-buyagain]");
      if (!btn) return;
      e.preventDefault();
      openBuyAgainDrawer();
    });
  }

  /* =================================================================
   * Deals, Local Stores & Malls Split Two-Pane Filter Sheet (reuses Step 7 modal)
   * ================================================================= */
  function initDealsAndStoresFilterSheet() {
    const file = (location.pathname.split("/").pop() || "").toLowerCase();
    const isDeals = file === "deals.html";
    const isStores = file === "autoshelf.html" && new URLSearchParams(location.search).get("view") === "stores";
    const isMalls = file === "malls.html";
    if (!isDeals && !isStores && !isMalls) return;
    if (document.body.dataset.qcAltSheetReady === "1") return;

    const dealCat = isDeals ? document.getElementById("deals-category-filter") : null;
    const dealDisc = isDeals ? document.getElementById("deals-discount-filter") : null;
    const dealSort = isDeals ? document.getElementById("deals-sort-filter") : null;
    const dealClear = isDeals ? document.getElementById("clear-deal-filters") : null;

    const storeCity = isStores ? document.getElementById("store-directory-city") : null;
    const storeSort = isStores ? document.getElementById("store-directory-sort") : null;
    const storeChips = isStores ? Array.from(document.querySelectorAll(".sd-filter-chip[data-category-filter]")) : [];

    const mallCity = isMalls ? document.getElementById("mall-city-filter") : null;
    const mallSort = isMalls ? document.getElementById("mall-sort-filter") : null;
    const mallClear = isMalls ? document.getElementById("clear-mall-filters") : null;

    if (isDeals && (!dealCat || !dealDisc || !dealSort)) return;
    if (isStores && !storeCity && !storeSort && !storeChips.length) return;
    if (isMalls && (!mallCity || !mallSort)) return;
    document.body.dataset.qcAltSheetReady = "1";

    let sec = "sort";
    let overlay = null;

    const activeCount = () => {
      let n = 0;
      if (isDeals) {
        if (dealCat?.value) n++;
        if (dealDisc?.value) n++;
        if (dealSort?.value && dealSort.value !== "discount") n++;
      } else if (isMalls) {
        if (mallCity?.value) n++;
        if (mallSort?.value && mallSort.value !== "popular") n++;
      } else {
        if (storeCity?.value && storeCity.value !== "all") n++;
        if (storeSort?.value && storeSort.value !== "name") n++;
        const activeChip = document.querySelector(".sd-filter-chip.active[data-category-filter]");
        if (activeChip && activeChip.getAttribute("data-category-filter") !== "all") n++;
      }
      return n;
    };

    const syncHeaderBtn = () => {
      const btn = document.getElementById("qc-inline-filters-btn");
      if (!btn) return;
      const c = activeCount();
      btn.classList.toggle("is-active", c > 0);
      btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg><span>Filters</span>${c > 0 ? `<span class="qc-sf-badge">${c}</span>` : ""}`;
    };

    const updateApplyText = () => {
      const btn = overlay?.querySelector("#qc-alt-sheet-apply");
      if (!btn) return;
      const txt = isDeals
        ? (document.getElementById("deals-result-count")?.textContent?.trim() || "offers")
        : isMalls
          ? (document.getElementById("mall-result-count")?.textContent?.trim() || "malls")
          : (document.getElementById("store-directory-count")?.textContent?.trim() || "stores");
      btn.textContent = `Show ${txt}`;
    };

    const render = () => {
      if (!overlay) return;
      const nav = overlay.querySelector("#qc-alt-sheet-nav");
      const pane = overlay.querySelector("#qc-alt-sheet-pane");
      const sections = isDeals
        ? [
            { id: "sort", label: "Sort", active: Boolean(dealSort?.value && dealSort.value !== "discount") },
            { id: "category", label: "Category", active: Boolean(dealCat?.value) },
            { id: "discount", label: "Discount", active: Boolean(dealDisc?.value) }
          ]
        : isMalls
          ? [
              { id: "sort", label: "Sort", active: Boolean(mallSort?.value && mallSort.value !== "popular") },
              { id: "city", label: "City", active: Boolean(mallCity?.value) }
            ]
          : [
              { id: "sort", label: "Sort", active: Boolean(storeSort?.value && storeSort.value !== "name") },
              { id: "category", label: "Category", active: Boolean(document.querySelector('.sd-filter-chip.active[data-category-filter]:not([data-category-filter="all"])')) },
              { id: "city", label: "City", active: Boolean(storeCity?.value && storeCity.value !== "all") }
            ];

      nav.innerHTML = sections.map((s) => `
        <button type="button" role="tab" aria-selected="${sec === s.id}" class="qc-sheet-nav-btn ${sec === s.id ? "is-active" : ""}" data-alt-sec="${s.id}">
          <span>${esc(s.label)}</span>
          ${s.active ? `<span class="qc-sheet-dot" aria-hidden="true"></span>` : ""}
        </button>
      `).join("");
      nav.querySelectorAll("[data-alt-sec]").forEach((b) => {
        b.addEventListener("click", () => { sec = b.getAttribute("data-alt-sec"); render(); });
      });

      if (isDeals) {
        const src = sec === "category" ? dealCat : sec === "discount" ? dealDisc : dealSort;
        const opts = Array.from(src.options || []);
        pane.innerHTML = opts.map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-alt-${sec}" value="${esc(o.value)}" ${src.value === o.value ? "checked" : ""} />
            <span>${esc(o.textContent)}</span>
          </label>
        `).join("");
        pane.querySelectorAll(`input[name="qc-alt-${sec}"]`).forEach((r) => {
          r.addEventListener("change", () => {
            src.value = r.value;
            src.dispatchEvent(new Event("change", { bubbles: true }));
            syncHeaderBtn();
            render();
            setTimeout(updateApplyText, 80);
          });
        });
      } else if (isMalls) {
        const src = sec === "city" ? mallCity : mallSort;
        const opts = Array.from(src?.options || []);
        pane.innerHTML = opts.map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-alt-${sec}" value="${esc(o.value)}" ${src.value === o.value ? "checked" : ""} />
            <span>${esc(o.textContent)}</span>
          </label>
        `).join("");
        pane.querySelectorAll(`input[name="qc-alt-${sec}"]`).forEach((r) => {
          r.addEventListener("change", () => {
            src.value = r.value;
            src.dispatchEvent(new Event("change", { bubbles: true }));
            syncHeaderBtn();
            render();
            setTimeout(updateApplyText, 80);
          });
        });
      } else if (sec === "category") {
        const chips = Array.from(document.querySelectorAll(".sd-filter-chip[data-category-filter]"));
        pane.innerHTML = chips.map((ch) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-alt-scat" value="${esc(ch.getAttribute("data-category-filter"))}" ${ch.classList.contains("active") ? "checked" : ""} />
            <span>${esc(ch.textContent.trim())}</span>
          </label>
        `).join("");
        pane.querySelectorAll('input[name="qc-alt-scat"]').forEach((r) => {
          r.addEventListener("change", () => {
            const target = document.querySelector(`.sd-filter-chip[data-category-filter="${CSS.escape(r.value)}"]`);
            target?.click();
            syncHeaderBtn();
            render();
            setTimeout(updateApplyText, 80);
          });
        });
      } else {
        const src = sec === "city" ? storeCity : storeSort;
        const opts = Array.from(src?.options || []);
        pane.innerHTML = opts.map((o) => `
          <label class="qc-sheet-option">
            <input type="radio" name="qc-alt-${sec}" value="${esc(o.value)}" ${src.value === o.value ? "checked" : ""} />
            <span>${esc(o.textContent)}</span>
          </label>
        `).join("");
        pane.querySelectorAll(`input[name="qc-alt-${sec}"]`).forEach((r) => {
          r.addEventListener("change", () => {
            src.value = r.value;
            src.dispatchEvent(new Event("change", { bubbles: true }));
            syncHeaderBtn();
            render();
            setTimeout(updateApplyText, 80);
          });
        });
      }
      updateApplyText();
    };

    const ensureOverlay = () => {
      if (overlay) return overlay;
      overlay = document.createElement("div");
      overlay.id = "qc-alt-filter-overlay";
      overlay.className = "qc-sheet-overlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", isDeals ? "Filter deals" : isMalls ? "Filter malls" : "Filter stores");
      overlay.innerHTML = `
        <div class="qc-filter-sheet">
          <div class="qc-sheet-head">
            <h2 class="qc-sheet-title">${isDeals ? "Filter Offers" : isMalls ? "Filter Malls" : "Filter Stores"}</h2>
            <button type="button" class="qc-sheet-close" id="qc-alt-sheet-close" aria-label="Close filters">&times;</button>
          </div>
          <div class="qc-sheet-body">
            <div class="qc-sheet-nav" id="qc-alt-sheet-nav" role="tablist"></div>
            <div class="qc-sheet-pane" id="qc-alt-sheet-pane"></div>
          </div>
          <div class="qc-sheet-foot">
            <button type="button" class="qc-btn qc-btn-outline" id="qc-alt-sheet-clear">Clear all</button>
            <button type="button" class="qc-btn qc-btn-primary" id="qc-alt-sheet-apply">Show results</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      const close = () => { overlay.classList.remove("is-open"); document.body.classList.remove("qc-overlay-open"); };
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
      overlay.querySelector("#qc-alt-sheet-close").addEventListener("click", close);
      overlay.querySelector("#qc-alt-sheet-apply").addEventListener("click", close);
      overlay.querySelector("#qc-alt-sheet-clear").addEventListener("click", () => {
        if (isDeals) {
          dealClear?.click();
          if (dealSort) { dealSort.value = "discount"; dealSort.dispatchEvent(new Event("change", { bubbles: true })); }
        } else if (isMalls) {
          mallClear?.click();
          if (mallSort) { mallSort.value = "popular"; mallSort.dispatchEvent(new Event("change", { bubbles: true })); }
        } else {
          document.querySelector('.sd-filter-chip[data-category-filter="all"]')?.click();
          if (storeCity) { storeCity.value = "all"; storeCity.dispatchEvent(new Event("change", { bubbles: true })); }
          if (storeSort) { storeSort.value = "name"; storeSort.dispatchEvent(new Event("change", { bubbles: true })); }
        }
        syncHeaderBtn();
        render();
        setTimeout(updateApplyText, 80);
      });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && overlay.classList.contains("is-open")) close(); });
      return overlay;
    };

    document.addEventListener("click", (e) => {
      const openBtn = e.target.closest("[data-sf-open]");
      if (!openBtn) return;
      e.preventDefault();
      sec = "sort";
      ensureOverlay();
      render();
      overlay.classList.add("is-open");
      document.body.classList.add("qc-overlay-open");
    });

    syncHeaderBtn();
  }

  function boot() {
    bindHeaderSearchTrigger();
    bindBuyAgainTriggers();
    // Wait briefly so products/deals/stores async renderers build filter options first
    setTimeout(() => { initSortFilterSheet(); initDealsAndStoresFilterSheet(); }, 350);
    setTimeout(() => { initSortFilterSheet(); initDealsAndStoresFilterSheet(); }, 1100);
    setTimeout(() => { initSortFilterSheet(); initDealsAndStoresFilterSheet(); }, 2200);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.MM_QC = { openSearchOverlay, closeSearchOverlay, openBuyAgainDrawer };
})();
