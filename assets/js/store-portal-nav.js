(function () {
  "use strict";

  const navigation = [
    {
      title: "Store operations",
      links: [
        ["dashboard.html", "Overview", "<rect x=\"3\" y=\"3\" width=\"7\" height=\"7\"></rect><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\"></rect><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\"></rect><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\"></rect>"],
        ["pos-orders.html", "Orders & counter sales", "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"></path><polyline points=\"14 2 14 8 20 8\"></polyline><line x1=\"16\" y1=\"13\" x2=\"8\" y2=\"13\"></line><line x1=\"16\" y1=\"17\" x2=\"8\" y2=\"17\"></line>"],
        ["inventory.html", "Products & stock", "<path d=\"m21 16-9 5-9-5V8l9-5 9 5z\"></path><path d=\"m3.3 7.5 8.7 5 8.7-5M12 22V12.5\"></path>"],
        ["customers.html", "Customer book", "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"></path><circle cx=\"9\" cy=\"7\" r=\"4\"></circle><path d=\"M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75\"></path>"],
        ["store-dashboard.html", "Storefront & QR", "<path d=\"M3 10h18l-1.4-6H4.4L3 10z\"></path><path d=\"M5 10v10h14V10M9 20v-6h6v6\"></path>"]
      ]
    },
    {
      title: "Money & reports",
      links: [
        ["payments.html", "Payments & settlements", "<rect x=\"2\" y=\"5\" width=\"20\" height=\"14\" rx=\"2\"></rect><line x1=\"2\" y1=\"10\" x2=\"22\" y2=\"10\"></line>"],
        ["statistics.html", "Sales overview", "<path d=\"M3 3v18h18\"></path><path d=\"M18 17V9M13 17V5M8 17v-3\"></path>"],
        ["profit-loss.html", "Profit & loss", "<path d=\"M12 2v20\"></path><path d=\"M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6\"></path>"],
        ["reports.html", "Business reports", "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"></path><polyline points=\"14 2 14 8 20 8\"></polyline><line x1=\"16\" y1=\"13\" x2=\"8\" y2=\"13\"></line><line x1=\"16\" y1=\"17\" x2=\"8\" y2=\"17\"></line>"],
        ["expenses.html", "Expenses & khata", "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"></rect><path d=\"M3 10h18M7 15h3\"></path>"]
      ]
    }
  ];

  const iconClasses = ["nav-icon-indigo", "nav-icon-orange", "nav-icon-blue", "nav-icon-teal", "nav-icon-pink", "nav-icon-green", "nav-icon-violet", "nav-icon-amber", "nav-icon-indigo", "nav-icon-orange"];

  function currentFile() {
    return location.pathname.split("/").pop() || "dashboard.html";
  }

  function selectedStoreId() {
    const fromUrl = new URLSearchParams(location.search).get("store");
    if (fromUrl) return fromUrl;
    try { return localStorage.getItem("mm_merchant_selected_store") || ""; } catch { return ""; }
  }

  function hrefFor(file) {
    const url = new URL(file, location.href);
    const storeId = selectedStoreId();
    if (storeId) url.searchParams.set("store", storeId);
    return url.pathname.split("/").pop() + url.search;
  }

  function makeLink(file, label, svg, index, workspace) {
    const path = currentFile();
    const active = file === "pos-orders.html" ? ["pos-orders.html", "orders.html"].includes(path) : file === path;
    const link = document.createElement("a");
    link.href = hrefFor(file);
    link.dataset.storePortalTarget = file;
    link.className = workspace ? "side-link" : "nav-item";
    if (active) {
      link.classList.add(workspace ? "is-active" : "active");
      link.setAttribute("aria-current", "page");
    }

    const icon = document.createElement("span");
    icon.className = workspace ? `nav-icon ${iconClasses[index]}` : "store-nav-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`;
    const text = document.createElement("span");
    text.textContent = label;
    link.append(icon, text);

    if (workspace) {
      link.addEventListener("click", () => {
        document.getElementById("merchantSidebar")?.classList.remove("is-open");
        document.body.classList.remove("nav-open");
        const scrim = document.getElementById("mobileScrim");
        if (scrim) scrim.hidden = true;
        document.getElementById("mobileMenuButton")?.setAttribute("aria-expanded", "false");
      });
    }
    return link;
  }

  function renderWorkspaceNavigation(sidebar) {
    const nav = sidebar.querySelector(".side-navigation");
    if (!nav) return false;
    nav.replaceChildren();
    let iconIndex = 0;
    navigation.forEach((group, groupIndex) => {
      const caption = document.createElement("span");
      caption.className = groupIndex ? "nav-caption nav-caption-spaced" : "nav-caption";
      caption.textContent = group.title;
      nav.appendChild(caption);
      group.links.forEach(([file, label, svg]) => nav.appendChild(makeLink(file, label, svg, iconIndex++, true)));
    });
    return true;
  }

  function renderPortalNavigation(sidebar) {
    const oldGroups = Array.from(sidebar.querySelectorAll(":scope > .nav-group"));
    if (!oldGroups.length) return false;
    const oldLabels = Array.from(sidebar.querySelectorAll(":scope > .nav-label"));
    const oldDividers = Array.from(sidebar.querySelectorAll(":scope > .nav-divider"));
    const anchor = oldGroups[0];
    const insertBefore = sidebar.querySelector(":scope > .nav-spacer")
      || sidebar.querySelector(":scope > .sidebar-footer")
      || anchor;
    oldGroups.forEach((node) => node.remove());
    oldLabels.forEach((node) => node.remove());
    oldDividers.forEach((node) => node.remove());

    const fragment = document.createDocumentFragment();
    let iconIndex = 0;
    navigation.forEach((group, groupIndex) => {
      const label = document.createElement("div");
      label.className = "nav-label";
      label.textContent = group.title;
      fragment.appendChild(label);
      const links = document.createElement("div");
      links.className = "nav-group";
      group.links.forEach(([file, text, svg]) => links.appendChild(makeLink(file, text, svg, iconIndex++, false)));
      fragment.appendChild(links);
      if (groupIndex < navigation.length - 1) {
        const divider = document.createElement("div");
        divider.className = "nav-divider";
        fragment.appendChild(divider);
      }
    });
    sidebar.insertBefore(fragment, insertBefore.isConnected ? insertBefore : null);
    return true;
  }

  function start() {
    const sidebar = document.querySelector(".sidebar");
    if (!sidebar || sidebar.dataset.storePortalNav === "ready") return;
    const rendered = renderWorkspaceNavigation(sidebar) || renderPortalNavigation(sidebar);
    if (rendered) {
      sidebar.dataset.storePortalNav = "ready";
      document.getElementById("storePicker")?.addEventListener("change", () => {
        sidebar.querySelectorAll("[data-store-portal-target]").forEach((link) => {
          link.href = hrefFor(link.dataset.storePortalTarget);
        });
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
