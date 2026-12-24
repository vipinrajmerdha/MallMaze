/* 4-Step Branded Store Registration & Edit Wizard
 * Matches mallmaze-design-reference.pdf pages 3-7.
 * Reuses window.MM_STORE_THEME.renderPreview identically with store.html.
 */
(function () {
  "use strict";

  const DRAFT_KEY = "mm_store_reg_draft_v1";
  const T = window.MM_STORE_THEME;

  const STEPS = [
    { num: 1, label: "Store details", previewCaption: "Live preview: Name and hours appear as you type" },
    { num: 2, label: "Look and banner", previewCaption: "Live preview: Banner, logo and colour apply instantly" },
    { num: 3, label: "Products", previewCaption: "Live preview: Each product you add shows up here" },
    { num: 4, label: "Publish", previewCaption: "Live preview: This is what shoppers will see" }
  ];

  function emptyDraft() {
    return {
      step: 1,
      editingId: "",
      store: {
        name: "",
        category: "",
        address: "",
        city: "Hyderabad",
        phone: "",
        hours: "",
        show_hours: true,
        logo_url: "",
        banner_url: "",
        phone_banner_url: "",
        headline: "",
        cta_text: "Shop new arrivals",
        brand_color: "#d91f26",
        style_preset: "bold",
        offers_delivery: true,
        offers_reserve: true,
        offers_scan_go: false,
        slug: ""
      },
      filenames: { logo: "", banner: "", phone_banner: "", product_photo: "" },
      products: [],
      device: window.innerWidth < 768 ? "phone" : "laptop",
      errors: {},
      bannerMsg: "",
      bannerIsError: false,
      busy: false,
      productDraft: { name: "", price: "", category: "", sizes: "", stock: "10", image_url: "" }
    };
  }

  function loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return emptyDraft();
      const parsed = JSON.parse(raw);
      return {
        ...emptyDraft(),
        ...parsed,
        store: { ...emptyDraft().store, ...(parsed.store || {}) },
        filenames: { ...emptyDraft().filenames, ...(parsed.filenames || {}) },
        productDraft: { ...emptyDraft().productDraft, ...(parsed.productDraft || {}) },
        errors: {},
        bannerMsg: "",
        busy: false
      };
    } catch {
      return emptyDraft();
    }
  }

  function saveDraft(state) {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        step: state.step,
        editingId: state.editingId,
        store: state.store,
        filenames: state.filenames,
        products: state.products,
        device: state.device
      }));
    } catch { /* ignore quota */ }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read file"));
      reader.readAsDataURL(file);
    });
  }

  function validateStep(state, step) {
    const errs = {};
    const s = state.store;
    if (step === 1) {
      if (!s.name.trim() || s.name.trim().length < 2) errs.name = "Enter your store name (at least 2 characters).";
      if (!s.category.trim()) errs.category = "Enter your store type (e.g. Sportswear, Fashion, Grocery).";
      if (!s.address.trim()) errs.address = "Enter your store address.";
    }
    if (step === 2) {
      if (!s.headline.trim()) errs.headline = "Add a short headline for your store banner.";
    }
    state.errors = errs;
    return Object.keys(errs).length === 0;
  }

  window.MM_STORE_REGISTER = {
    async mount(container) {
      if (!container || !T) return;
      const params = new URLSearchParams(window.location.search);
      const editId = params.get("edit") || "";
      let state = loadDraft();

      // If editing an existing store, fetch it from the server
      if (editId) {
        try {
          const data = await window.MM_API.storeBySlug(editId);
          if (data?.store) {
            state = emptyDraft();
            state.editingId = data.store.id;
            state.store = {
              ...state.store,
              ...data.store,
              banner_url: data.store.banner_url || data.store.banner || "",
              phone_banner_url: data.store.phone_banner_url || "",
              logo_url: data.store.logo_url || "",
              brand_color: T.safeHex(data.store.brand_color, "#d91f26"),
              style_preset: data.store.style_preset || "bold",
              offers_delivery: data.store.offers_delivery !== false,
              offers_reserve: data.store.offers_reserve !== false,
              offers_scan_go: Boolean(data.store.offers_scan_go),
              show_hours: data.store.show_hours !== false
            };
            state.products = Array.isArray(data.products) ? data.products.map((p) => ({
              id: p.id,
              name: p.name,
              price_inr: Number(p.price_inr ?? p.price ?? 0),
              category: p.category || "",
              stock_qty: Number(p.stock_qty ?? p.stock ?? 10),
              sizes: Array.isArray(p.sizes) ? p.sizes : [],
              image_url: p.image_url || p.image || ""
            })) : [];
          }
        } catch (err) {
          state.bannerMsg = err?.message || "Could not load store for editing.";
          state.bannerIsError = true;
        }
      }

      const updatePreviewOnly = () => {
        const frame = container.querySelector("#sr-preview-frame");
        if (!frame) return;
        frame.classList.toggle("is-phone", state.device === "phone");
        frame.innerHTML = T.renderPreview(state.store, state.products, {
          device: state.device,
          step: state.step,
          includeFulfillment: state.step === 4
        });
      };

      const renderForm = () => {
        const s = state.store;
        const e = state.errors;
        if (state.step === 1) {
          return `
            <h2 class="sr-form-title">Store details</h2>
            <div class="sr-field">
              <label class="sr-label" for="sr-name">Store name</label>
              <input id="sr-name" class="sr-input ${s.name ? "is-filled" : ""} ${e.name ? "is-error" : ""}" type="text" placeholder="Stride Athletics" value="${T.esc(s.name)}" />
              ${e.name ? `<p class="sr-error-text">${T.esc(e.name)}</p>` : ""}
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-category">Store type</label>
              <input id="sr-category" class="sr-input ${s.category ? "is-filled" : ""} ${e.category ? "is-error" : ""}" type="text" placeholder="Sportswear" value="${T.esc(s.category)}" />
              ${e.category ? `<p class="sr-error-text">${T.esc(e.category)}</p>` : ""}
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-address">Address</label>
              <input id="sr-address" class="sr-input ${s.address ? "is-filled" : ""} ${e.address ? "is-error" : ""}" type="text" placeholder="Street, area, city" value="${T.esc(s.address)}" />
              ${e.address ? `<p class="sr-error-text">${T.esc(e.address)}</p>` : ""}
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-hours">Opening hours</label>
              <input id="sr-hours" class="sr-input ${s.hours ? "is-filled" : ""}" type="text" placeholder="10:00 AM to 9:30 PM" value="${T.esc(s.hours)}" />
              <p class="sr-hint">Leave blank to hide hours on your store page.</p>
            </div>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Save and continue</button>
          `;
        }

        if (state.step === 2) {
          return `
            <h2 class="sr-form-title">Look and banner</h2>
            <div class="sr-field">
              <label class="sr-label">Logo</label>
              <div class="sr-upload-box ${s.logo_url ? "has-file" : ""}">
                <span>${s.logo_url ? `${T.esc(state.filenames.logo || "logo.png")} uploaded` : "Upload square logo"}</span>
                <input id="sr-upload-logo" type="file" accept="image/png,image/jpeg,image/webp" />
              </div>
              <p class="sr-hint">Square logo (auto-resized to 512×512).</p>
            </div>
            <div class="sr-field">
              <label class="sr-label">Laptop banner</label>
              <div class="sr-upload-box ${s.banner_url ? "has-file" : ""}">
                <span>${s.banner_url ? `${T.esc(state.filenames.banner || "banner.jpg")} uploaded` : "Upload 2400×1000 banner"}</span>
                <input id="sr-upload-banner" type="file" accept="image/png,image/jpeg,image/webp" />
              </div>
            </div>
            <div class="sr-field">
              <label class="sr-label">Phone banner (optional)</label>
              <div class="sr-upload-box ${s.phone_banner_url ? "has-file" : ""}">
                <span>${s.phone_banner_url ? `${T.esc(state.filenames.phone_banner || "phone-banner.jpg")} uploaded` : "Upload"}</span>
                <input id="sr-upload-phone-banner" type="file" accept="image/png,image/jpeg,image/webp" />
              </div>
              <p class="sr-hint">Optional 1080×1350 portrait banner for phones.</p>
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-headline">Headline</label>
              <input id="sr-headline" class="sr-input ${s.headline ? "is-filled" : ""} ${e.headline ? "is-error" : ""}" type="text" placeholder="Run the city your way" value="${T.esc(s.headline)}" />
              ${e.headline ? `<p class="sr-error-text">${T.esc(e.headline)}</p>` : ""}
            </div>
            <div class="sr-field">
              <label class="sr-label">Colour and style</label>
              <div class="sr-color-row">
                ${T.BRAND_PRESETS.map((c) => `
                  <button type="button" class="sr-swatch ${s.brand_color.toLowerCase() === c.hex ? "is-active" : ""}" style="background:${c.hex};" data-sr-color="${c.hex}" title="${c.label}" aria-label="${c.label}"></button>
                `).join("")}
                <input id="sr-color-picker" class="sr-color-input" type="color" value="${T.esc(T.safeHex(s.brand_color))}" aria-label="Custom brand colour" />
              </div>
              <div class="sr-style-grid">
                ${T.STYLE_PRESETS.map((st) => `
                  <button type="button" class="sr-style-btn ${s.style_preset === st.id ? "is-active" : ""}" data-sr-style="${st.id}">${st.label}</button>
                `).join("")}
              </div>
            </div>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Save and continue</button>
            <div class="sr-btn-row">
              <button type="button" id="sr-back-btn" class="sr-btn-ghost">← Back</button>
            </div>
          `;
        }

        if (state.step === 3) {
          const pd = state.productDraft;
          return `
            <h2 class="sr-form-title">Products</h2>
            <div class="sr-field">
              <label class="sr-label" for="sr-prod-name">Product name</label>
              <input id="sr-prod-name" class="sr-input" type="text" placeholder="Tempo running shoe" value="${T.esc(pd.name)}" />
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-prod-price">Price</label>
              <input id="sr-prod-price" class="sr-input" type="number" min="1" placeholder="4499" value="${T.esc(pd.price)}" />
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-prod-cat">Category</label>
              <input id="sr-prod-cat" class="sr-input" type="text" placeholder="Running" value="${T.esc(pd.category)}" />
            </div>
            <div class="sr-field">
              <label class="sr-label">Photo</label>
              <div class="sr-upload-box ${pd.image_url ? "has-file" : ""}">
                <span>${pd.image_url ? `${T.esc(state.filenames.product_photo || "photo.jpg")} uploaded` : "Upload product photo"}</span>
                <input id="sr-upload-product-photo" type="file" accept="image/png,image/jpeg,image/webp" />
              </div>
            </div>
            <div class="sr-field">
              <label class="sr-label" for="sr-prod-sizes">Sizes (optional, comma-separated)</label>
              <input id="sr-prod-sizes" class="sr-input" type="text" placeholder="S, M, L, XL or 7, 8, 9, 10" value="${T.esc(pd.sizes)}" />
            </div>
            <button type="button" id="sr-add-prod-btn" class="sr-btn-ghost" style="width:100%;height:42px;margin-bottom:10px;">+ Add product</button>
            <div class="sr-field">
              <label class="sr-label">Added so far</label>
              <div class="sr-input" style="display:flex;align-items:center;font-weight:600;">${state.products.length} product${state.products.length === 1 ? "" : "s"}</div>
              ${state.products.length ? `
                <div class="sr-prod-list">
                  ${state.products.map((p, idx) => `
                    <div class="sr-prod-item">
                      ${p.image_url ? `<img src="${T.esc(p.image_url)}" alt="" />` : ""}
                      <div class="sr-prod-meta">
                        <strong>${T.esc(p.name)}</strong>
                        <span>${T.esc(T.formatPrice(p.price_inr))}${p.category ? ` · ${T.esc(p.category)}` : ""}</span>
                      </div>
                      <button type="button" class="sr-btn-ghost" style="flex:0 0 auto;height:30px;padding:0 10px;font-size:11.5px;" data-sr-rm-prod="${idx}">Remove</button>
                    </div>
                  `).join("")}
                </div>
              ` : ""}
            </div>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Save and continue</button>
            <div class="sr-btn-row">
              <button type="button" id="sr-back-btn" class="sr-btn-ghost">← Back</button>
            </div>
          `;
        }

        const slug = T.slugify(s.slug || s.name);
        return `
          <h2 class="sr-form-title">Publish</h2>
          <label class="sr-toggle-row ${s.offers_delivery ? "is-on" : ""}">
            <span>Delivery</span>
            <input id="sr-opt-delivery" type="checkbox" ${s.offers_delivery ? "checked" : ""} />
          </label>
          <label class="sr-toggle-row ${s.offers_reserve ? "is-on" : ""}">
            <span>Reserve and try</span>
            <input id="sr-opt-reserve" type="checkbox" ${s.offers_reserve ? "checked" : ""} />
          </label>
          <label class="sr-toggle-row ${s.offers_scan_go ? "is-on" : ""}">
            <span>Scan &amp; Go</span>
            <input id="sr-opt-scango" type="checkbox" ${s.offers_scan_go ? "checked" : ""} />
          </label>
          <div class="sr-field">
            <label class="sr-label" for="sr-slug">Page address</label>
            <input id="sr-slug" class="sr-input is-filled" type="text" value="/store/${T.esc(slug)}" />
            <p class="sr-hint">Your store page URL on MallMaze.</p>
          </div>
          <button type="button" id="sr-publish-btn" class="sr-btn-primary" ${state.busy ? "disabled" : ""}>${state.busy ? "Publishing…" : (state.editingId ? "Save changes" : "Publish store")}</button>
          <div class="sr-btn-row">
            <button type="button" id="sr-back-btn" class="sr-btn-ghost">← Back</button>
          </div>
        `;
      };

      const render = () => {
        const stepMeta = STEPS[state.step - 1] || STEPS[0];
        container.innerHTML = `
          <div class="sr-page">
            <div class="sr-shell">
              <div class="sr-topbar">
                <h1>${state.editingId ? "Edit your store" : "Create your store"}</h1>
                <div class="sr-topbar-actions">
                  <button type="button" id="sr-save-draft-btn" class="sr-link-btn">Save draft</button>
                  <a href="/autoshelf.html?view=stores" class="sr-link-btn">All stores</a>
                </div>
              </div>

              <nav class="sr-stepper" aria-label="Registration steps">
                ${STEPS.map((st) => {
                  const done = st.num < state.step;
                  const active = st.num === state.step;
                  return `<button type="button" class="sr-step-btn ${active ? "is-active" : (done ? "is-done" : "")}" data-sr-goto="${st.num}">${done ? "✓" : st.num} ${T.esc(st.label)}</button>`;
                }).join("")}
              </nav>

              ${state.bannerMsg ? `<div class="sr-status-banner ${state.bannerIsError ? "is-error" : ""}">${T.esc(state.bannerMsg)}</div>` : ""}

              <div class="sr-layout">
                <section class="sr-form-card" aria-label="${T.esc(stepMeta.label)} form">
                  ${renderForm()}
                </section>
                <aside class="sr-preview-col" aria-label="Live store preview">
                  <div class="sr-preview-head">
                    <p class="sr-preview-label">${T.esc(stepMeta.previewCaption)}</p>
                    <div class="sr-device-switch" role="group" aria-label="Preview device">
                      <button type="button" class="sr-device-btn ${state.device === "laptop" ? "is-active" : ""}" data-sr-device="laptop">Laptop</button>
                      <button type="button" class="sr-device-btn ${state.device === "phone" ? "is-active" : ""}" data-sr-device="phone">Phone</button>
                    </div>
                  </div>
                  <div id="sr-preview-frame" class="sr-preview-frame ${state.device === "phone" ? "is-phone" : ""}"></div>
                </aside>
              </div>
            </div>
          </div>
        `;

        updatePreviewOnly();
        bindEvents();
      };

      const uploadAsset = async (file, kind) => {
        const dataUrl = await readFileAsDataUrl(file);
        const canUpload = Boolean(window.MM_API?.hasApi?.() && (window.MM_API.token?.() || window.MM_API.usesHttpOnlyCookie?.()));
        if (canUpload) {
          try {
            const storeId = state.editingId || T.slugify(state.store.slug || state.store.name || "general");
            const resp = await fetch(`${window.MM_CONFIG?.API_BASE_URL || "/api"}/uploads`, {
              method: "POST",
              credentials: "include",
              headers: {
                "content-type": "application/json",
                ...(window.MM_API.token?.() ? { authorization: `Bearer ${window.MM_API.token()}` } : {})
              },
              body: JSON.stringify({ store_id: storeId === "store" ? "general" : "general", kind, data_url: dataUrl, filename: file.name })
            });
            if (resp.ok) {
              const json = await resp.json();
              if (json?.url) return json.url;
            }
          } catch { /* fallback to dataUrl in draft */ }
        }
        return dataUrl;
      };

      const bindEvents = () => {
        container.querySelector("#sr-save-draft-btn")?.addEventListener("click", () => {
          saveDraft(state);
          state.bannerMsg = "Draft saved on this device.";
          state.bannerIsError = false;
          render();
        });

        container.querySelectorAll("[data-sr-goto]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const target = Number(btn.getAttribute("data-sr-goto"));
            if (target > state.step && !validateStep(state, state.step)) {
              render();
              return;
            }
            state.step = target;
            state.bannerMsg = "";
            saveDraft(state);
            render();
          });
        });

        container.querySelectorAll("[data-sr-device]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.device = btn.getAttribute("data-sr-device") || "laptop";
            container.querySelectorAll("[data-sr-device]").forEach((b) => b.classList.toggle("is-active", b === btn));
            updatePreviewOnly();
          });
        });

        container.querySelector("#sr-back-btn")?.addEventListener("click", () => {
          state.step = Math.max(1, state.step - 1);
          state.bannerMsg = "";
          render();
        });

        container.querySelector("#sr-next-btn")?.addEventListener("click", () => {
          if (!validateStep(state, state.step)) {
            render();
            return;
          }
          state.step = Math.min(4, state.step + 1);
          state.bannerMsg = "";
          saveDraft(state);
          render();
        });

        // Step 1 inputs
        const wireText = (id, key) => {
          const el = container.querySelector(id);
          if (!el) return;
          el.addEventListener("input", () => {
            state.store[key] = el.value;
            if (key === "name" && !state.editingId) state.store.slug = T.slugify(el.value);
            el.classList.toggle("is-filled", Boolean(el.value.trim()));
            saveDraft(state);
            updatePreviewOnly();
          });
        };
        wireText("#sr-name", "name");
        wireText("#sr-category", "category");
        wireText("#sr-address", "address");
        wireText("#sr-hours", "hours");
        wireText("#sr-headline", "headline");

        // Step 2 uploads & theme
        const wireUpload = (id, storeKey, fileKey, kind) => {
          const input = container.querySelector(id);
          if (!input) return;
          input.addEventListener("change", async () => {
            const file = input.files?.[0];
            if (!file) return;
            state.bannerMsg = `Uploading ${file.name}…`;
            state.bannerIsError = false;
            try {
              const url = await uploadAsset(file, kind);
              state.store[storeKey] = url;
              state.filenames[fileKey] = file.name;
              state.bannerMsg = "";
              saveDraft(state);
              render();
            } catch (err) {
              state.bannerMsg = err?.message || "Upload failed.";
              state.bannerIsError = true;
              render();
            }
          });
        };
        wireUpload("#sr-upload-logo", "logo_url", "logo", "logo");
        wireUpload("#sr-upload-banner", "banner_url", "banner", "banner");
        wireUpload("#sr-upload-phone-banner", "phone_banner_url", "phone_banner", "phone_banner");

        container.querySelectorAll("[data-sr-color]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.store.brand_color = btn.getAttribute("data-sr-color") || "#d91f26";
            saveDraft(state);
            render();
          });
        });
        container.querySelector("#sr-color-picker")?.addEventListener("input", (e) => {
          state.store.brand_color = e.target.value;
          saveDraft(state);
          updatePreviewOnly();
        });
        container.querySelectorAll("[data-sr-style]").forEach((btn) => {
          btn.addEventListener("click", () => {
            state.store.style_preset = btn.getAttribute("data-sr-style") || "bold";
            saveDraft(state);
            render();
          });
        });

        // Step 3 product draft
        const pd = state.productDraft;
        container.querySelector("#sr-prod-name")?.addEventListener("input", (e) => { pd.name = e.target.value; });
        container.querySelector("#sr-prod-price")?.addEventListener("input", (e) => { pd.price = e.target.value; });
        container.querySelector("#sr-prod-cat")?.addEventListener("input", (e) => { pd.category = e.target.value; });
        container.querySelector("#sr-prod-sizes")?.addEventListener("input", (e) => { pd.sizes = e.target.value; });
        container.querySelector("#sr-upload-product-photo")?.addEventListener("change", async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            pd.image_url = await uploadAsset(file, "products");
            state.filenames.product_photo = file.name;
            render();
          } catch (err) {
            state.bannerMsg = err?.message || "Product photo upload failed.";
            state.bannerIsError = true;
            render();
          }
        });
        container.querySelector("#sr-add-prod-btn")?.addEventListener("click", () => {
          const name = pd.name.trim();
          const price = Number(pd.price || 0);
          if (!name || price <= 0) {
            state.bannerMsg = "Enter a product name and a valid price.";
            state.bannerIsError = true;
            render();
            return;
          }
          state.products.push({
            id: `prod-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            name,
            price_inr: Math.round(price),
            category: pd.category.trim(),
            stock_qty: 10,
            sizes: pd.sizes.split(",").map((x) => x.trim()).filter(Boolean),
            image_url: pd.image_url
          });
          state.productDraft = { name: "", price: "", category: "", sizes: "", stock: "10", image_url: "" };
          state.filenames.product_photo = "";
          state.bannerMsg = `Added "${name}" to your store.`;
          state.bannerIsError = false;
          saveDraft(state);
          render();
        });
        container.querySelectorAll("[data-sr-rm-prod]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const idx = Number(btn.getAttribute("data-sr-rm-prod"));
            state.products.splice(idx, 1);
            saveDraft(state);
            render();
          });
        });

        // Step 4 publish toggles
        const wireCheck = (id, key) => {
          container.querySelector(id)?.addEventListener("change", (e) => {
            state.store[key] = Boolean(e.target.checked);
            saveDraft(state);
            render();
          });
        };
        wireCheck("#sr-opt-delivery", "offers_delivery");
        wireCheck("#sr-opt-reserve", "offers_reserve");
        wireCheck("#sr-opt-scango", "offers_scan_go");
        container.querySelector("#sr-slug")?.addEventListener("input", (e) => {
          state.store.slug = T.slugify(String(e.target.value).replace(/^\/?store\/?/i, ""));
          saveDraft(state);
        });

        container.querySelector("#sr-publish-btn")?.addEventListener("click", async () => {
          if (!validateStep(state, 1)) {
            state.step = 1;
            render();
            return;
          }
          state.busy = true;
          state.bannerMsg = "Publishing your store…";
          state.bannerIsError = false;
          render();
          try {
            const slug = T.slugify(state.store.slug || state.store.name);
            const payload = {
              ...(state.editingId ? { id: state.editingId } : { id: slug }),
              ...state.store,
              slug,
              show_hours: Boolean(String(state.store.hours || "").trim()),
              is_published: true
            };
            const res = await window.MM_API.saveAutoshelfStore(payload);
            const savedStore = res?.store || payload;
            for (const p of state.products) {
              await window.MM_API.saveAutoshelfProduct({
                ...p,
                store_id: savedStore.id,
                is_active: true
              });
            }
            localStorage.removeItem(DRAFT_KEY);
            window.location.href = `/store/${encodeURIComponent(savedStore.slug || savedStore.id)}`;
          } catch (err) {
            state.busy = false;
            if (/login required|401/i.test(String(err?.message || ""))) {
              saveDraft(state);
              window.location.href = `/login.html?role=shop&next=${encodeURIComponent("/autoshelf.html?view=create")}`;
              return;
            }
            state.bannerMsg = err?.message || "Could not publish store. Make sure you are signed in.";
            state.bannerIsError = true;
            render();
          }
        });
      };

      render();
    }
  };
})();
