(function () {
  const money = (n) => `Rs ${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
  const escapeHtml = (value) => String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  async function ensureLogin(role = "customer") {
    if (window.MM_API?.token?.()) return true;
    toast?.("Please sign in first.", { type: "bad", title: "Sign In Required" });
    const next = `${location.pathname.split("/").pop() || "index.html"}${location.search || ""}`;
    setTimeout(() => { window.location.href = `login.html?role=${encodeURIComponent(role)}&next=${encodeURIComponent(next)}`; }, 500);
    return false;
  }

  async function mountSmartPicks(container, query, city) {
    if (!container || !query || !window.MM_API?.smartSearch) return;
    container.innerHTML = `<div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">Finding best matches for "${escapeHtml(query)}"…</div>`;
    try {
      const data = await window.MM_API.smartSearch({ q: query, city, limit: 6 });
      if (!data.picks?.length) {
        container.innerHTML = `<div class="rounded-2xl border border-border bg-muted p-4 text-sm text-muted-foreground">No smart matches yet. Try a broader search or browse local stores.</div>`;
        return;
      }
      container.innerHTML = `
        <section class="mb-8 rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-5 shadow-card">
          <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between mb-4">
            <div>
              <p class="text-xs font-extrabold uppercase tracking-wide text-amber-700">Smart Match</p>
              <h2 class="text-xl font-extrabold">Top picks for "${escapeHtml(data.query)}"</h2>
              <p class="text-sm text-muted-foreground mt-1">Ranked by size, fit, color, price, quality across local stores${city ? ` in ${escapeHtml(city)}` : ""}.</p>
            </div>
            <span class="inline-flex w-fit rounded-full bg-white border border-amber-200 px-3 py-1 text-xs font-bold text-amber-800">${data.total_found} found · showing ${data.picks.length}</span>
          </div>
          <div class="grid gap-3 md:grid-cols-2">
            ${data.picks.map((pick) => `
              <article class="rounded-xl border border-border bg-white p-4">
                <div class="flex gap-3">
                  <img src="${escapeHtml(pick.image_url || "assets/media/hero-mall.jpg")}" alt="" class="h-20 w-20 rounded-lg object-cover bg-muted" loading="lazy" />
                  <div class="min-w-0 flex-1">
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <p class="text-xs font-bold text-amber-700">${escapeHtml(pick.badge)} · #${pick.rank}</p>
                        <h3 class="font-extrabold truncate">${escapeHtml(pick.name)}</h3>
                        <p class="text-xs text-muted-foreground truncate">${escapeHtml(pick.store_name)}</p>
                      </div>
                      <p class="font-extrabold whitespace-nowrap">${money(pick.price_inr)}</p>
                    </div>
                    <div class="mt-2 flex flex-wrap gap-1 text-[11px]">
                      ${pick.attrs?.size ? `<span class="rounded-full bg-slate-100 px-2 py-0.5 font-semibold">Size ${escapeHtml(pick.attrs.size)}</span>` : ""}
                      ${pick.attrs?.color ? `<span class="rounded-full bg-blue-50 text-blue-700 px-2 py-0.5 font-semibold">${escapeHtml(pick.attrs.color)}</span>` : ""}
                      ${pick.attrs?.fit ? `<span class="rounded-full bg-emerald-50 text-emerald-700 px-2 py-0.5 font-semibold">${escapeHtml(pick.attrs.fit)} fit</span>` : ""}
                      <span class="rounded-full bg-violet-50 text-violet-700 px-2 py-0.5 font-semibold">Quality ${Math.round(pick.breakdown?.quality_score || 0)}</span>
                    </div>
                    <ul class="mt-2 text-[11px] text-muted-foreground list-disc pl-4">${(pick.reasons || []).slice(0, 2).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
                    <div class="mt-3 flex flex-wrap gap-2">
                      <a href="product.html?id=${encodeURIComponent(pick.product_id)}" class="mm-action mm-action-sm mm-action-primary">View</a>
                      <button type="button" class="mm-action mm-action-sm mm-action-outline" data-reserve-id="${escapeHtml(pick.product_id)}">Reserve</button>
                    </div>
                  </div>
                </div>
              </article>
            `).join("")}
          </div>
        </section>
      `;
      container.querySelectorAll("[data-reserve-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          window.location.href = `product.html?id=${encodeURIComponent(btn.getAttribute("data-reserve-id") || "")}&reserve=1`;
        });
      });
    } catch (error) {
      container.innerHTML = `<div class="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">${escapeHtml(error.message || String(error))}</div>`;
    }
  }

  async function renderReservationsPage() {
    const container = document.getElementById("reservations-container");
    if (!container) return;
    if (!(await ensureLogin())) {
      container.innerHTML = `<p class="text-muted-foreground">Login to view reservations.</p>`;
      return;
    }
    container.innerHTML = `<p class="text-muted-foreground">Loading reservations…</p>`;
    try {
      const data = await window.MM_API.reservations();
      const rows = data.reservations || [];
      container.innerHTML = `
        <div class="space-y-6">
          <p class="text-muted-foreground max-w-2xl">Reserve products at local stores, visit to try size/fit, pay in-store or order delivery later. Pickup OTP is shown after confirmation.</p>
          ${rows.length ? rows.map((r) => `
            <article class="rounded-2xl border border-border bg-card p-5">
              <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <p class="text-xs font-bold uppercase tracking-wide text-muted-foreground">${escapeHtml(r.status || "confirmed")}</p>
                  <h2 class="text-xl font-extrabold">${escapeHtml(r.product_name || "Product")}</h2>
                  <p class="text-sm text-muted-foreground">${escapeHtml(r.store_name || "")}</p>
                  <p class="text-sm mt-2">Pickup: <b>${escapeHtml(r.pickup_date || "Within 48 hours")}</b> · ${escapeHtml(r.pickup_slot || "")}</p>
                  ${r.size ? `<p class="text-sm">Size: <b>${escapeHtml(r.size)}</b>${r.color ? ` · Color: <b>${escapeHtml(r.color)}</b>` : ""}</p>` : ""}
                  ${r.status === "confirmed" ? `<p class="mt-3 inline-flex rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm font-bold text-emerald-800">Store pickup OTP: ${escapeHtml(r.otp_code || "----")}</p>` : ""}
                </div>
                <div class="flex flex-wrap gap-2">
                  <a href="store.html?id=${encodeURIComponent(r.store_id || "")}" class="mm-action mm-action-outline mm-action-sm">Store</a>
                  ${r.status === "confirmed" ? `<button type="button" class="mm-action mm-action-sm mm-action-ghost" data-cancel-rsv="${escapeHtml(r.id)}">Cancel</button>` : ""}
                </div>
              </div>
            </article>
          `).join("") : `<div class="rounded-2xl border border-dashed border-border bg-muted p-8 text-center"><p class="font-bold">No reservations yet</p><p class="text-sm text-muted-foreground mt-2">Search products and tap Reserve to hold an item at a local store.</p><a href="products.html" class="mm-action mm-action-primary mm-action-sm mt-4 inline-flex">Browse products</a></div>`}
        </div>
      `;
      container.querySelectorAll("[data-cancel-rsv]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await window.MM_API.cancelReservation({ id: btn.getAttribute("data-cancel-rsv") });
            toast?.("Reservation cancelled.", { type: "ok", title: "Reservation" });
            renderReservationsPage();
          } catch (error) {
            toast?.(error.message || String(error), { type: "bad", title: "Reservation" });
          }
        });
      });
    } catch (error) {
      container.innerHTML = `<p class="text-rose-600">${escapeHtml(error.message || String(error))}</p>`;
    }
  }

  async function reserveProduct(product, options) {
    if (!(await ensureLogin())) return;
    const price = Number(product.price || 600);
    const tokenAmount = Math.max(10, Math.round(price * 0.07));
    const balanceDue = price - tokenAmount;
    
    const confirmed = confirm(
      `🏬 Reserve & Pick Up In-Store (48h Hold)\n\n` +
      `Product: ${product.name}\n` +
      `Total Value: ₹${price}\n` +
      `• 7% Token Due Online: ₹${tokenAmount} (Platform Cut)\n` +
      `• Remaining Balance at Shop: ₹${balanceDue}\n` +
      `• Delivery Fee: ₹0 (In-Store Pickup)\n\n` +
      `Would you like to pay the ₹${tokenAmount} reservation token and lock this item?`
    );
    if (!confirmed) return;

    const payload = {
      product_id: product.id,
      store_id: product.storeId || product.store_id || "store-1790518797286-860",
      product_name: product.name,
      store_name: product.storeName || product.store_name || "Neighborhood Partner Store",
      price: price,
      size: options?.size || product.size || "",
      color: options?.color || product.color || "",
      pickup_date: options?.pickup_date || new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      pickup_slot: options?.pickup_slot || "11:00 AM - 1:00 PM",
      payment_method: "UPI (7% Token Paid)",
      qty: 1
    };

    try {
      const result = await window.MM_API.createReservation(payload);
      toast?.(`🔒 Reserved! 7% Token (₹${tokenAmount}) Paid. Pickup OTP: ${result.reservation?.otp_code || "sent"}`, { type: "ok", title: "Reservation Confirmed", ms: 5000 });
      setTimeout(() => { window.location.href = "reservations.html"; }, 700);
    } catch (err) {
      toast?.(err.message || "Reservation failed", { type: "bad", title: "Reservation Error" });
    }
  }

  async function renderRegisterStorePage() {
    const root = document.getElementById("register-store-root");
    if (!root) return;
    if (!(await ensureLogin("shop"))) {
      root.innerHTML = `
        <section class="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-white p-7 text-center shadow-sm">
          <span class="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-xl text-amber-800" aria-hidden="true">↗</span>
          <h2 class="mt-4 text-xl font-extrabold text-slate-900">Sign in to register your store</h2>
          <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-600">Use your MallMaze account first. After you submit your store details, we’ll send you to the Merchant POS portal.</p>
          <a class="mt-5 inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-sm font-extrabold text-white hover:bg-slate-700" href="login.html?role=shop&amp;next=register-store.html">Continue as a Store Partner <span class="ml-2" aria-hidden="true">→</span></a>
        </section>`;
      return;
    }
    let account = {};
    try { account = (await window.MM_API.me())?.user || {}; } catch { account = {}; }
    root.innerHTML = `
      <div class="mm-register-shell">
        <aside class="mm-register-aside">
          <span class="mm-register-kicker">Sell on MallMaze</span>
          <h1 class="mm-register-title">Register your local store</h1>
          <p class="mm-register-lead">Get a verified storefront, accept orders, and receive automated bank payouts when customers pay.</p>
          <div class="mm-register-steps" aria-label="Registration steps">
            <article class="mm-register-step"><span>1</span><div><strong>Store profile</strong><p>Name, category, address, and owner contact.</p></div></article>
            <article class="mm-register-step"><span>2</span><div><strong>Verification</strong><p>Admin reviews your shop within 24–48 hours.</p></div></article>
            <article class="mm-register-step"><span>3</span><div><strong>Bank setup</strong><p>Razorpay linked account for automatic payouts.</p></div></article>
            <article class="mm-register-step"><span>4</span><div><strong>Go live</strong><p>Upload products and start selling locally.</p></div></article>
          </div>
          <div class="mm-register-benefits">
            <p class="text-sm font-extrabold text-slate-800">Why join MallMaze?</p>
            <ul>
              <li>Free QR storefront for walk-in customers</li>
              <li>Automated Razorpay payouts to your bank</li>
              <li>Reservations, delivery orders, and analytics</li>
              <li>No POS replacement — upload products manually</li>
            </ul>
          </div>
        </aside>

        <form id="register-store-form" class="mm-store-form">
          <div class="mm-store-form-head">
            <h2 class="text-lg font-extrabold text-slate-900">Store application</h2>
            <p class="text-sm text-muted-foreground mt-1">Fields marked <span class="text-rose-600">*</span> are required.</p>
          </div>
          <div class="mm-store-form-body">
            <section class="mm-form-section">
              <div class="mm-form-section-head">
                <div>
                  <p class="mm-form-section-title">Store details</p>
                  <p class="mm-form-section-desc">Basic information shown on your public storefront.</p>
                </div>
                <span class="mm-form-section-badge">Step 1</span>
              </div>
              <div class="mm-form-grid cols-2">
                <label class="mm-field" style="grid-column:1/-1"><span class="mm-field-label">Store name <span class="mm-req">*</span></span><input required id="rs-name" class="mm-input" placeholder="e.g. FitZone Sports Hyderabad" /></label>
                <label class="mm-field"><span class="mm-field-label">Category <span class="mm-req">*</span></span>
                  <select id="rs-category" class="mm-select" required>
                    <option value="" disabled selected>Choose a category</option><option>Fashion</option><option>Sports</option><option>Electronics</option><option>Beauty</option><option>Home & Living</option><option>Gym Equipment</option><option>General</option>
                  </select>
                </label>
                <label class="mm-field"><span class="mm-field-label">City <span class="mm-req">*</span></span><input required id="rs-city" class="mm-input" autocomplete="address-level2" placeholder="Your store city" /></label>
                <label class="mm-field" style="grid-column:1/-1"><span class="mm-field-label">Full registered street address <span class="mm-req">*</span></span><input required minlength="10" id="rs-address" class="mm-input" placeholder="Building, street, area" autocomplete="street-address" /></label>
                <label class="mm-field"><span class="mm-field-label">PIN code <span class="mm-req">*</span></span><input required id="rs-postal-code" class="mm-input" inputmode="numeric" pattern="[1-9][0-9]{5}" maxlength="6" autocomplete="postal-code" placeholder="6-digit PIN code" /></label>
              </div>
            </section>

            <section class="mm-form-section">
              <div class="mm-form-section-head">
                <div>
                  <p class="mm-form-section-title">Owner contact</p>
                  <p class="mm-form-section-desc">Used for verification and customer support routing.</p>
                </div>
                <span class="mm-form-section-badge">Step 2</span>
              </div>
              <div class="mm-form-grid cols-2">
                <label class="mm-field"><span class="mm-field-label">Owner name <span class="mm-req">*</span></span><input required id="rs-owner" class="mm-input" value="${escapeHtml(account.name || "")}" autocomplete="name" /></label>
                <label class="mm-field"><span class="mm-field-label">Phone <span class="mm-req">*</span></span><input required id="rs-phone" class="mm-input" inputmode="tel" placeholder="+91 90000 12345" value="${escapeHtml(account.phone || "")}" autocomplete="tel" /></label>
                <label class="mm-field" style="grid-column:1/-1"><span class="mm-field-label">GST / Shop ID</span><span class="mm-field-hint">Optional — speeds up verification</span><input id="rs-doc" class="mm-input" placeholder="GSTIN or license reference" /></label>
              </div>
            </section>

      <section class="mm-bank-panel">
              <div class="mm-bank-panel-head">
                <span class="mm-bank-panel-icon" aria-hidden="true">₹</span>
                <div>
                  <p class="mm-bank-panel-title">Bank account for automated payouts</p>
                  <p class="mm-bank-panel-desc">When customers pay through MallMaze, your product share is transferred automatically via Razorpay Route.</p>
                </div>
              </div>
              <p class="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">Before saving, MallMaze sends a one-time code to your verified account contact. Razorpay checks the bank destination using its bank verification process; verification may take 10–15 minutes. MallMaze stores only the masked account returned by Razorpay. Enter the exact account holder name. Payouts remain paused until Razorpay reports the account as verified.</p>
              <div class="mm-form-grid cols-2">
                <label class="mm-field" style="grid-column:1/-1"><span class="mm-field-label">Account holder name <span class="mm-req">*</span></span><input required id="rs-beneficiary" class="mm-input" placeholder="Exactly as per bank records" /></label>
                <label class="mm-field" style="grid-column:1/-1"><span class="mm-field-label">Account number <span class="mm-req">*</span></span><input required id="rs-account" type="password" class="mm-input" inputmode="numeric" autocomplete="off" pattern="[0-9]{5,20}" placeholder="5–20 digit bank account number" /></label>
                <label class="mm-field"><span class="mm-field-label">IFSC code <span class="mm-req">*</span></span><input required id="rs-ifsc" class="mm-input uppercase" pattern="[A-Za-z]{4}0[A-Za-z0-9]{6}" maxlength="11" placeholder="HDFC0001234" /></label>
                <label class="mm-field"><span class="mm-field-label">Account type <span class="mm-req">*</span></span>
                  <select id="rs-account-type" class="mm-select" required>
                    <option value="current">Current</option>
                    <option value="savings">Savings</option>
                  </select>
                </label>
                <label class="mm-field"><span class="mm-field-label">State <span class="mm-req">*</span></span>
                  <select id="rs-state" class="mm-select" required>
                    <option value="" disabled selected>Choose a state</option><option>Andaman and Nicobar Islands</option><option>Andhra Pradesh</option><option>Arunachal Pradesh</option><option>Assam</option><option>Bihar</option><option>Chandigarh</option><option>Chhattisgarh</option><option>Dadra and Nagar Haveli and Daman and Diu</option><option>Delhi</option><option>Goa</option><option>Gujarat</option><option>Haryana</option><option>Himachal Pradesh</option><option>Jammu and Kashmir</option><option>Jharkhand</option><option>Karnataka</option><option>Kerala</option><option>Ladakh</option><option>Lakshadweep</option><option>Madhya Pradesh</option><option>Maharashtra</option><option>Manipur</option><option>Meghalaya</option><option>Mizoram</option><option>Nagaland</option><option>Odisha</option><option>Puducherry</option><option>Punjab</option><option>Rajasthan</option><option>Sikkim</option><option>Tamil Nadu</option><option>Telangana</option><option>Tripura</option><option>Uttar Pradesh</option><option>Uttarakhand</option><option>West Bengal</option>
                  </select>
                </label>
                <label class="mm-field"><span class="mm-field-label">Business PAN</span><span class="mm-field-hint">Optional for proprietorship accounts</span><input id="rs-pan" class="mm-input uppercase" placeholder="ABCDE1234F" maxlength="10" /></label>
              </div>
              <label class="mt-3 flex items-start gap-2 text-xs leading-5 text-slate-700"><input id="rs-bank-authorized" type="checkbox" required class="mt-1" /><span>I am the account holder or legally authorized to submit this payout bank account, and I confirm these details are accurate.</span></label>
              <label class="mt-2 flex items-start gap-2 text-xs leading-5 text-slate-700"><input id="rs-razorpay-terms" type="checkbox" required class="mt-1" /><span>I accept the <a href="https://razorpay.com/oauth-tncs/" target="_blank" rel="noopener noreferrer" class="font-bold text-blue-700 underline">Razorpay Route terms</a> for this linked payout account.</span></label>
            </section>

            <section id="rs-bank-otp-panel" class="mt-4 hidden rounded-2xl border border-blue-200 bg-blue-50 p-4" aria-live="polite">
              <p id="rs-bank-otp-message" class="text-sm leading-6 text-blue-950">A security code will be sent to your verified MallMaze email or phone before bank details are saved.</p>
              <label class="mm-field mt-3"><span class="mm-field-label">Security code</span><input id="rs-bank-otp" class="mm-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" /></label>
              <button id="rs-send-bank-otp" type="button" class="mt-2 text-sm font-bold text-blue-800 underline">Send a new code</button>
            </section>
            <button type="submit" class="mm-form-submit">Verify and submit store</button>
          </div>
        </form>
      </div>
    `;
    const storeForm = document.getElementById("register-store-form");
    let bankOtpChallenge = null;
    const readBankPayload = () => ({
      name: document.getElementById("rs-name")?.value,
      category: document.getElementById("rs-category")?.value,
      city: document.getElementById("rs-city")?.value,
      state: document.getElementById("rs-state")?.value,
      address: document.getElementById("rs-address")?.value,
      postal_code: document.getElementById("rs-postal-code")?.value,
      owner_name: document.getElementById("rs-owner")?.value,
      owner_email: account.email || "",
      phone: document.getElementById("rs-phone")?.value,
      verification_doc: document.getElementById("rs-doc")?.value,
      beneficiary_name: document.getElementById("rs-beneficiary")?.value,
      account_number: document.getElementById("rs-account")?.value,
      ifsc_code: document.getElementById("rs-ifsc")?.value,
      account_type: document.getElementById("rs-account-type")?.value,
      pan: document.getElementById("rs-pan")?.value,
      bank_terms_accepted: document.getElementById("rs-bank-authorized")?.checked === true,
      razorpay_terms_accepted: document.getElementById("rs-razorpay-terms")?.checked === true
    });
    const requestStoreBankOtp = async (bankPayload) => {
      const panel = document.getElementById("rs-bank-otp-panel");
      const message = document.getElementById("rs-bank-otp-message");
      const result = await window.MM_API.requestStoreRegistrationBankOtp(bankPayload);
      bankOtpChallenge = result;
      panel?.classList.remove("hidden");
      if (message) message.textContent = result.message || `A code was sent to ${result.destination}. It expires in 5 minutes.`;
      document.getElementById("rs-bank-otp")?.focus();
      return result;
    };
    document.getElementById("rs-send-bank-otp")?.addEventListener("click", async () => {
      try {
        const result = await requestStoreBankOtp(readBankPayload());
        toast?.(result.message || "Security code sent.", { type: "ok", title: "Bank verification" });
      } catch (error) {
        toast?.(error.message || String(error), { type: "bad", title: "Bank verification" });
      }
    });
    storeForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!(await ensureLogin("shop"))) return;
      const submit = storeForm.querySelector('[type="submit"]');
      if (submit) { submit.disabled = true; submit.textContent = "Submitting store…"; }
      try {
        if (!bankOtpChallenge) {
          const result = await requestStoreBankOtp(readBankPayload());
          if (submit) { submit.disabled = false; submit.textContent = "Verify code & submit store"; }
          toast?.(result.message || "Enter the security code sent to your verified contact.", { type: "ok", title: "Bank verification", ms: 5000 });
          return;
        }
        const payload = {
          ...readBankPayload(),
          draft_id: bankOtpChallenge.draft_id,
          challenge_id: bankOtpChallenge.challenge_id,
          security_code: document.getElementById("rs-bank-otp")?.value
        };
        const result = await window.MM_API.registerStore(payload);
        const storeId = String(result.store?.id || "");
        if (!storeId) throw new Error("The store was saved, but MallMaze did not return its store ID. Please contact support before submitting again.");
        toast?.(result.message || "Store submitted. Bank verification may take a few minutes.", { type: "ok", title: "Registration", ms: 5000 });
        root.innerHTML = `
          <section class="mx-auto max-w-2xl rounded-2xl border border-emerald-200 bg-white p-7 text-center shadow-sm">
            <span class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-50 text-xl font-black text-emerald-700" aria-hidden="true">✓</span>
            <p class="mt-4 text-xs font-extrabold uppercase tracking-widest text-emerald-700">Application submitted</p>
            <h2 class="mt-2 text-2xl font-extrabold text-slate-900">${escapeHtml(result.store?.name || payload.name)} is in review</h2>
            <p class="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-600">${escapeHtml(result.message || "Your store profile has been received. Razorpay is checking the payout bank details. Payouts and online checkout stay disabled until bank verification completes.")}</p>
            <div class="mt-5 flex flex-wrap justify-center gap-3">
              <a class="inline-flex items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-sm font-extrabold text-white hover:bg-slate-700" href="dashboard.html?store=${encodeURIComponent(storeId)}">Open Merchant POS <span class="ml-2" aria-hidden="true">→</span></a>
              <a class="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50" href="store-dashboard.html?store=${encodeURIComponent(storeId)}">Store management</a>
            </div>
            <p class="mt-4 text-xs text-slate-500">Taking you to Merchant POS…</p>
          </section>`;
        setTimeout(() => { window.location.href = `dashboard.html?store=${encodeURIComponent(storeId)}`; }, 1600);
      } catch (error) {
        if (!/incorrect security code/i.test(error.message || "")) bankOtpChallenge = null;
        toast?.(error.message || String(error), { type: "bad", title: "Registration" });
        if (submit) { submit.disabled = false; submit.textContent = "Submit for verification"; }
      }
    });
  }

  window.MM_Marketplace = {
    mountSmartPicks,
    renderReservationsPage,
    reserveProduct,
    renderRegisterStorePage
  };
})();
