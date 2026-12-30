/* 4-Step Branded Store Registration & Edit Wizard
 * Matches mallmaze-design-reference.pdf pages 3-7.
 * Reuses window.MM_STORE_THEME.renderPreview identically with store.html.
 */
(function () {
  "use strict";

  const DRAFT_KEY = "mm_store_reg_draft_v1";
  let activeDraftKey = DRAFT_KEY;
  const T = window.MM_STORE_THEME;

  const STEPS = [
    { num: 1, label: "Business", previewCaption: "Your store name and category appear here" },
    { num: 2, label: "Location", previewCaption: "Check the location shoppers will visit" },
    { num: 3, label: "Storefront", previewCaption: "Your photos and look appear here" },
    { num: 4, label: "Review", previewCaption: "Review the store page before sending it" }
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
        state: "Telangana",
        postal_code: "",
        legal_business_name: "",
        business_type: "proprietorship",
        business_email: "",
        business_phone: "",
        gstin: "",
        gst_verification_status: "",
        gst_verification_checked_at: "",
        google_place_id: "",
        google_place_name: "",
        latitude: null,
        longitude: null,
        manual_location_pin: false,
        representative_name: "",
        representative_email: "",
        representative_phone: "",
        representative_relationship: "owner",
        city: "Hyderabad",
        phone: "",
        hours: "",
        show_hours: true,
        logo_url: "",
        banner_url: "",
        phone_banner_url: "",
        store_photos: [],
        headline: "",
        cta_text: "Shop new arrivals",
        brand_color: "#d91f26",
        style_preset: "bold",
        offers_delivery: true,
        offers_reserve: true,
        offers_scan_go: false,
        slug: ""
      },
      filenames: { logo: "", banner: "", phone_banner: "", product_photo: "", store_photos: [] },
      products: [],
      device: window.innerWidth < 768 ? "phone" : "laptop",
      errors: {},
      bannerMsg: "",
      bannerIsError: false,
      busy: false,
      locationNeedsVerification: false,
      applicationSubmitted: false,
      submittedStoreId: "",
      postSubmitNote: "",
      pendingDocuments: [],
      businessDocumentsEnabled: false,
      account: null,
      verifiedGooglePlaceId: "",
      contactChallenges: {},
      contactOtp: { email: "", phone: "" },
      productDraft: { name: "", price: "", category: "", sizes: "", stock: "10", image_url: "" }
    };
  }

  function loadDraft(key = activeDraftKey) {
    try {
      const raw = localStorage.getItem(key);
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

  function saveDraft(state, key = activeDraftKey) {
    try {
      localStorage.setItem(key, JSON.stringify({
        step: state.step,
        editingId: state.editingId,
        store: state.store,
        filenames: state.filenames,
        products: state.products,
        device: state.device,
        locationNeedsVerification: Boolean(state.locationNeedsVerification)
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
      if (!s.legal_business_name.trim()) errs.legal_business_name = "Enter the legal business name.";
      if (!s.business_type.trim()) errs.business_type = "Choose the business type.";
      if (!s.representative_name.trim()) errs.representative_name = "Enter the owner's or authorised representative's name.";
      if (!s.representative_relationship.trim()) errs.representative_relationship = "Describe the representative's relationship to the business.";
      if (!s.business_email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.business_email.trim())) errs.business_email = "Enter a valid customer contact email.";
      if (String(s.business_phone || "").trim() && !/^\+[1-9]\d{7,14}$/.test(String(s.business_phone || "").replace(/[\s()-]/g, ""))) errs.business_phone = "Enter the business phone with country code, for example +91 90000 12345, or leave it blank until available.";
      if (!s.representative_email.trim() || !state.account?.email_verified || s.representative_email.trim().toLowerCase() !== String(state.account?.email || "").trim().toLowerCase()) errs.representative_email = "Verify the account email used by the store representative.";
      const normalizedAccountPhone = String(state.account?.phone || "").replace(/[\s()-]/g, "");
      const normalizedRepresentativePhone = String(s.representative_phone || "").replace(/[\s()-]/g, "");
      if (!normalizedRepresentativePhone) errs.representative_phone = "Add the store representative’s mobile number and verify it by SMS before submitting.";
      else if (!state.account?.phone_verified || normalizedRepresentativePhone !== normalizedAccountPhone) errs.representative_phone = "Verify this mobile on your MallMaze account before submitting the store application.";
      if (!state.editingId) {
        if (s.gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s.gstin.toUpperCase())) errs.gstin = "GSTIN must be 15 characters in the expected format.";
      }
    }
    if (step === 2) {
      if (!s.address.trim() || s.address.trim().length < 8) errs.address = "Enter the complete shop address.";
      if (!s.city.trim()) errs.city = "Enter the city.";
      if (!s.state.trim()) errs.state = "Enter the state.";
      if (!/^[1-9][0-9]{5}$/.test(String(s.postal_code || "").trim())) errs.postal_code = "Enter a valid 6-digit PIN code.";
      if ((!state.editingId || state.locationNeedsVerification) && (!s.google_place_id || state.verifiedGooglePlaceId !== s.google_place_id)) {
        errs.google_place_id = "Google Maps has not matched this pin to a shop listing yet. Tap ‘Use this device’ while at the shop, or move the pin onto its entrance. Wait for ‘Google Maps location checked’, then continue. Typing an address alone doesn’t complete this check.";
      }
    }
    state.errors = errs;
    return Object.keys(errs).length === 0;
  }

  window.MM_STORE_REGISTER = {
    async mount(container) {
      if (!container || !T) return;
      const params = new URLSearchParams(window.location.search);
      const editId = params.get("edit") || "";
      let state = emptyDraft();
      let businessDocumentsEnabled = false;

      let account = null;
      try { account = (await window.MM_API?.me?.())?.user || null; } catch { account = null; }
      if (!account) {
        container.innerHTML = `
          <div class="sr-page sr-access-page"><div class="sr-shell"><section class="sr-access-card" aria-labelledby="sr-access-title">
            <span class="sr-access-icon" aria-hidden="true">MM</span>
            <p class="sr-kicker">MallMaze Store Partner</p>
            <h1 id="sr-access-title">Sign in to start your store application</h1>
            <p>Use your MallMaze account and verify both the account email and mobile before submitting the store application.</p>
            <a class="sr-btn-primary sr-access-cta" href="/signin.html?role=shop&amp;next=register-store.html">Continue to secure sign in <span aria-hidden="true">→</span></a>
            <a class="sr-access-secondary" href="/autoshelf.html?view=stores">Browse local stores</a>
          </section></div></div>`;
        return;
      }
      try { businessDocumentsEnabled = Boolean((await window.MM_API?.authConfig?.())?.business_documents_enabled); } catch { businessDocumentsEnabled = false; }
      const accountIdentity = account.id || account.user_id || account.sub || account.email;
      const draftIdentity = accountIdentity || `one-time-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      activeDraftKey = `mm_store_reg_draft_v2:${encodeURIComponent(String(draftIdentity).trim().toLowerCase())}`;
      // The previous draft key was shared by every account in this browser.
      // Drop it so an old demo or another person's store cannot prefill this form.
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore storage restrictions */ }
      state = loadDraft(activeDraftKey);
      state.account = account;
      state.businessDocumentsEnabled = businessDocumentsEnabled;
      state.store.representative_name = state.store.representative_name || account.name || "";
      state.store.representative_email = String(account.email || state.store.representative_email || "").trim().toLowerCase();
      state.store.representative_phone = String(account.phone || state.store.representative_phone || "").trim();
      state.store.business_email = state.store.business_email || String(account.email || "").trim().toLowerCase();
      state.store.business_phone = state.store.business_phone || String(account.phone || "").trim();

      // If editing an existing store, fetch it from the server
      if (editId) {
        try {
          const data = await window.MM_API.storeBySlug(editId);
          if (data?.store) {
            const savedDraft = state;
            const reuseEditDraft = String(savedDraft.editingId || "") === String(data.store.id || "");
            const editLocationFields = ["address", "city", "state", "postal_code", "google_place_id", "latitude", "longitude"];
            const draftLocationChanged = reuseEditDraft && editLocationFields.some((key) => String(savedDraft.store?.[key] ?? "").trim() !== String(data.store?.[key] ?? "").trim());
            state = emptyDraft();
            state.account = account;
            state.businessDocumentsEnabled = businessDocumentsEnabled;
            state.editingId = data.store.id;
            state.step = reuseEditDraft ? Math.min(4, Math.max(1, Number(savedDraft.step || 1))) : 1;
            state.device = reuseEditDraft ? savedDraft.device : state.device;
            state.locationNeedsVerification = reuseEditDraft && (Boolean(savedDraft.locationNeedsVerification) || draftLocationChanged);
            state.store = {
              ...state.store,
              ...data.store,
              banner_url: data.store.banner_url || data.store.banner || "",
              phone_banner_url: data.store.phone_banner_url || "",
              logo_url: data.store.logo_url || "",
              brand_color: T.safeHex(data.store.brand_color, "#d91f26"),
              style_preset: data.store.style_preset || "bold",
              offers_delivery: data.store.offers_delivery !== false,
              offers_reserve: true,
              offers_scan_go: Boolean(data.store.offers_scan_go),
              show_hours: data.store.show_hours !== false,
              ...(reuseEditDraft ? savedDraft.store : {})
            };
            state.store.representative_email = String(state.store.representative_email || account.email || "").trim().toLowerCase();
            state.store.representative_phone = String(state.store.representative_phone || account.phone || "").trim();
            state.store.business_email = state.store.business_email || state.store.representative_email;
            state.store.business_phone = state.store.business_phone || state.store.representative_phone;
            state.products = reuseEditDraft && Array.isArray(savedDraft.products) ? savedDraft.products : Array.isArray(data.products) ? data.products.map((p) => ({
              id: p.id,
              name: p.name,
              price_inr: Number(p.price_inr ?? p.price ?? 0),
              category: p.category || "",
              stock_qty: Number(p.stock_qty ?? p.stock ?? 10),
              sizes: Array.isArray(p.sizes) ? p.sizes : [],
              image_url: p.image_url || p.image || ""
            })) : [];
            if (reuseEditDraft && savedDraft.filenames) state.filenames = { ...state.filenames, ...savedDraft.filenames };
          }
        } catch (err) {
          state.bannerMsg = err?.message || "Could not load store for editing.";
          state.bannerIsError = true;
        }
      }
      state.store.representative_relationship = state.store.representative_relationship || "owner";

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
        if (state.applicationSubmitted) {
          return `
            <section class="sr-submit-success" aria-labelledby="sr-submit-success-title">
              <span class="sr-submit-check" aria-hidden="true">✓</span>
              <p class="sr-kicker">Application received</p>
              <h2 id="sr-submit-success-title">${T.esc(s.name)} is in review</h2>
              <p>MallMaze has received your store details. We’ll review the business and location before the storefront becomes visible to shoppers.</p>
              ${state.postSubmitNote ? `<div class="sr-status-banner">${T.esc(state.postSubmitNote)}</div>` : ""}
              <div class="sr-success-actions"><a class="sr-btn-primary" href="/inventory.html?store=${encodeURIComponent(state.submittedStoreId)}">Products &amp; stock <span aria-hidden="true">→</span></a><a class="sr-link-btn" href="/store-dashboard.html?store=${encodeURIComponent(state.submittedStoreId)}">Open store workspace</a><a class="sr-link-btn" href="/autoshelf.html?view=stores">Browse local stores</a></div>
              <p class="sr-hint">The application stays pending until mobile verification and store approval. Shoppers can see the storefront after approval; online checkout and payouts also require bank verification.</p>
            </section>`;
        }
        if (state.step === 1) {
          return `
            <div class="sr-step-intro"><span>STEP 1 OF 4</span><h2 class="sr-form-title">Business and owner</h2><p>Start with the details MallMaze uses to review and verify your store.</p></div>
            ${Object.values(e).length ? `<div class="sr-status-banner is-error">${Object.values(e).map((message) => T.esc(message)).join(" ")}</div>` : ""}
            <div class="sr-form-grid">
              <div class="sr-field"><label class="sr-label" for="sr-name">Store name <span class="sr-required">Required</span></label><input id="sr-name" class="sr-input ${s.name ? "is-filled" : ""} ${e.name ? "is-error" : ""}" type="text" maxlength="100" placeholder="Example: Raj Electronics" value="${T.esc(s.name)}" autocomplete="organization" />${e.name ? `<p class="sr-error-text">${T.esc(e.name)}</p>` : ""}</div>
              <div class="sr-field"><label class="sr-label" for="sr-category">Store category <span class="sr-required">Required</span></label><input id="sr-category" class="sr-input ${s.category ? "is-filled" : ""} ${e.category ? "is-error" : ""}" type="text" list="sr-category-options" maxlength="80" placeholder="Choose or type a category" value="${T.esc(s.category)}" />${e.category ? `<p class="sr-error-text">${T.esc(e.category)}</p>` : ""}<datalist id="sr-category-options">${["Grocery & Daily Needs","Electronics","Mobile & Accessories","Fashion & Clothing","Footwear","Beauty & Wellness","Home & Furniture","Kitchen & Appliances","Sports & Fitness","Books & Stationery","Toys & Baby","Automotive","Jewellery & Watches","Pharmacy & Health","Other"].map((name) => `<option value="${name}"></option>`).join("")}</datalist></div>
            </div>
            <div class="sr-section-heading"><strong>Business identity</strong><span>Used for MallMaze review</span></div>
            <div class="sr-form-grid">
              <div class="sr-field"><label class="sr-label" for="sr-legal-name">Legal business name <span class="sr-required">Required</span></label><input id="sr-legal-name" class="sr-input ${e.legal_business_name ? "is-error" : ""}" type="text" maxlength="200" placeholder="Name on business records" value="${T.esc(s.legal_business_name)}" />${e.legal_business_name ? `<p class="sr-error-text">${T.esc(e.legal_business_name)}</p>` : ""}</div>
              <div class="sr-field"><label class="sr-label" for="sr-business-type">Business type <span class="sr-required">Required</span></label><select id="sr-business-type" class="sr-input ${e.business_type ? "is-error" : ""}">${[["proprietorship","Sole proprietor"],["partnership","Partnership"],["llp","LLP"],["private_limited","Private limited company"],["public_limited","Public limited company"],["trust_society","Trust / society"],["other","Other"]].map(([value,label]) => `<option value="${value}" ${s.business_type === value ? "selected" : ""}>${label}</option>`).join("")}</select>${e.business_type ? `<p class="sr-error-text">${T.esc(e.business_type)}</p>` : ""}</div>
            </div>
            <div class="sr-field sr-gst-card"><label class="sr-label" for="sr-gstin">GSTIN <span class="sr-optional">Optional for MallMaze review</span></label><div class="sr-gst-row"><input id="sr-gstin" class="sr-input ${e.gstin ? "is-error" : ""}" type="text" maxlength="15" autocapitalize="characters" placeholder="Enter 15-character GSTIN if registered" value="${T.esc(s.gstin)}" /><button type="button" id="sr-gst-check" class="sr-btn-ghost">Check GSTIN</button></div><p id="sr-gst-status" class="sr-hint">${T.esc(s.gst_verification_status ? `Verification status: ${s.gst_verification_status}` : "Not registered? Leave this blank for MallMaze review. GST requirements depend on your goods and business; MallMaze review does not determine tax eligibility.")}</p>${e.gstin ? `<p class="sr-error-text">${T.esc(e.gstin)}</p>` : ""}</div>
            <div class="sr-section-heading"><strong>Owner or authorised representative</strong><span>Verified through your MallMaze account</span></div>
            <div class="sr-form-grid">
              <div class="sr-field"><label class="sr-label" for="sr-representative-name">Full name <span class="sr-required">Required</span></label><input id="sr-representative-name" class="sr-input ${e.representative_name ? "is-error" : ""}" type="text" maxlength="100" placeholder="Owner or authorised manager" value="${T.esc(s.representative_name)}" autocomplete="name" />${e.representative_name ? `<p class="sr-error-text">${T.esc(e.representative_name)}</p>` : ""}</div>
              <div class="sr-field"><label class="sr-label" for="sr-representative-relationship">Relationship to business <span class="sr-required">Required</span></label><select id="sr-representative-relationship" class="sr-input ${e.representative_relationship ? "is-error" : ""}">${[["owner","Owner"],["partner","Partner"],["director","Director"],["authorised_manager","Authorised manager"],["other","Other authorised representative"]].map(([value,label]) => `<option value="${value}" ${s.representative_relationship === value ? "selected" : ""}>${label}</option>`).join("")}</select>${e.representative_relationship ? `<p class="sr-error-text">${T.esc(e.representative_relationship)}</p>` : ""}</div>
            </div>
            <div class="sr-contact-verification">
              <div class="sr-contact-heading"><strong>Verify account contact</strong><span>Email and mobile required to submit</span></div>
              <p class="sr-hint">The representative email and mobile must match this MallMaze account and be verified before submission. OTP confirms account access; MallMaze separately checks that the business is real and authorised.</p>
              ${["email","phone"].map((channel) => {
                const value = channel === "email" ? s.representative_email : s.representative_phone;
                const verified = Boolean(channel === "email" ? state.account?.email_verified && value.toLowerCase() === String(state.account?.email || "").toLowerCase() : state.account?.phone_verified && value.replace(/[\s()-]/g, "") === String(state.account?.phone || "").replace(/[\s()-]/g, ""));
                const challenge = state.contactChallenges[channel];
                const normalizedValue = channel === "phone" ? value.replace(/[\s()-]/g, "") : value.trim().toLowerCase();
                const matchesChallenge = challenge && challenge.value === normalizedValue;
                const contactInputAttrs = channel === "email" ? `${state.account?.email ? "readonly " : ""}autocomplete="email"` : `inputmode="tel" autocomplete="tel"`;
                return `<div class="sr-contact-row"><div class="sr-contact-main"><label class="sr-label" for="sr-representative-${channel}">${channel === "email" ? "Account email" : "Account mobile"} <span class="sr-required">Required</span></label><input id="sr-representative-${channel}" class="sr-input ${verified ? "is-verified" : ""} ${e[`representative_${channel}`] ? "is-error" : ""}" type="${channel === "email" ? "email" : "tel"}" ${contactInputAttrs} value="${T.esc(value)}" placeholder="${channel === "email" ? "name@example.com" : "+91 90000 12345"}" />${e[`representative_${channel}`] ? `<p class="sr-error-text">${T.esc(e[`representative_${channel}`])}</p>` : ""}</div><div class="sr-contact-action"><span class="sr-verify-badge ${verified ? "is-verified" : ""}">${verified ? "Verified" : "Not verified"}</span><button type="button" class="sr-btn-ghost" data-sr-verify-contact="${channel}" ${verified || (channel === "phone" && !value.trim()) ? "disabled" : ""}>${verified ? "Done" : (matchesChallenge ? "Verify code" : (channel === "phone" && !value.trim() ? "Add number first" : "Send code"))}</button></div>${matchesChallenge && !verified ? `<div class="sr-otp-field"><label for="sr-contact-otp-${channel}">6-digit code</label><input id="sr-contact-otp-${channel}" class="sr-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" data-sr-contact-otp="${channel}" value="${T.esc(state.contactOtp[channel] || "")}" placeholder="Enter code" /><button type="button" class="sr-link-btn" data-sr-resend-contact="${channel}">Send another code</button></div>` : ""}</div>`;
              }).join("")}
            </div>
            <div class="sr-section-heading"><strong>Customer contact</strong><span>Shown on your store profile</span></div>
            <div class="sr-form-grid"><div class="sr-field"><label class="sr-label" for="sr-business-email">Store email <span class="sr-required">Required</span></label><input id="sr-business-email" class="sr-input ${e.business_email ? "is-error" : ""}" type="email" autocomplete="email" value="${T.esc(s.business_email)}" placeholder="shop@example.com" />${e.business_email ? `<p class="sr-error-text">${T.esc(e.business_email)}</p>` : ""}</div><div class="sr-field"><label class="sr-label" for="sr-business-phone">Store phone <span class="sr-optional">Optional before approval</span></label><input id="sr-business-phone" class="sr-input ${e.business_phone ? "is-error" : ""}" type="tel" inputmode="tel" autocomplete="tel" value="${T.esc(s.business_phone)}" placeholder="Add a phone if available" />${e.business_phone ? `<p class="sr-error-text">${T.esc(e.business_phone)}</p>` : ""}</div></div>
            <div class="sr-field">
              <label class="sr-label" for="sr-business-documents">Business proof <span class="sr-optional">Optional at submission</span></label>
              <input id="sr-business-documents" class="sr-input" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" ${state.businessDocumentsEnabled ? "" : "disabled"} />
              <p class="sr-hint">${state.businessDocumentsEnabled ? "Upload a GST certificate, shop licence, Udyam certificate, address proof, or authorisation letter. Files are encrypted for admin review. PDF/JPEG/PNG/WebP, up to 2 MB each; up to four files. You can also submit without documents; approval then needs a verified matching GST record or a recorded in-person shop check." : "Private document upload is not enabled on this service yet. You can still submit; approval will need a verified matching GST record or a recorded in-person shop check."}</p>
              ${state.pendingDocuments.length ? `<ul class="sr-hint">${state.pendingDocuments.map((file) => `<li>${T.esc(file.name)} · ${Math.ceil(file.size / 1024)} KB</li>`).join("")}</ul>` : ""}
            </div>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Continue to shop location <span aria-hidden="true">→</span></button>
          `;
        }

        if (state.step === 2) {
          const mapQuery = s.latitude != null && s.longitude != null ? `${s.latitude},${s.longitude}` : (s.address || s.google_place_name || s.name);
          return `
            <div class="sr-step-intro"><span>STEP 2 OF 4</span><h2 class="sr-form-title">Shop location</h2><p>Match the pin to a Google Maps listing so shoppers can find the right location. MallMaze reviews store ownership separately.</p></div>
            ${Object.values(e).length ? `<div class="sr-status-banner is-error">${Object.values(e).map((message) => T.esc(message)).join(" ")}</div>` : ""}
            <div class="sr-field"><label class="sr-label" for="sr-address">Full shop address <span class="sr-required">Required</span></label><input id="sr-address" class="sr-input ${s.address ? "is-filled" : ""} ${e.address ? "is-error" : ""}" type="text" maxlength="300" placeholder="Shop number, building, street and area" value="${T.esc(s.address)}" autocomplete="street-address" /><p id="sr-address-hint" class="sr-hint" role="status">To confirm this is a real shop location, tap ‘Use this device’ while at the shop or move the pin onto its entrance. If you edit the address, confirm the map pin again.</p>${e.address ? `<p class="sr-error-text">${T.esc(e.address)}</p>` : ""}</div>
            <section class="sr-map-picker-card" aria-labelledby="sr-map-picker-title">
              <div class="sr-map-picker-head"><div><strong id="sr-map-picker-title">Confirm the shop pin</strong><p>Press “Use this device” or tap the map and move the pin to the shop entrance.</p></div><button type="button" id="sr-use-device-location" class="sr-btn-ghost">Use this device</button></div>
              <p class="sr-map-pin-label" id="sr-pin-label" role="status">${s.latitude != null && s.longitude != null ? `Shop pin saved · ${state.verifiedGooglePlaceId && state.verifiedGooglePlaceId === s.google_place_id ? "Google Maps location checked" : "Waiting for Google Maps to check this location"}` : "No shop pin checked yet. Use the device button or place the pin on the shop entrance."}</p>
              ${e.google_place_id ? `<p class="sr-error-text" role="alert">${T.esc(e.google_place_id)}</p>` : ""}
              <div id="sr-location-map" class="sr-location-map" role="application" aria-label="Map to select the exact store entrance"></div>
              <p class="sr-hint">Your device location is requested only when you press “Use this device”. The pin helps nearby shoppers find this storefront.</p>
            </section>
            <div class="sr-form-grid"><div class="sr-field"><label class="sr-label" for="sr-city">City <span class="sr-required">Required</span></label><input id="sr-city" class="sr-input ${e.city ? "is-error" : ""}" type="text" maxlength="100" value="${T.esc(s.city)}" autocomplete="address-level2" />${e.city ? `<p class="sr-error-text">${T.esc(e.city)}</p>` : ""}</div><div class="sr-field"><label class="sr-label" for="sr-state">State <span class="sr-required">Required</span></label><input id="sr-state" class="sr-input ${e.state ? "is-error" : ""}" type="text" maxlength="100" value="${T.esc(s.state)}" autocomplete="address-level1" />${e.state ? `<p class="sr-error-text">${T.esc(e.state)}</p>` : ""}</div></div>
            <div class="sr-form-grid"><div class="sr-field"><label class="sr-label" for="sr-postal-code">PIN code <span class="sr-required">Required</span></label><input id="sr-postal-code" class="sr-input ${e.postal_code ? "is-error" : ""}" type="text" inputmode="numeric" maxlength="6" pattern="[1-9][0-9]{5}" value="${T.esc(s.postal_code)}" autocomplete="postal-code" placeholder="6 digits" />${e.postal_code ? `<p class="sr-error-text">${T.esc(e.postal_code)}</p>` : ""}</div><div class="sr-field"><label class="sr-label" for="sr-hours">Opening hours <span class="sr-optional">Optional</span></label><input id="sr-hours" class="sr-input ${s.hours ? "is-filled" : ""}" type="text" maxlength="80" placeholder="10:00 AM to 9:30 PM" value="${T.esc(s.hours)}" /><p class="sr-hint">Shown on your store page when entered.</p></div></div>
            <div class="sr-trust-note"><span aria-hidden="true">⌖</span><p><strong>Register from your store:</strong> Please complete store registration while you are physically at the shop so MallMaze can verify your store location is genuine.</p></div>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Continue to storefront <span aria-hidden="true">→</span></button><div class="sr-btn-row"><button type="button" id="sr-back-btn" class="sr-btn-ghost">← Back</button></div>
          `;
        }

        if (state.step === 3) {
          return `
            <div class="sr-step-intro"><span>STEP 3 OF 4</span><h2 class="sr-form-title">Your digital storefront</h2><p>Add real shop photos and a simple cover. You can finish the design later from your POS.</p></div>
            <div class="sr-photo-upload-card"><div><strong>Shop photos <span class="sr-optional">Optional</span></strong><p>Show shoppers the entrance, shelves, products or interior. Add up to four clear photos.</p></div><label class="sr-photo-add" for="sr-upload-shop-photos"><span aria-hidden="true">＋</span> Add photos<input id="sr-upload-shop-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple /></label></div>
            ${s.store_photos?.length ? `<div class="sr-photo-grid">${s.store_photos.map((url, index) => `<figure><img src="${T.esc(url)}" alt="Shop photo ${index + 1}" loading="lazy" /><button type="button" data-sr-remove-photo="${index}" aria-label="Remove shop photo ${index + 1}">×</button></figure>`).join("")}</div>` : `<div class="sr-photo-empty"><span aria-hidden="true">▧</span><strong>Your shop photos will show here</strong><small>JPG, PNG or WebP · up to 4 photos · 2.5 MB each</small></div>`}
            <div class="sr-form-grid sr-storefront-assets"><div class="sr-field"><label class="sr-label">Store logo <span class="sr-optional">Optional</span></label><label class="sr-upload-box ${s.logo_url ? "has-file" : ""}" for="sr-upload-logo"><span>${s.logo_url ? `${T.esc(state.filenames.logo || "Logo uploaded")}` : "Choose a square logo"}</span><input id="sr-upload-logo" type="file" accept="image/png,image/jpeg,image/webp" /></label><p class="sr-hint">MallMaze fits it to the storefront logo slot.</p></div><div class="sr-field"><label class="sr-label">Cover photo <span class="sr-optional">Optional</span></label><label class="sr-upload-box ${s.banner_url ? "has-file" : ""}" for="sr-upload-banner"><span>${s.banner_url ? `${T.esc(state.filenames.banner || "Cover photo uploaded")}` : "Choose a wide shop photo"}</span><input id="sr-upload-banner" type="file" accept="image/png,image/jpeg,image/webp" /></label><p class="sr-hint">A photo of your real shop works well. No design skills needed.</p></div></div>
            <details class="sr-more-design"><summary>More storefront options <span>Phone cover, headline and colours</span></summary><div class="sr-field"><label class="sr-label">Phone cover <span class="sr-optional">Optional</span></label><label class="sr-upload-box ${s.phone_banner_url ? "has-file" : ""}" for="sr-upload-phone-banner"><span>${s.phone_banner_url ? `${T.esc(state.filenames.phone_banner || "Phone cover uploaded")}` : "Choose a portrait photo"}</span><input id="sr-upload-phone-banner" type="file" accept="image/png,image/jpeg,image/webp" /></label></div><div class="sr-field"><label class="sr-label" for="sr-headline">Store headline <span class="sr-optional">Optional</span></label><input id="sr-headline" class="sr-input" type="text" maxlength="120" placeholder="A short line about your store" value="${T.esc(s.headline)}" /></div><div class="sr-field"><label class="sr-label">Choose your store colour</label><div class="sr-color-row">${T.BRAND_PRESETS.map((c) => `<button type="button" class="sr-swatch ${s.brand_color.toLowerCase() === c.hex ? "is-active" : ""}" style="background:${c.hex};" data-sr-color="${c.hex}" title="${c.label}" aria-label="${c.label}"></button>`).join("")}<input id="sr-color-picker" class="sr-color-input" type="color" value="${T.esc(T.safeHex(s.brand_color))}" aria-label="Custom brand colour" /></div></div><div class="sr-style-grid">${T.STYLE_PRESETS.map((st) => `<button type="button" class="sr-style-btn ${s.style_preset === st.id ? "is-active" : ""}" data-sr-style="${st.id}">${st.label}</button>`).join("")}</div></details>
            <button type="button" id="sr-next-btn" class="sr-btn-primary">Continue to review <span aria-hidden="true">→</span></button><div class="sr-btn-row"><button type="button" id="sr-back-btn" class="sr-btn-ghost">← Back</button></div>
          `;
        }

        const slug = T.slugify(s.slug || s.name);
        return `
          <div class="sr-step-intro"><span>STEP 4 OF 4</span><h2 class="sr-form-title">Review and submit</h2><p>Your store goes through MallMaze review before shoppers can place orders.</p></div>
          <div class="sr-review-card"><div class="sr-review-title"><strong>Store application</strong><span>Check the basics before sending</span></div><dl><div><dt>Store</dt><dd>${T.esc(s.name || "Add store name")}</dd></div><div><dt>Type</dt><dd>${T.esc(s.category || "Add category")}</dd></div><div><dt>Location</dt><dd>${T.esc([s.city, s.state, s.postal_code].filter(Boolean).join(", ") || "Add shop address")}</dd></div><div><dt>Representative</dt><dd>${T.esc(s.representative_name || "Add representative")}</dd></div><div><dt>GSTIN</dt><dd>${T.esc(s.gstin || "Not provided")}</dd></div></dl></div>
          <div class="sr-inventory-optional"><div><strong>Add a few products now</strong><p>Optional. You can also add and manage stock from the POS later.</p></div><span>${state.products.length} added</span></div>
          <div class="sr-form-grid sr-product-draft-grid"><div class="sr-field"><label class="sr-label" for="sr-prod-name">Product name</label><input id="sr-prod-name" class="sr-input" type="text" placeholder="Example: Wireless headphones" value="${T.esc(state.productDraft.name)}" /></div><div class="sr-field"><label class="sr-label" for="sr-prod-price">Selling price (₹)</label><input id="sr-prod-price" class="sr-input" type="number" min="1" inputmode="decimal" placeholder="2499" value="${T.esc(state.productDraft.price)}" /></div><div class="sr-field"><label class="sr-label" for="sr-prod-cat">Product category</label><input id="sr-prod-cat" class="sr-input" type="text" placeholder="Electronics" value="${T.esc(state.productDraft.category)}" /></div><div class="sr-field"><label class="sr-label" for="sr-prod-sizes">Size / variant <span class="sr-optional">Optional</span></label><input id="sr-prod-sizes" class="sr-input" type="text" placeholder="Colour or size" value="${T.esc(state.productDraft.sizes)}" /></div></div>
          <div class="sr-field"><label class="sr-label">Product photo <span class="sr-optional">Optional</span></label><label class="sr-upload-box ${state.productDraft.image_url ? "has-file" : ""}" for="sr-upload-product-photo"><span>${state.productDraft.image_url ? `${T.esc(state.filenames.product_photo || "Photo added")}` : "Choose a product photo"}</span><input id="sr-upload-product-photo" type="file" accept="image/png,image/jpeg,image/webp" /></label></div>
          <button type="button" id="sr-add-prod-btn" class="sr-btn-ghost sr-add-product">＋ Add product</button>
          ${state.products.length ? `<div class="sr-prod-list sr-review-products">${state.products.map((p, idx) => `<div class="sr-prod-item">${p.image_url ? `<img src="${T.esc(p.image_url)}" alt="" />` : ""}<div class="sr-prod-meta"><strong>${T.esc(p.name)}</strong><span>${T.esc(T.formatPrice(p.price_inr))}${p.category ? ` · ${T.esc(p.category)}` : ""}</span></div><button type="button" class="sr-remove-product" data-sr-rm-prod="${idx}">Remove</button></div>`).join("")}</div>` : ""}
          <div class="sr-section-heading"><strong>Store services</strong><span>You can change these later</span></div>
          <label class="sr-toggle-row ${s.offers_delivery ? "is-on" : ""}">
            <span><strong>Offer delivery</strong><small>Let nearby shoppers order for delivery when available.</small></span>
            <input id="sr-opt-delivery" type="checkbox" ${s.offers_delivery ? "checked" : ""} />
          </label>
          <label class="sr-toggle-row ${s.offers_scan_go ? "is-on" : ""}">
            <span><strong>Offer Scan &amp; Go</strong><small>Let shoppers scan products and pay in store.</small></span>
            <input id="sr-opt-scango" type="checkbox" ${s.offers_scan_go ? "checked" : ""} />
          </label>
          <div class="sr-field">
            <label class="sr-label" for="sr-slug">Your MallMaze store link</label>
            <div class="sr-url-input"><span>${T.esc(window.location.host)}/store/</span><input id="sr-slug" class="sr-input is-filled" type="text" value="${T.esc(slug)}" /></div>
            <p class="sr-hint">This is your shareable MallMaze storefront address. You can edit it later.</p>
          </div>
          <div class="sr-trust-note"><span aria-hidden="true">✓</span><p><strong>No bank details needed here.</strong> Bank and payout information is collected later through the protected POS payout setup, after store review.</p></div>
          <button type="button" id="sr-publish-btn" class="sr-btn-primary" ${state.busy ? "disabled aria-busy=\"true\"" : "aria-busy=\"false\""}>${state.busy ? "Submitting application…" : (state.editingId ? "Save store changes" : "Submit store for review")}</button>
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
        initLocationMap();
      };

      let locationMap = null;
      let placeVerificationRequest = 0;
      const initLocationMap = async () => {
        const mapElement = container.querySelector("#sr-location-map");
        if (!mapElement || !window.MM_MAPS?.mountLocationPicker) return;

        const verifyGooglePlace = async (placeId, latitude, longitude) => {
          if (!placeId || !window.MM_API?.businessPlaceDetails) {
            throw new Error("MallMaze Google Places verification is unavailable. Please try again shortly.");
          }
          if (!Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
            throw new Error("Move the map pin onto the storefront so MallMaze can confirm this exact location.");
          }
          const place = await window.MM_API.businessPlaceDetails(placeId, { latitude, longitude });
          if (!place?.place_id) throw new Error("Google Maps could not confirm this shop pin. Move it onto the storefront entrance and try again.");
          return place;
        };

        const autofillAddressFromCoords = async (latitude, longitude, contextLabel) => {
          const requestId = ++placeVerificationRequest;
          const label = container.querySelector("#sr-pin-label");
          const addrHint = container.querySelector("#sr-address-hint");
          state.store.google_place_id = "";
          state.store.google_place_name = "";
          state.verifiedGooglePlaceId = "";
          saveDraft(state);
          if (label) label.textContent = `${contextLabel} Verifying the Google Maps place…`;
          try {
            const details = await window.MM_MAPS?.reverseGeocode?.(latitude, longitude);
            if (requestId !== placeVerificationRequest) return;
            if (!details?.place_id) throw new Error("Google Maps could not match this pin to a shop. Move it directly onto the storefront entrance and try again.");
            const verifiedPlace = await verifyGooglePlace(details.place_id, latitude, longitude);
            if (requestId !== placeVerificationRequest) return;
            let filled = false;
            const verifiedAddress = verifiedPlace.formatted_address || details.formatted_address || "";
            if (verifiedAddress) {
              state.store.address = verifiedAddress;
              state.store.formatted_address = verifiedAddress;
              const addrInput = container.querySelector("#sr-address");
              if (addrInput) { addrInput.value = verifiedAddress; addrInput.classList.add("is-filled"); }
              filled = true;
            }
            if (details?.city) {
              state.store.city = details.city;
              const cityInput = container.querySelector("#sr-city");
              if (cityInput) cityInput.value = details.city;
            }
            if (details?.state) {
              state.store.state = details.state;
              const stateInput = container.querySelector("#sr-state");
              if (stateInput) stateInput.value = details.state;
            }
            if (details?.postal_code) {
              state.store.postal_code = details.postal_code;
              const pinInput = container.querySelector("#sr-postal-code");
              if (pinInput) pinInput.value = details.postal_code;
            }
            state.store.google_place_id = verifiedPlace.place_id;
            state.verifiedGooglePlaceId = verifiedPlace.place_id;
            state.store.google_place_name = verifiedPlace.name || details.place_name || "";
            if (state.store.google_place_name && !state.store.name.trim()) {
              state.store.name = state.store.google_place_name;
            }
            saveDraft(state);
            updatePreviewOnly();
            const placeLabel = state.store.google_place_name ? ` (${state.store.google_place_name})` : "";
            const msg = filled
              ? `Google Maps location checked${placeLabel}. Check the pin and address. MallMaze reviews ownership separately.`
              : `Google Maps location checked${placeLabel}. Enter the shop address below. MallMaze reviews ownership separately.`;
            if (label) label.textContent = msg;
            if (addrHint) addrHint.textContent = msg;
          } catch (error) {
            if (requestId !== placeVerificationRequest) return;
            state.store.google_place_id = "";
            state.store.google_place_name = "";
            state.verifiedGooglePlaceId = "";
            saveDraft(state);
            const message = /not configured|cannot check|temporarily unavailable|unavailable/i.test(String(error?.message || ""))
              ? "MallMaze can’t check this location on Google Maps right now. Please try again later; the store application can be submitted once the shop pin is confirmed."
              : "Google Maps couldn’t confirm a shop at this pin. Zoom in and move the pin directly onto the storefront entrance, then wait for the confirmation message.";
            if (label) label.textContent = message;
            if (addrHint) addrHint.textContent = message;
          }
        };

        locationMap = await window.MM_MAPS.mountLocationPicker(mapElement, {
          latitude: state.store.latitude,
          longitude: state.store.longitude,
          onPick: ({ latitude, longitude }) => {
            state.store.latitude = latitude;
            state.store.longitude = longitude;
            state.store.manual_location_pin = true;
            state.locationNeedsVerification = true;
            saveDraft(state);
            autofillAddressFromCoords(latitude, longitude, `Pin selected (${latitude.toFixed(6)}, ${longitude.toFixed(6)}).`);
          }
        });
        container.querySelector("#sr-use-device-location")?.addEventListener("click", async (event) => {
          const button = event.currentTarget;
          if (!window.MM_GEO?.getCurrentPosition) {
            const label = container.querySelector("#sr-pin-label");
            const addrHint = container.querySelector("#sr-address-hint");
            const msg = "This browser can’t share its location. Tap the map and move the pin onto the shop entrance. Google Maps must confirm the pin before you can submit.";
            if (label) label.textContent = msg;
            if (addrHint) addrHint.textContent = msg;
            return;
          }
          button.disabled = true;
          try {
            const location = await window.MM_GEO.getCurrentPosition();
            if (locationMap) {
              locationMap.setLocation(location.latitude, location.longitude);
            } else {
              state.store.latitude = location.latitude;
              state.store.longitude = location.longitude;
              state.store.manual_location_pin = true;
              state.locationNeedsVerification = true;
              saveDraft(state);
              await autofillAddressFromCoords(location.latitude, location.longitude, `Device location selected (${location.label}).`);
            }
          } catch (error) {
            const label = container.querySelector("#sr-pin-label");
            const addrHint = container.querySelector("#sr-address-hint");
            const msg = "We couldn’t get your device location. Tap the map and move the pin onto the shop entrance instead.";
            if (label) label.textContent = msg;
            if (addrHint) addrHint.textContent = msg;
          } finally {
            button.disabled = false;
          }
        });

        const savedPlaceId = String(state.store.google_place_id || "");
        if (savedPlaceId) {
          const requestId = ++placeVerificationRequest;
          const label = container.querySelector("#sr-pin-label");
          if (label) label.textContent = "Rechecking the saved shop location on Google Maps…";
          try {
            const verifiedPlace = await verifyGooglePlace(savedPlaceId, state.store.latitude, state.store.longitude);
            if (requestId !== placeVerificationRequest || String(state.store.google_place_id || "") !== savedPlaceId) return;
            state.store.google_place_id = verifiedPlace.place_id;
            state.verifiedGooglePlaceId = verifiedPlace.place_id;
            state.store.google_place_name = verifiedPlace.name || state.store.google_place_name || "";
            saveDraft(state);
            if (label) label.textContent = `Shop confirmed on Google Maps${state.store.google_place_name ? ` (${state.store.google_place_name})` : ""}. Check the pin and address.`;
          } catch (error) {
            if (requestId !== placeVerificationRequest || String(state.store.google_place_id || "") !== savedPlaceId) return;
            state.store.google_place_id = "";
            state.store.google_place_name = "";
            state.verifiedGooglePlaceId = "";
            saveDraft(state);
            if (label) label.textContent = "Google Maps could not confirm the saved pin. Move it onto the shop entrance and wait for confirmation.";
          }
        }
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
            if (["address", "city", "state", "postal_code"].includes(key)) {
              if (state.editingId || state.store.google_place_id) state.locationNeedsVerification = true;
              if (state.store.google_place_id) {
                state.store.google_place_id = "";
                state.store.google_place_name = "";
                state.store.formatted_address = "";
                state.verifiedGooglePlaceId = "";
                const pinLabel = container.querySelector("#sr-pin-label");
                if (pinLabel) pinLabel.textContent = "Address changed. Confirm this shop’s map pin again before continuing.";
              }
            }
            if (key === "name" && !state.editingId) state.store.slug = T.slugify(el.value);
            el.classList.toggle("is-filled", Boolean(el.value.trim()));
            saveDraft(state);
            updatePreviewOnly();
          });
        };
        wireText("#sr-name", "name");
        wireText("#sr-category", "category");
        wireText("#sr-address", "address");
      wireText("#sr-city", "city");
      wireText("#sr-state", "state");
      wireText("#sr-postal-code", "postal_code");
        wireText("#sr-hours", "hours");
        wireText("#sr-headline", "headline");
      wireText("#sr-legal-name", "legal_business_name");
      wireText("#sr-business-email", "business_email");
      wireText("#sr-business-phone", "business_phone");
      wireText("#sr-representative-name", "representative_name");
        wireText("#sr-representative-relationship", "representative_relationship");
        container.querySelector("#sr-representative-email")?.addEventListener("input", (event) => {
          state.store.representative_email = event.target.value.trim().toLowerCase();
          state.contactChallenges.email = null;
          state.contactOtp.email = "";
          saveDraft(state);
          const verifyButton = container.querySelector('[data-sr-verify-contact="email"]');
          if (verifyButton) verifyButton.textContent = "Send code";
          container.querySelector('[data-sr-contact-otp="email"]')?.closest(".sr-otp-field")?.remove();
        });
        container.querySelector("#sr-representative-phone")?.addEventListener("input", (event) => {
          state.store.representative_phone = event.target.value.trim();
          state.contactChallenges.phone = null;
          state.contactOtp.phone = "";
          saveDraft(state);
          const verifyButton = container.querySelector('[data-sr-verify-contact="phone"]');
          if (verifyButton) {
            verifyButton.disabled = !event.target.value.trim();
            verifyButton.textContent = event.target.value.trim() ? "Send code" : "Add number first";
          }
          container.querySelector('[data-sr-contact-otp="phone"]')?.closest(".sr-otp-field")?.remove();
        });
        container.querySelectorAll("[data-sr-contact-otp]").forEach((input) => input.addEventListener("input", () => {
          state.contactOtp[input.dataset.srContactOtp] = input.value.replace(/\D/g, "").slice(0, 6);
        }));
      const businessType = container.querySelector("#sr-business-type");
      businessType?.addEventListener("change", () => { state.store.business_type = businessType.value; saveDraft(state); });
      const gstInput = container.querySelector("#sr-gstin");
      gstInput?.addEventListener("input", () => { state.store.gstin = gstInput.value.toUpperCase().replace(/\s/g, "").slice(0, 15); gstInput.value = state.store.gstin; state.store.gst_verification_status = ""; saveDraft(state); });
      container.querySelector("#sr-gst-check")?.addEventListener("click", async (event) => {
        const gstin = String(state.store.gstin || "").trim().toUpperCase();
        if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
          state.bannerMsg = "Enter a structurally valid 15-character GSTIN first."; state.bannerIsError = true; render(); return;
        }
        event.currentTarget.disabled = true;
        const status = container.querySelector("#sr-gst-status");
        if (status) status.textContent = "Checking GSTIN…";
        try {
          const result = await window.MM_API.verifyBusinessGstin(gstin);
          state.store.gst_verification_status = result.verification_status || "manual_review_required";
          state.store.gst_verification_checked_at = result.checked_at || "";
          saveDraft(state);
          render();
        } catch (error) {
          state.bannerMsg = error.message || "GST verification is unavailable. You can submit for manual review.";
          state.bannerIsError = true; render();
        }
      });

      const placeSearch = container.querySelector("#sr-place-search");
      const placeResults = container.querySelector("#sr-place-results");
      let placeTimer = null;
      let placeRequest = 0;
      const placeSession = state.placeSession || (state.placeSession = `mm-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      placeSearch?.addEventListener("input", () => {
        clearTimeout(placeTimer);
        const input = placeSearch.value.trim();
        if (input.length < 3) { if (placeResults) placeResults.innerHTML = ""; return; }
        const requestId = ++placeRequest;
        placeTimer = setTimeout(async () => {
          try {
            const response = await window.MM_API.businessPlacesAutocomplete(input, placeSession);
            if (requestId !== placeRequest || !placeResults) return;
            placeResults.innerHTML = `${(response.predictions || []).map((item, index) => `<button type="button" class="sr-prod-item" role="option" data-sr-place="${index}"><span class="sr-prod-meta"><strong>${T.esc(item.primary_text)}</strong><span>${T.esc(item.secondary_text || item.text)}</span></span></button>`).join("") || '<p class="sr-hint">No matching business. You can enter the address manually.</p>'}<p class="sr-hint" style="text-align:right;"><img src="https://maps.gstatic.com/mapfiles/api-3/images/google4.png" alt="Google" style="display:inline;width:55px;height:auto;vertical-align:middle;" /></p>`;
            placeResults.querySelectorAll("[data-sr-place]").forEach((button) => button.addEventListener("click", async () => {
              const item = (response.predictions || [])[Number(button.dataset.srPlace)];
              if (!item) return;
              state.bannerMsg = "Loading selected business details…"; state.bannerIsError = false; render();
              try {
                const initialDetails = await window.MM_API.businessPlaceDetails(item.place_id);
                const details = Number.isFinite(Number(initialDetails?.latitude)) && Number.isFinite(Number(initialDetails?.longitude))
                  ? await window.MM_API.businessPlaceDetails(item.place_id, { latitude: Number(initialDetails.latitude), longitude: Number(initialDetails.longitude) })
                  : initialDetails;
                state.store.google_place_id = details.place_id;
                state.verifiedGooglePlaceId = details.place_id;
                state.locationNeedsVerification = true;
                state.store.google_place_name = details.name || item.primary_text;
                state.store.name = details.name || state.store.name;
                state.store.address = details.formatted_address || state.store.address;
                state.store.latitude = details.latitude;
                state.store.longitude = details.longitude;
                state.store.manual_location_pin = false;
                state.store.formatted_address = details.formatted_address || "";
                const components = Array.isArray(details.address_components) ? details.address_components : [];
                const component = (type) => components.find((part) => (part.types || []).includes(type))?.longText || "";
                state.store.city = component("locality") || component("administrative_area_level_2") || state.store.city;
                state.store.state = component("administrative_area_level_1") || state.store.state;
                state.store.postal_code = component("postal_code") || state.store.postal_code;
                state.bannerMsg = "Location selected. Confirm or correct the address before continuing.";
                state.bannerIsError = false; saveDraft(state); render();
              } catch (error) { state.bannerMsg = error.message || "Could not load this place."; state.bannerIsError = true; render(); }
            }));
          } catch (error) {
            if (requestId === placeRequest && placeResults) placeResults.innerHTML = `<p class="sr-hint">${T.esc(error.message || "Google Maps search is unavailable. Confirm the shop by moving the map pin onto its entrance.")}</p>`;
          }
        }, 300);
      });
      container.querySelector("#sr-clear-place")?.addEventListener("click", () => { state.locationNeedsVerification = true; state.store.google_place_id = ""; state.store.google_place_name = ""; state.store.latitude = null; state.store.longitude = null; state.store.manual_location_pin = false; saveDraft(state); render(); });

      container.querySelectorAll("[data-sr-verify-contact]").forEach((button) => button.addEventListener("click", async () => {
        const channel = button.dataset.srVerifyContact;
        const input = container.querySelector(channel === "email" ? "#sr-representative-email" : "#sr-representative-phone");
        const identifier = String(input?.value || "").trim();
        const normalizedIdentifier = channel === "phone" ? identifier.replace(/[\s()-]/g, "") : identifier.toLowerCase();
        const validIdentifier = channel === "email" ? /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(identifier) : /^\+[1-9]\d{7,14}$/.test(normalizedIdentifier);
        if (!validIdentifier) { state.bannerMsg = channel === "email" ? "Enter a valid account email first." : "Enter the full mobile number with country code, such as +91 90000 12345."; state.bannerIsError = true; render(); return; }
        button.disabled = true;
        try {
          const currentChallenge = state.contactChallenges[channel];
          if (!currentChallenge || currentChallenge.value !== normalizedIdentifier) {
            const issued = await window.MM_API.requestOtp({ identifier: normalizedIdentifier, purpose: "bind_contact" });
            state.contactChallenges[channel] = { challenge_id: issued.challenge_id, value: normalizedIdentifier };
            state.contactOtp[channel] = "";
            state.bannerMsg = `MallMaze sent a separate contact-verification code to your ${channel}. Use the newest code from this registration page, not a sign-in code.`;
            state.bannerIsError = false;
            render();
            return;
          }
          const otp = String(state.contactOtp[channel] || container.querySelector(`[data-sr-contact-otp="${channel}"]`)?.value || "").trim();
          if (!/^\d{6}$/.test(otp)) { state.bannerMsg = "Enter the 6-digit verification code."; state.bannerIsError = true; render(); return; }
          const result = await window.MM_API.updateProfile({ challenge_id: currentChallenge.challenge_id, otp });
          state.account = result?.user || state.account;
          state.store.representative_email = String(state.account?.email || state.store.representative_email).toLowerCase();
          state.store.representative_phone = String(state.account?.phone || state.store.representative_phone);
          state.store.business_email = state.store.business_email || state.store.representative_email;
          state.store.business_phone = state.store.business_phone || state.store.representative_phone;
          state.contactChallenges[channel] = null;
          state.contactOtp[channel] = "";
          state.bannerMsg = `${channel === "email" ? "Email" : "Mobile"} verified on your MallMaze account.`;
          state.bannerIsError = false; saveDraft(state); render();
        } catch (error) {
          state.bannerMsg = error.message || `Could not verify ${channel}.`;
          state.bannerIsError = true; render();
        }
      }));
      container.querySelectorAll("[data-sr-resend-contact]").forEach((button) => button.addEventListener("click", () => {
        const channel = button.dataset.srResendContact;
        state.contactChallenges[channel] = null;
        state.contactOtp[channel] = "";
        container.querySelector(`[data-sr-verify-contact="${channel}"]`)?.click();
      }));
      container.querySelector("#sr-business-documents")?.addEventListener("change", (event) => {
        const files = Array.from(event.target.files || []);
        const allowed = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
        if (files.length > 4 || files.some((file) => file.size > 2 * 1024 * 1024 || !allowed.has(file.type))) {
          state.bannerMsg = "Choose up to four PDF, JPEG, PNG, or WebP files, each no larger than 2 MB.";
          state.bannerIsError = true;
          event.target.value = "";
          render();
          return;
        }
        state.pendingDocuments = files;
        state.bannerMsg = files.length ? `${files.length} document${files.length === 1 ? "" : "s"} ready to submit securely.` : "";
        state.bannerIsError = false;
        render();
      });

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

        container.querySelector("#sr-upload-shop-photos")?.addEventListener("change", async (event) => {
          const files = Array.from(event.target.files || []);
          const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
          const remaining = Math.max(0, 4 - (state.store.store_photos || []).length);
          if (files.length > remaining || files.some((file) => file.size > 2.5 * 1024 * 1024 || !allowed.has(file.type))) {
            state.bannerMsg = remaining ? `Choose up to ${remaining} more JPG, PNG, or WebP photos, each no larger than 2.5 MB.` : "You have added the maximum of four shop photos.";
            state.bannerIsError = true;
            render();
            return;
          }
          try {
            for (const file of files) {
              state.bannerMsg = `Adding shop photo ${state.store.store_photos.length + 1} of ${Math.min(4, (state.store.store_photos.length || 0) + files.length)}…`;
              state.bannerIsError = false;
              render();
              const url = await uploadAsset(file, "store_photos");
              state.store.store_photos = [...(state.store.store_photos || []), url].slice(0, 4);
              state.filenames.store_photos = [...(state.filenames.store_photos || []), file.name].slice(0, 4);
              saveDraft(state);
            }
            state.bannerMsg = "Shop photos added to your storefront.";
            state.bannerIsError = false;
            render();
          } catch (error) {
            state.bannerMsg = error?.message || "Could not add a shop photo. Please try again.";
            state.bannerIsError = true;
            render();
          }
        });
        container.querySelectorAll("[data-sr-remove-photo]").forEach((button) => button.addEventListener("click", () => {
          const index = Number(button.dataset.srRemovePhoto);
          state.store.store_photos = (state.store.store_photos || []).filter((_, photoIndex) => photoIndex !== index);
          state.filenames.store_photos = (state.filenames.store_photos || []).filter((_, photoIndex) => photoIndex !== index);
          saveDraft(state);
          render();
        }));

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
        wireCheck("#sr-opt-scango", "offers_scan_go");
        container.querySelector("#sr-slug")?.addEventListener("input", (e) => {
          state.store.slug = T.slugify(String(e.target.value).replace(/^\/?store\/?/i, ""));
          saveDraft(state);
        });

        container.querySelector("#sr-publish-btn")?.addEventListener("click", async () => {
          const invalidStep = [1, 2].find((step) => !validateStep(state, step));
          if (invalidStep) { state.step = invalidStep; render(); return; }
          state.busy = true;
          state.bannerMsg = "Submitting your store application…";
          state.bannerIsError = false;
          render();
          try {
            const slug = T.slugify(state.store.slug || state.store.name);
            const payload = {
              ...(state.editingId ? { id: state.editingId } : { id: slug }),
              ...state.store,
              slug,
              show_hours: Boolean(String(state.store.hours || "").trim()),
              is_published: state.editingId ? Boolean(state.store.is_published) : false,
              ...(state.pendingDocuments.length ? { documents: await Promise.all(state.pendingDocuments.map(async (file) => ({ name: file.name, data_url: await readFileAsDataUrl(file) }))) } : {})
            };
            const res = state.editingId
              ? await window.MM_API.saveAutoshelfStore(payload)
              : await window.MM_API.submitStoreApplication(payload);
            const savedStore = res?.store || payload;
            const productErrors = [];
            for (const p of state.products) {
              try {
                await window.MM_API.saveAutoshelfProduct({ ...p, store_id: savedStore.id, is_active: true });
              } catch (productError) {
                productErrors.push(productError?.message || p.name);
              }
            }
            localStorage.removeItem(activeDraftKey);
            if (state.editingId) {
              window.location.href = `/store/${encodeURIComponent(savedStore.slug || savedStore.id)}`;
            } else {
              state.busy = false;
              state.applicationSubmitted = true;
              state.submittedStoreId = String(savedStore.id || "");
              const savedProductCount = Math.max(0, state.products.length - productErrors.length);
              const verifiedPlaceName = String(res?.store?.google_place_name || "").trim();
              const reviewNote = `The application remains pending while MallMaze reviews business proof or confirms the storefront in person. Google Maps location checked${verifiedPlaceName ? ` for ${verifiedPlaceName}` : ""}; contact OTP confirms account access, not business ownership. Shoppers can see the storefront after approval; online checkout and payouts also require bank verification.`;
              state.postSubmitNote = productErrors.length
                ? `${reviewNote} ${productErrors.length} starter product${productErrors.length === 1 ? " did" : "s did"} not save. Open Products & stock to add or retry them.`
                : savedProductCount === 0
                  ? `${reviewNote} No products were added during registration. Open Products & stock to create your first listing.`
                  : `${reviewNote} ${savedProductCount} starter product${savedProductCount === 1 ? " is" : "s are"} saved in your store workspace.`;
              render();
            }
          } catch (err) {
            state.busy = false;
            const duplicate = err?.data?.duplicate;
            if (duplicate?.id && window.confirm(`${err.message}\n\nIf you represent this business, submit an access request to its current owner for review? This will not transfer ownership.`)) {
              try {
                const access = await window.MM_API.requestStoreAccess({ store_id: duplicate.id, message: "I represent this business and request access to manage its MallMaze listing." });
                state.bannerMsg = access.message || "Access request submitted for review.";
                state.bannerIsError = false;
                render();
                return;
              } catch (accessError) {
                state.bannerMsg = accessError.message || "Could not submit the access request.";
                state.bannerIsError = true;
              }
            }
            if (/login required|401/i.test(String(err?.message || ""))) {
              saveDraft(state);
              window.location.href = `/signin.html?role=shop&next=${encodeURIComponent("/register-store.html")}`;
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
