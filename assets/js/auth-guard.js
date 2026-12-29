(function () {
  const scriptEl = document.currentScript;
  const requiredRole = String(scriptEl?.getAttribute("data-require-role") || "auth").toLowerCase();
  const pageFile = location.pathname.split("/").pop() || "index.html";
  const nextUrl = `${pageFile}${location.search || ""}`;
  const portalParam = requiredRole === "admin" ? "admin" : requiredRole === "shop" ? "shop" : "customer";
  const loginUrl = `signin.html?role=${encodeURIComponent(portalParam)}&next=${encodeURIComponent(nextUrl)}`;

  function isAuthorized(user) {
    const role = String(user?.role || "").toLowerCase();
    if (requiredRole === "admin") return role === "admin";
    if (requiredRole === "shop") return role === "admin" || role === "shop" || role === "shop_owner" || role === "merchant";
    return Boolean(user && user.id);
  }

  function showGateOverlay({ title, message, showSwitchAccount }) {
    const existing = document.getElementById("mm-auth-gate-overlay");
    if (existing) existing.remove();
    if (requiredRole === "shop" || requiredRole === "admin") {
      const clearProtectedView = () => document.querySelectorAll(".app-container").forEach((root) => {
        root.replaceChildren();
        root.setAttribute("aria-hidden", "true");
      });
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", clearProtectedView, { once: true });
      else window.setTimeout(clearProtectedView, 0);
    }
    const overlay = document.createElement("div");
    overlay.id = "mm-auth-gate-overlay";
    overlay.style.cssText = [
      "position:fixed", "inset:0", "z-index:999999", "background:rgba(9,13,22,0.94)",
      "backdrop-filter:blur(8px)", "display:flex", "align-items:center", "justify-content:center",
      "padding:20px", "font-family:Inter,system-ui,-apple-system,sans-serif"
    ].join(";");
    overlay.innerHTML = `
      <div style="max-width:440px;width:100%;background:#ffffff;color:#0f172a;border-radius:18px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.45);text-align:center;">
        <div style="width:52px;height:52px;margin:0 auto 14px;border-radius:14px;background:#fef3c7;color:#b45309;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:22px;">!</div>
        <h2 style="margin:0 0 8px;font-size:20px;font-weight:800;">${title}</h2>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#475569;">${message}</p>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${showSwitchAccount
            ? '<button type="button" id="mm-auth-switch-account" style="display:inline-flex;align-items:center;justify-content:center;min-height:44px;border:0;border-radius:10px;background:#f5a900;color:#0f172a;font-weight:800;font-size:14px;padding:0 16px;cursor:pointer;">Sign out and choose another account</button>'
            : `<a href="${loginUrl}" style="display:inline-flex;align-items:center;justify-content:center;min-height:44px;border-radius:10px;background:#f5a900;color:#0f172a;font-weight:800;font-size:14px;text-decoration:none;padding:0 16px;">${requiredRole === "shop" ? "Sign in to POS Portal" : "Sign in to continue"}</a>`}
          <a href="index.html" style="display:inline-flex;align-items:center;justify-content:center;min-height:38px;color:#475569;font-weight:600;font-size:13px;text-decoration:underline;">Back to MallMaze Home</a>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector("#mm-auth-switch-account")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "Signing out...";
      try { await window.MM_API?.logout?.(); } catch { /* Clear this browser session even if the server is unavailable. */ }
      window.MM_API?.setToken?.("", false);
      try { sessionStorage.removeItem("mm_session_only"); } catch { }
      window.location.replace(loginUrl);
    });
  }

  async function verifyAccess() {
    const cookieSession = Boolean(window.MM_API?.usesHttpOnlyCookie?.());
    if (!window.MM_API?.token?.() && !cookieSession) {
      showGateOverlay({
        title: requiredRole === "shop" ? "POS Portal sign-in required" : "Sign-in required",
        message: `Sign in to access ${requiredRole === "admin" ? "the Admin Console" : requiredRole === "shop" ? "the POS Portal" : "your MallMaze account"}.`,
        showSwitchAccount: false
      });
      return;
    }
    try {
      const res = await (window.MM_API.session ? window.MM_API.session() : window.MM_API.me());
      const user = res?.user || null;
      if (!user) {
        window.MM_API?.setToken?.("");
        showGateOverlay({
          title: requiredRole === "shop" ? "POS Portal sign-in required" : "Sign-in required",
          message: `Sign in to access ${requiredRole === "admin" ? "the Admin Console" : requiredRole === "shop" ? "the POS Portal" : "your MallMaze account"}.`,
          showSwitchAccount: false
        });
        return;
      }
      const selectedStoreWorkspace = ["dashboard.html", "store-dashboard.html"].includes(pageFile)
        && Boolean(new URLSearchParams(location.search).get("store"));
      if (user.role === "admin" && requiredRole === "shop" && ["dashboard.html", "store-dashboard.html"].includes(pageFile) && !selectedStoreWorkspace) {
        window.location.replace(`admin-stores.html${location.search || ""}`);
        return;
      }
      if (!isAuthorized(user)) {
        showGateOverlay({
          title: requiredRole === "shop" ? "POS Portal access needed" : "Admin Console access needed",
          message: requiredRole === "admin"
            ? `Your account (${user.email || user.phone || user.name}) has role "${user.role}". Administrator privileges are required.`
            : `This browser is signed in as ${String(user.role || "user").toLowerCase() === "user" ? "Shopper" : user.role} (${user.email || user.phone || user.name}). Store access is linked to the verified owner email or mobile on the store account. Sign out and use that account; if this is a new store, choose Store Partner and complete store registration.`,
          showSwitchAccount: true
        });
        return;
      }
      document.body.classList.add("mm-access-verified");
    } catch {
      window.MM_API?.setToken?.("");
      showGateOverlay({
        title: "Session Expired",
        message: "Your sign-in session is no longer valid. Please sign in again.",
        showSwitchAccount: false
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", verifyAccess);
  } else {
    verifyAccess();
  }
})();
