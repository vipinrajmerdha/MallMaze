(function () {
  "use strict";

  const API = window.MM_API;
  const selectedStoreKey = "mm_merchant_selected_store";
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  const state = { stores: [], store: null, analytics: null, saleBusy: false, toastTimer: 0 };
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function showToast(message) {
    const toast = $("#workspaceToast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("is-visible");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2600);
  }

  function setText(selector, value) {
    const element = $(selector);
    if (element) element.textContent = value;
  }

  function setStoreLink(store) {
    const href = "store.html?id=" + encodeURIComponent(store.id);
    ["#heroStoreLink", "#previewStorefrontButton", "#topbarShopLink"].forEach((selector) => {
      const link = $(selector);
      if (link) link.href = href;
    });
    const code = $("#storefrontUrl");
    if (code) code.textContent = new URL(href, window.location.href).href;
  }

  function setWorkspaceLinks(store) {
    const routes = new Set([
      "dashboard.html", "pos-orders.html", "inventory.html", "customers.html", "store-dashboard.html",
      "payments.html", "statistics.html", "profit-loss.html", "reports.html", "expenses.html"
    ]);
    $$('a[href]').forEach((link) => {
      try {
        const url = new URL(link.href, window.location.href);
        const file = url.pathname.split("/").pop();
        if (url.origin !== window.location.origin || !routes.has(file)) return;
        url.searchParams.set("store", String(store.id));
        link.href = url.pathname.split("/").pop() + url.search + url.hash;
      } catch {}
    });
  }

  function statusLabel(store) {
    const status = String(store.verification_status || store.status || "pending").toLowerCase();
    if (["verified", "active", "approved"].includes(status)) return { label: "Shop live", cls: "" };
    if (["rejected", "suspended", "inactive", "blocked"].includes(status)) return { label: "Needs attention", cls: "status-inactive" };
    return { label: "Under review", cls: "status-pending" };
  }

  function renderStore(store) {
    state.store = store;
    const label = store.name || "Your store";
    const place = [store.city, store.address].filter(Boolean).join(" · ") || "Add your location so nearby shoppers can find you.";
    const status = statusLabel(store);
    setText("#welcomeStoreName", label);
    setText("#heroStoreName", label);
    setText("#heroStoreLocation", place);
    setText("#sidebarStoreName", label);
    setText("#sidebarStoreStatus", status.label);
    setText("#storeStatusText", status.label);
    const pill = $("#storeStatusPill");
    if (pill) pill.className = "store-status-pill " + status.cls;
    const dot = $("#sidebarStateDot");
    if (dot) dot.className = "state-dot" + (status.cls ? " " + status.cls : "");
    setStoreLink(store);
    setWorkspaceLinks(store);
    const payoutReady = store.payout_ready === true || (store.payout_status === "active" && store.bank_verification_status === "verified");
    const payoutStatus = payoutReady ? "Ready" : String(store.payout_status || store.bank_verification_status || "Setup needed").replaceAll("_", " ");
    setText("#metricPayoutStatus", payoutStatus);
    setText("#metricPayoutNote", "Bank verification: " + String(store.bank_verification_status || "not started").replaceAll("_", " "));

    const picker = $("#storePicker");
    if (picker) {
      picker.innerHTML = state.stores.map((item) => '<option value="' + escapeHtml(item.id) + '">' + escapeHtml(item.name || "Untitled store") + "</option>").join("");
      picker.value = String(store.id);
      picker.hidden = state.stores.length < 2;
    }

    const products = Array.isArray(store.products) ? store.products : [];
    const setup = $("#gettingStarted");
    const checklist = $("#setupChecklist");
    if (setup && checklist) {
      const steps = [
        { done: products.length > 0, text: "Add your first product", href: "inventory.html" },
        { done: Boolean(store.address || store.city), text: "Add your store location", href: "store-dashboard.html" },
        { done: ["verified", "active", "approved"].includes(String(store.verification_status || store.status || "").toLowerCase()), text: "Complete store verification", href: "store-dashboard.html" }
      ];
      const unfinished = steps.filter((step) => !step.done);
      setup.hidden = unfinished.length === 0;
      checklist.innerHTML = unfinished.map((step) => '<div class="checklist-step"><span>→</span><a href="' + step.href + '">' + escapeHtml(step.text) + "</a></div>").join("");
    }

    renderStock(products);
    renderSaleLines();
    recalculateSale();
  }

  function renderStock(products) {
    const stockList = $("#stockWatchList");
    const topList = $("#topProductsList");
    const lowStock = products.filter((product) => Number(product.stock_qty ?? product.stockCount ?? 0) <= 3)
      .sort((a, b) => Number(a.stock_qty ?? a.stockCount ?? 0) - Number(b.stock_qty ?? b.stockCount ?? 0)).slice(0, 5);
    const fallbackAlerts = products.filter((product) => Number(product.stock_qty ?? product.stockCount ?? 0) <= 3).length;
    const alerts = state.analytics?.stock_summary
      ? Number(state.analytics.stock_summary.low_stock_count || 0) + Number(state.analytics.stock_summary.out_of_stock_count || 0)
      : fallbackAlerts;
    setText("#metricStockAlerts", String(alerts));
    if (stockList) {
      stockList.innerHTML = lowStock.length ? lowStock.map((product) => {
        const qty = Math.max(0, Number(product.stock_qty ?? product.stockCount ?? 0));
        const out = qty === 0;
        return '<div class="insight-row"><span class="insight-row-icon" aria-hidden="true">' + (out ? "!" : "▦") + '</span><span class="insight-row-copy"><strong>' + escapeHtml(product.name || "Product") + '</strong><small>' + escapeHtml(product.category || "Inventory") + '</small></span><span class="insight-row-badge ' + (out ? "is-out" : "") + '">' + (out ? "Out of stock" : qty + " left") + "</span></div>";
      }).join("") : '<div class="sale-empty">Your listed products are comfortably stocked.</div>';
    }

    const popular = Array.isArray(state.analytics?.top_products) ? state.analytics.top_products : [];
    if (topList) {
      topList.innerHTML = popular.length ? popular.slice(0, 5).map((product, index) => '<div class="insight-row"><span class="insight-row-icon">' + (index + 1) + '</span><span class="insight-row-copy"><strong>' + escapeHtml(product.name || "Product") + '</strong><small>' + Number(product.qty_sold || 0) + ' sold</small></span><span class="insight-row-badge is-good">' + money.format(Number(product.price_inr || 0)) + "</span></div>").join("") : '<div class="sale-empty">Popular items will appear here after you record sales.</div>';
    }
  }

  async function loadAnalytics() {
    if (!state.store || !API?.storeAnalytics) return;
    try {
      const data = await API.storeAnalytics(state.store.id);
      state.analytics = data.analytics || data;
      setText("#metricRevenue", money.format(Number(state.analytics.revenue_inr || 0)));
      setText("#metricOrders", new Intl.NumberFormat("en-IN").format(Number(state.analytics.order_count || 0)));
      setText("#metricProducts", new Intl.NumberFormat("en-IN").format(Number(state.analytics.active_products ?? state.analytics.product_count ?? 0)));
      setText("#metricProfit", money.format(Number(state.analytics.gross_profit_inr || 0)));
      setText("#metricMargin", Number(state.analytics.profit_margin_pct || 0).toFixed(1) + "% gross margin before expenses");
      renderStock(Array.isArray(state.store.products) ? state.store.products : []);
    } catch (error) {
      setText("#metricRevenue", "—");
      setText("#metricOrders", "—");
      setText("#metricProducts", String((state.store.products || []).filter((product) => product.is_active !== false).length));
      setText("#metricProfit", "—");
      setText("#metricMargin", "Recorded sales data unavailable");
      showToast(error.message || "Store performance could not be loaded.");
    }
  }

  function emptyStoreState() {
    setText("#welcomeStoreName", "your store");
    setText("#heroStoreName", "Your MallMaze shop");
    setText("#heroStoreLocation", "Register a store to set up billing, products and your local storefront.");
    setText("#sidebarStoreName", "No store registered yet");
    setText("#sidebarStoreStatus", "Registration needed");
    setText("#metricRevenue", money.format(0));
    setText("#metricOrders", "0");
    setText("#metricProducts", "0");
    setText("#metricProfit", money.format(0));
    setText("#metricMargin", "Gross profit before expenses");
    setText("#metricPayoutStatus", "Setup needed");
    setText("#metricPayoutNote", "Add and verify a payout account");
    setText("#metricStockAlerts", "0");
    const setup = $("#gettingStarted");
    const checklist = $("#setupChecklist");
    if (setup && checklist) {
      setup.hidden = false;
      checklist.innerHTML = '<div class="checklist-step"><span>1</span><a href="register-store.html">Register your store to get started</a></div>';
    }
    ["#heroStoreLink", "#previewStorefrontButton", "#topbarShopLink"].forEach((selector) => {
      const link = $(selector);
      if (link) { link.href = "register-store.html"; link.textContent = "Register your store"; }
    });
    const code = $("#storefrontUrl");
    if (code) code.textContent = "Your shop link appears here after registration.";
    const saleButtons = $$('[data-open-sale]');
    saleButtons.forEach((button) => { button.disabled = true; button.title = "Register a store to record sales"; });
    setText("#stockWatchList", "");
    setText("#topProductsList", "");
    const picker = $("#storePicker");
    if (picker) picker.hidden = true;
  }

  function availableProducts() {
    return (state.store?.products || []).filter((product) => product.is_active !== false && Number(product.stock_qty ?? product.stockCount ?? 0) > 0);
  }

  function renderSaleLines() {
    const host = $("#saleItems");
    if (!host) return;
    const products = availableProducts();
    setText("#availableProductCount", products.length + " products in stock");
    if (!products.length) {
      host.innerHTML = '<div class="sale-empty">No products with stock are ready to sell. Add products or update stock first.</div>';
      return;
    }
    const previous = $$(".sale-line", host).map((line) => ({ product: $(".sale-product", line)?.value, qty: $(".sale-qty", line)?.value }));
    if (!previous.length) previous.push({ product: "", qty: 1 });
    host.innerHTML = previous.map((line, index) => {
      const chosen = products.find((product) => String(product.id) === String(line.product)) || null;
      const stock = chosen ? Number(chosen.stock_qty ?? chosen.stockCount ?? 0) : 0;
      const options = (chosen ? "" : '<option value="" selected disabled>Choose a product</option>') + products.map((product) => '<option value="' + escapeHtml(product.id) + '" ' + (chosen && String(product.id) === String(chosen.id) ? "selected" : "") + '>' + escapeHtml(product.name || "Product") + " · " + money.format(Number(product.price_inr ?? product.price ?? 0)) + "</option>").join("");
      const qty = chosen ? Math.max(1, Math.min(stock, Number(line.qty || 1))) : 1;
      return '<div class="sale-line" data-line="' + index + '"><label><span>PRODUCT</span><select class="sale-product" aria-label="Product">' + options + '</select></label><label><span>' + (chosen ? "QTY · " + stock + " IN STOCK" : "QUANTITY") + '</span><input class="sale-qty" type="number" min="1" ' + (chosen ? 'max="' + stock + '"' : "") + ' value="' + qty + '" inputmode="numeric" aria-label="Quantity" /></label><button class="remove-line" type="button" aria-label="Remove item" ' + (previous.length === 1 ? "disabled" : "") + '>×</button></div>';
    }).join("");
  }

  function recalculateSale() {
    const rows = $$(".sale-line", $("#saleItems"));
    const products = state.store?.products || [];
    let subtotal = 0;
    let invalidStock = false;
    rows.forEach((row) => {
      const product = products.find((item) => String(item.id) === $(".sale-product", row)?.value);
      const stock = Number(product?.stock_qty ?? product?.stockCount ?? 0);
      const input = $(".sale-qty", row);
      const qty = Math.max(1, Number(input?.value || 1));
      if (input && product) {
        input.max = String(stock);
        input.setCustomValidity(qty > stock ? "Quantity exceeds available stock." : "");
        if (qty > stock) invalidStock = true;
      } else if (input) {
        input.removeAttribute("max");
        input.setCustomValidity("");
      }
      if (product) subtotal += Number(product.price_inr ?? product.price ?? 0) * qty;
    });
    const tax = Math.round(subtotal * 0.18);
    const discountInput = $("#saleDiscount");
    const discount = Math.max(0, Number(discountInput?.value || 0));
    if (discountInput) discountInput.max = String(subtotal + tax);
    setText("#saleSubtotal", money.format(subtotal));
    setText("#saleTax", money.format(tax));
    setText("#saleDiscountSummary", "− " + money.format(discount));
    setText("#saleGrandTotal", money.format(Math.max(0, subtotal + tax - discount)));
    const submit = $("#submitSaleButton");
    const missingProduct = rows.some((row) => !$(".sale-product", row)?.value);
    if (submit) submit.disabled = state.saleBusy || !rows.length || missingProduct || invalidStock || discount > subtotal + tax;
  }

  function openSale() {
    if (!state.store) return showToast("Register a store before recording a sale.");
    const overlay = $("#saleOverlay");
    if (!overlay) return;
    const form = $("#saleForm");
    if (form) form.reset();
    if ($("#saleItems")) $("#saleItems").innerHTML = "";
    const error = $("#saleError");
    if (error) error.hidden = true;
    renderSaleLines();
    recalculateSale();
    overlay.hidden = false;
    document.body.classList.add("modal-open");
    $(".sale-product", overlay)?.focus();
  }

  function closeSale() {
    const overlay = $("#saleOverlay");
    if (overlay) overlay.hidden = true;
    if ($("#receiptOverlay")?.hidden !== false) document.body.classList.remove("modal-open");
  }

  function showReceipt(order) {
    if (!order) return;
    setText("#receiptStoreName", state.store?.name || order.store_name || "MallMaze store");
    const stamp = order.created_at ? new Date(order.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : new Date().toLocaleString("en-IN");
    setText("#receiptMeta", (order.invoice_no || "Sale") + " · " + stamp + " · " + (order.payment_mode || "Cash"));
    const rows = (order.items || []).map((item) => '<div class="receipt-item-row"><span>' + escapeHtml(item.name || "Item") + " × " + Number(item.qty || 1) + '</span><strong>' + money.format(Number(item.line_total_inr ?? (Number(item.unit_price_inr || 0) * Number(item.qty || 1)))) + "</strong></div>").join("");
    $("#receiptItems").innerHTML = rows || '<div class="receipt-item-row"><span>Sale recorded</span></div>';
    setText("#receiptSubtotal", money.format(Math.round(Number(order.subtotal_paise || 0) / 100)));
    setText("#receiptTax", money.format(Math.round(Number(order.tax_paise || 0) / 100)));
    const discount = Number(order.discount_inr || 0);
    setText("#receiptDiscount", "− " + money.format(discount));
    const discountRow = $("#receiptDiscountRow");
    if (discountRow) discountRow.hidden = discount <= 0;
    setText("#receiptTotal", money.format(Number(order.total_inr ?? Math.round(Number(order.total_paise || 0) / 100))));
    $("#receiptOverlay").hidden = false;
    document.body.classList.add("modal-open");
  }

  async function submitSale(event) {
    event.preventDefault();
    if (!state.store || state.saleBusy) return;
    const error = $("#saleError");
    const rows = $$(".sale-line", $("#saleItems"));
    const items = rows.map((row) => ({ product_id: $(".sale-product", row).value, qty: Number($(".sale-qty", row).value) }));
    if (!items.length || items.some((item) => !item.product_id || item.qty < 1)) {
      if (error) { error.textContent = "Add at least one valid product to the bill."; error.hidden = false; }
      return;
    }
    recalculateSale();
    const invalid = rows.some((row) => !row.querySelector(".sale-qty").reportValidity());
    if (invalid || $("#saleForm")?.reportValidity() === false) return;
    state.saleBusy = true;
    const submit = $("#submitSaleButton");
    if (submit) { submit.disabled = true; submit.textContent = "Saving sale…"; }
    if (error) error.hidden = true;
    try {
      const payload = {
        store_id: state.store.id,
        items,
        customer_name: $("#saleCustomerName")?.value.trim() || "Walk-in Customer",
        customer_phone: $("#saleCustomerPhone")?.value.trim() || "",
        payment_mode: $("#salePaymentMode")?.value || "Cash",
        discount_inr: Math.max(0, Number($("#saleDiscount")?.value || 0))
      };
      const result = await API.createPosSale(payload);
      closeSale();
      showReceipt(result.order || result.receipt);
      showToast("Sale saved and stock updated.");
      await reloadSelectedStore();
    } catch (requestError) {
      if (error) { error.textContent = requestError.message || "The sale could not be saved. Please try again."; error.hidden = false; }
    } finally {
      state.saleBusy = false;
      if (submit) { submit.textContent = "Save sale & update stock"; recalculateSale(); }
    }
  }

  async function reloadSelectedStore() {
    if (!API?.myStores) throw new Error("Store service is not available.");
    const result = await API.myStores();
    state.stores = Array.isArray(result.stores) ? result.stores : [];
    if (!state.stores.length) {
      state.store = null;
      emptyStoreState();
      return;
    }
    const storedId = (() => { try { return localStorage.getItem(selectedStoreKey); } catch { return ""; } })();
    const requestedId = new URLSearchParams(window.location.search).get("store");
    const chosen = state.stores.find((store) => String(store.id) === String(requestedId || storedId)) || state.stores[0];
    try { localStorage.setItem(selectedStoreKey, String(chosen.id)); } catch {}
    renderStore(chosen);
    await loadAnalytics();
  }

  function setMobileNav(open) {
    const sidebar = $("#merchantSidebar");
    const scrim = $("#mobileScrim");
    const button = $("#mobileMenuButton");
    sidebar?.classList.toggle("is-open", open);
    if (scrim) scrim.hidden = !open;
    if (button) button.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("nav-open", open);
  }

  function bindEvents() {
    $$('[data-open-sale]').forEach((button) => button.addEventListener("click", openSale));
    $$('[data-close-sale]').forEach((button) => button.addEventListener("click", closeSale));
    $("#saleOverlay")?.addEventListener("click", (event) => { if (event.target === event.currentTarget) closeSale(); });
    $("#saleForm")?.addEventListener("submit", submitSale);
    $("#saleItems")?.addEventListener("input", recalculateSale);
    $("#saleItems")?.addEventListener("change", (event) => {
      if (event.target.matches(".sale-product")) renderSaleLines();
      recalculateSale();
    });
    $("#saleItems")?.addEventListener("click", (event) => {
      const remove = event.target.closest(".remove-line");
      if (!remove) return;
      remove.closest(".sale-line")?.remove();
      renderSaleLines();
      recalculateSale();
    });
    $("#saleDiscount")?.addEventListener("input", recalculateSale);
    $("#addSaleItem")?.addEventListener("click", () => {
      const host = $("#saleItems");
      if (!availableProducts().length) return showToast("Add products with stock before billing.");
      if (host?.querySelector(".sale-empty")) host.innerHTML = "";
      const row = document.createElement("div");
      row.innerHTML = '<div class="sale-line"><label><span>PRODUCT</span><select class="sale-product" aria-label="Product"></select></label><label><span>QUANTITY</span><input class="sale-qty" type="number" min="1" value="1" inputmode="numeric" aria-label="Quantity" /></label><button class="remove-line" type="button" aria-label="Remove item">×</button></div>';
      host?.appendChild(row.firstElementChild);
      renderSaleLines();
      recalculateSale();
    });
    $("#saleDiscount")?.addEventListener("input", recalculateSale);
    $("#receiptOverlay")?.addEventListener("click", (event) => { if (event.target === event.currentTarget) closeReceipt(); });
    $$('[data-close-receipt]').forEach((button) => button.addEventListener("click", closeReceipt));
    $("#printReceiptButton")?.addEventListener("click", () => window.print());
    $("#copyStorefrontButton")?.addEventListener("click", async () => {
      const link = $("#storefrontUrl")?.textContent || "";
      if (!state.store || !link.startsWith("http")) return showToast("Your shop link will be ready after registration.");
      try { await navigator.clipboard.writeText(link); showToast("Shop link copied."); }
      catch { showToast("Copy is not available in this browser."); }
    });
    $("#storePicker")?.addEventListener("change", async (event) => {
      const store = state.stores.find((item) => String(item.id) === String(event.target.value));
      if (!store) return;
      try { localStorage.setItem(selectedStoreKey, String(store.id)); } catch {}
      state.analytics = null;
      renderStore(store);
      setText("#metricRevenue", "—");
      setText("#metricOrders", "—");
      await loadAnalytics();
    });
    $("#mobileMenuButton")?.addEventListener("click", () => setMobileNav(!$("#merchantSidebar")?.classList.contains("is-open")));
    $("#mobileScrim")?.addEventListener("click", () => setMobileNav(false));
    $$("#merchantSidebar a").forEach((link) => link.addEventListener("click", () => setMobileNav(false)));
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { closeSale(); closeReceipt(); setMobileNav(false); }
    });
  }

  function closeReceipt() {
    const overlay = $("#receiptOverlay");
    if (overlay) overlay.hidden = true;
    if ($("#saleOverlay")?.hidden !== false) document.body.classList.remove("modal-open");
  }

  async function start() {
    bindEvents();
    if (!API?.hasApi?.()) {
      emptyStoreState();
      showToast("The store service is not configured on this site.");
      return;
    }
    try { await reloadSelectedStore(); }
    catch (error) {
      emptyStoreState();
      showToast(error.message || "Could not load your store. Refresh to try again.");
    }
    if (new URLSearchParams(window.location.search).get("action") === "sale" && state.store) openSale();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
