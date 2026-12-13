(function () {
  "use strict";

  const api = window.MM_API;
  const storeKey = "mm_merchant_selected_store";
  const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  function withStore(url, id) {
    const next = new URL(url, location.href);
    if (id) next.searchParams.set("store", id);
    return next.pathname.split("/").pop() + next.search + next.hash;
  }

  function setMetric(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  }

  function setOrdersNotice(message) {
    let notice = document.getElementById("merchantOrderDataNote");
    if (!message) {
      notice?.remove();
      return;
    }
    if (!notice) {
      notice = document.createElement("p");
      notice.id = "merchantOrderDataNote";
      notice.className = "merchant-data-note";
      notice.setAttribute("role", "status");
      const anchor = document.querySelector(".merchant-commandbar") || document.querySelector(".top-header");
      anchor?.insertAdjacentElement("afterend", notice);
    }
    notice.textContent = message;
  }

  function pageLabel() {
    const path = location.pathname.split("/").pop();
    return ({
      "pos-orders.html": "Orders & counter sales",
      "inventory.html": "Products & stock",
      "customers.html": "Customer book",
      "payments.html": "Payments & settlements",
      "statistics.html": "Sales overview",
      "profit-loss.html": "Profit & loss",
      "reports.html": "Business reports",
      "expenses.html": "Expenses & khata",
      "store-dashboard.html": "Storefront & QR"
    })[path] || "Store workspace";
  }

  function installStoreBar(stores, current) {
    const root = document.querySelector(".app-container");
    const anchor = root?.querySelector(".top-header");
    if (!root || !anchor || document.querySelector(".merchant-commandbar")) return;
    root.classList.add("merchant-portal-app");

    const selected = current || null;
    const status = String(selected?.verification_status || selected?.status || "pending").replaceAll("_", " ");
    const picker = stores.length > 1
      ? '<label class="sr-only" for="merchantStorePicker">Choose store</label><select id="merchantStorePicker" class="merchant-store-select" aria-label="Choose store">' + stores.map((store) => '<option value="' + esc(store.id) + '" ' + (String(store.id) === String(selected?.id) ? "selected" : "") + '>' + esc(store.name || "Store") + "</option>").join("") + "</select>"
      : "";
    const storeId = selected?.id ? String(selected.id) : "";
    const bar = document.createElement("section");
    bar.className = "merchant-commandbar";
    bar.setAttribute("aria-label", "Store workspace controls");
    if (!selected) {
      bar.classList.add("merchant-commandbar-empty");
      bar.innerHTML = '<span class="merchant-commandbar-mark" aria-hidden="true">MM</span><div class="merchant-commandbar-copy"><small>STORE PARTNER CENTER</small><strong>Your shop workspace is ready to set up</strong><span>Register a store to begin managing orders, stock, customers and payments.</span></div><div class="merchant-commandbar-actions"><a class="primary" href="register-store.html">Register a store <span aria-hidden="true">→</span></a></div>';
      anchor.insertAdjacentElement("afterend", bar);
      return;
    }

    bar.innerHTML = '<span class="merchant-commandbar-mark" aria-hidden="true">MM</span><div class="merchant-commandbar-copy"><small>' + esc(pageLabel()).toUpperCase() + ' · STORE WORKSPACE</small><strong>' + esc(selected.name || "Your store") + '</strong><span>' + esc([selected.city, status].filter(Boolean).join(" · ")) + '</span></div>' + picker + '<div class="merchant-commandbar-actions"><a href="' + esc(withStore("dashboard.html", storeId)) + '">Workspace</a><a href="' + esc(withStore("pos-orders.html", storeId)) + '">Orders</a><a class="primary" href="' + esc(withStore("dashboard.html?action=sale", storeId)) + '">New sale <span aria-hidden="true">＋</span></a></div>';
    anchor.insertAdjacentElement("afterend", bar);

    root.querySelectorAll('a[href="orders.html"], .mobile-bottom-nav a[href="orders.html"]').forEach((link) => { link.href = withStore("pos-orders.html", storeId); });
    root.querySelectorAll(".sidebar .nav-item[href], .mobile-bottom-nav a[href]").forEach((link) => {
      const href = link.getAttribute("href") || "";
      if (/^(dashboard|pos-orders|inventory|customers|payments|statistics|profit-loss|reports|expenses|store-dashboard)\.html/.test(href)) {
        link.href = withStore(href, storeId);
      }
    });
    const pickerEl = document.getElementById("merchantStorePicker");
    pickerEl?.addEventListener("change", () => {
      try { localStorage.setItem(storeKey, pickerEl.value); } catch {}
      location.assign(withStore(location.pathname.split("/").pop() + location.search, pickerEl.value));
    });

    window.MM_MERCHANT_STORE = selected;
    window.MM_MERCHANT_STORE_ID = storeId;
  }

  function updateAnalytics(analytics, store) {
    if (!analytics) return;
    const revenue = Number(analytics.revenue_inr || 0);
    const products = Array.isArray(store?.products) ? store.products : [];
    const low = Number(analytics.stock_summary?.low_stock_count || 0) + Number(analytics.stock_summary?.out_of_stock_count || 0);
    const profit = Number(analytics.gross_profit_inr || 0);
    let expenses = [];
    try {
      const stored = JSON.parse(localStorage.getItem("mm_store_expenses_v1:" + String(store?.id || "")) || "[]");
      if (Array.isArray(stored)) expenses = stored;
    } catch {}
    const expenseTotal = expenses.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    const netAfterExpenses = profit - expenseTotal;

    setMetric("dispGross", money.format(revenue));
    setMetric("dispCogs", money.format(Number(analytics.cogs_inr || 0)));
    setMetric("dispExp", "- " + money.format(expenseTotal));
    setMetric("dispNet", money.format(netAfterExpenses));
    const grossLabel = document.querySelector("#dispGross")?.closest(".kpi-card")?.querySelector(".kpi-label");
    if (grossLabel) grossLabel.textContent = "Recorded sales";
    const expLabel = document.querySelector("#dispExp")?.closest(".kpi-card")?.querySelector(".kpi-label");
    if (expLabel) expLabel.textContent = "Expenses";
    const expNote = document.querySelector("#dispExp")?.closest(".kpi-card")?.querySelector(".kpi-sub");
    if (expNote) expNote.textContent = "Saved in this browser for this store";
    const netLabel = document.querySelector("#dispNet")?.closest(".kpi-card")?.querySelector(".kpi-label");
    if (netLabel) netLabel.textContent = "Net after recorded expenses";
    const netNote = document.querySelector("#dispNet")?.closest(".kpi-card")?.querySelector(".kpi-sub");
    if (netNote) netNote.textContent = (revenue ? (netAfterExpenses / revenue * 100).toFixed(1) : "0.0") + "% after recorded expenses";
    if (location.pathname.endsWith("profit-loss.html") && typeof window.MM_SET_PNL_DATA === "function") {
      window.MM_SET_PNL_DATA(analytics, expenses);
    }

    setMetric("dispTotalCount", products.length.toLocaleString("en-IN") + " Products");
    setMetric("dispStockVal", money.format(Number(analytics.inventory_valuation?.total_cost_value_inr || 0)));
    setMetric("dispLowStock", low.toLocaleString("en-IN") + " items to check");

    const kpiValues = Array.from(document.querySelectorAll(".stats-kpi-grid .kpi-value"));
    if (location.pathname.endsWith("statistics.html") && kpiValues.length) {
      if (kpiValues[0]) kpiValues[0].textContent = money.format(revenue);
      if (kpiValues[1]) kpiValues[1].textContent = Number(analytics.order_count || 0).toLocaleString("en-IN") + " orders";
      if (kpiValues[2]) kpiValues[2].textContent = money.format(analytics.order_count ? Math.round(revenue / analytics.order_count) : 0);
      const labels = document.querySelectorAll(".stats-kpi-grid .kpi-title");
      if (labels[0]) labels[0].textContent = "Recorded sales · all time";
      if (labels[1]) labels[1].textContent = "Orders · all time";
      if (labels[2]) labels[2].textContent = "Average recorded order";
      const chart = document.querySelector(".bar-chart");
      if (chart) {
        const top = Array.isArray(analytics.top_products) ? analytics.top_products.slice(0, 6) : [];
        chart.innerHTML = top.length ? top.map((item) => {
          const max = Math.max(1, ...top.map((row) => Number(row.qty_sold || 0)));
          const qty = Number(item.qty_sold || 0);
          return '<div class="bar-col" title="' + esc(item.name) + '"><span class="bar-val">' + qty.toLocaleString("en-IN") + '</span><div class="bar-pillar" style="height:' + Math.max(10, Math.round(qty / max * 88)) + '%"></div><span class="bar-label">' + esc(String(item.name || "Product").slice(0, 10)) + "</span></div>";
        }).join("") : '<div class="merchant-no-data">Product sales will appear after recorded orders.</div>';
        const chartTitle = document.querySelector(".chart-title");
        if (chartTitle) chartTitle.textContent = "Best-selling products · all recorded sales";
        const chartPeriod = document.querySelector(".chart-header span");
        if (chartPeriod) chartPeriod.textContent = "Live store data";
      }
    }
  }

  function normalizeAdminOrder(order) {
    const created = order.created_at ? new Date(order.created_at) : new Date();
    const amount = Number(order.total_inr ?? (Number(order.total_paise ?? order.totals?.totalPaise ?? 0) / 100));
    const paymentStatus = String(order.payment_status || "").toLowerCase();
    const deliveryStatus = String(order.delivery?.status || order.fulfillment_status || order.status || paymentStatus || "pending").toLowerCase();
    const statusMap = {
      paid: ["Paid", "paid"], captured: ["Paid", "paid"], delivered: ["Delivered", "delivered"], completed: ["Completed", "completed"],
      cancelled: ["Cancelled", "cancelled"], failed: ["Payment failed", "cancelled"], processing: ["Processing", "processing"],
      ready: ["Ready for pickup", "processing"], pending: ["Awaiting payment", "pending"], created: ["Awaiting payment", "pending"]
    };
    const [status, statusType] = statusMap[deliveryStatus] || statusMap[paymentStatus] || ["In progress", "processing"];
    const lines = Array.isArray(order.items) ? order.items : [];
    return {
      id: String(order.id || "Order").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80),
      store_id: String(order.store_id || order.storeId || ""),
      customer: {
        name: esc(order.customer_name || order.customer?.name || order.customer_email || "MallMaze shopper"),
        avatar: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='32' fill='%23fff2c4'/%3E%3Ccircle cx='32' cy='24' r='11' fill='%23b28a20'/%3E%3Cpath d='M12 60c1-14 8-21 20-21s19 7 20 21' fill='%23315b72'/%3E%3C/svg%3E"
      },
      status,
      statusType,
      total: money.format(amount),
      numericTotal: amount,
      date: Number.isNaN(created.getTime()) ? "—" : created.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      timestamp: Number.isNaN(created.getTime()) ? "Date unavailable" : created.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }),
      checked: false,
      items: lines.map((line) => {
        const quantity = Math.max(1, Number(line.qty || line.quantity || 1));
        const unitPrice = Number(line.unit_price_inr ?? line.price_inr ?? line.unit_price
          ?? (line.unit_amount_paise != null ? Number(line.unit_amount_paise) / 100 : null)
          ?? (line.line_total_inr != null ? Number(line.line_total_inr) / quantity : null)
          ?? (line.line_total_paise != null ? Number(line.line_total_paise) / 100 / quantity : 0));
        return { name: esc(line.name || line.product_name || "Product"), price: money.format(unitPrice * quantity), icon: "drill" };
      })
    };
  }

  async function loadAdminStoreOrders(storeId) {
    if (!location.pathname.endsWith("pos-orders.html") || !api?.adminOrders || typeof window.MM_SET_POS_ORDERS !== "function") return;
    try {
      const result = await api.adminOrders();
      const orders = (Array.isArray(result.orders) ? result.orders : [])
        .map((order) => {
          const orderStoreId = String(order.store_id || order.storeId || "");
          const matchedItems = (Array.isArray(order.items) ? order.items : []).filter((item) =>
            String(item.store_id || item.storeId || orderStoreId) === String(storeId)
          );
          if (orderStoreId !== String(storeId) && matchedItems.length === 0) return null;
          const storeItems = matchedItems.length ? matchedItems : (orderStoreId === String(storeId) ? (order.items || []) : []);
          const itemValue = storeItems.reduce((sum, item) => {
            const qty = Math.max(1, Number(item.qty || item.quantity || 1));
            const lineValue = item.line_total_inr != null
              ? Number(item.line_total_inr)
              : item.line_total_paise != null
                ? Number(item.line_total_paise) / 100
                : Number(item.unit_price_inr ?? item.price_inr ?? item.unit_price ?? 0) * qty;
            return sum + lineValue;
          }, 0);
          return normalizeAdminOrder({
            ...order,
            store_id: String(storeId),
            items: storeItems,
            total_inr: orderStoreId === String(storeId) && order.total_inr != null ? order.total_inr : itemValue
          });
        })
        .filter(Boolean);
      window.MM_SET_POS_ORDERS(orders);
      setOrdersNotice("");
    } catch (error) {
      window.MM_SET_POS_ORDERS([]);
      setOrdersNotice("Order records could not be refreshed. Try again after the store connection is restored.");
      console.warn("Store orders unavailable:", error.message || error);
    }
  }

  async function start() {
    if (location.pathname.endsWith("pos-orders.html") && typeof window.MM_SET_POS_ORDERS === "function") {
      window.MM_SET_POS_ORDERS([]);
    }
    if (!document.querySelector(".app-container") || !api?.hasApi?.()) return;
    if (location.pathname.endsWith("profit-loss.html") && typeof window.MM_SET_PNL_DATA === "function") {
      window.MM_SET_PNL_DATA({ revenue_inr: 0, cogs_inr: 0, order_count: 0, top_products: [] }, []);
    }
    try {
      const [profile, result] = await Promise.all([api.me().catch(() => ({})), api.myStores()]);
      const stores = Array.isArray(result.stores) ? result.stores : [];
      const queryId = new URLSearchParams(location.search).get("store");
      let savedId = "";
      try { savedId = localStorage.getItem(storeKey) || ""; } catch {}
      const selected = stores.find((store) => String(store.id) === String(queryId || savedId)) || stores[0] || null;
      if (selected) {
        try { localStorage.setItem(storeKey, String(selected.id)); } catch {}
      }
      installStoreBar(stores, selected);
      if (location.pathname.endsWith("pos-orders.html") && !selected) {
        setOrdersNotice("Register or select a store to view its orders. Live store order totals appear on the business overview.");
      }
      if (location.pathname.endsWith("expenses.html") && typeof window.MM_SET_EXPENSE_STORE === "function") {
        window.MM_SET_EXPENSE_STORE(selected);
      }
      if (location.pathname.endsWith("inventory.html") && typeof window.MM_SET_INVENTORY_PRODUCTS === "function") {
        window.MM_SET_INVENTORY_PRODUCTS(selected?.products || []);
      }
      if (location.pathname.endsWith("store-dashboard.html") && typeof window.MM_SET_STORE_WORKSPACE === "function") {
        window.MM_SET_STORE_WORKSPACE(selected);
      }
      const user = profile?.user;
      if (location.pathname.endsWith("pos-orders.html") && selected) {
        if (user?.role === "admin") await loadAdminStoreOrders(selected.id);
        else setOrdersNotice("Your live sales totals are on the business overview. The current store API does not provide individual order rows to partner accounts yet.");
      }
      if (user?.name || user?.email) {
        document.querySelectorAll(".user-name").forEach((node) => { node.textContent = user.name || user.email; });
        document.querySelectorAll(".user-email").forEach((node) => { node.textContent = user.email || "Store Partner"; });
        document.querySelectorAll(".user-profile img").forEach((node) => { node.alt = user.name || user.email || "Store Partner"; });
      }
      if (selected && api.storeAnalytics) {
        const analytics = await api.storeAnalytics(selected.id);
        updateAnalytics(analytics.analytics || analytics, selected);
      }
    } catch (error) {
      const header = document.querySelector(".top-header");
      if (header && !document.querySelector(".merchant-context-error")) {
        const note = document.createElement("p");
        note.className = "merchant-context-error";
        note.setAttribute("role", "status");
        note.textContent = "Store data could not be refreshed. Use Refresh to try again.";
        header.insertAdjacentElement("afterend", note);
      }
      console.warn("Store workspace context unavailable:", error.message || error);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
