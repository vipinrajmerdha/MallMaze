(function () {
  "use strict";

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const statusLabels = { pending_store: "Needs reply", needs_details: "Waiting for shopper details", confirmed: "Confirmed", not_available: "Not available", cancelled: "Cancelled" };
  let stores = [];
  let currentStoreId = "";
  let requests = [];
  let filter = "open";

  const select = document.getElementById("rv-store-select");
  const list = document.getElementById("rv-inbox-list");
  const statusEl = document.getElementById("rv-inbox-status");

  function setStatus(message, isError = false) {
    if (!statusEl) return;
    statusEl.textContent = message || "";
    statusEl.style.color = isError ? "#a84438" : "#586a73";
  }

  function readableDate(value) {
    if (!value) return "Time not specified";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  }

  function imageFor(request) {
    const value = String(request.photo_data_url || "");
    return /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : "";
  }

  function filteredRows() {
    if (filter === "open") return requests.filter((item) => ["pending_store", "needs_details"].includes(String(item.status)));
    if (filter === "confirmed") return requests.filter((item) => String(item.status) === "confirmed");
    return requests;
  }

  function render() {
    if (!list) return;
    const rows = filteredRows();
    if (!currentStoreId) {
      list.innerHTML = `<div class="rv-inbox-empty"><strong>No store selected</strong>Select one of your stores to view its private requests.</div>`;
      return;
    }
    if (!rows.length) {
      const copy = filter === "open" ? "New requests from shoppers will appear here." : "There are no requests in this filter yet.";
      list.innerHTML = `<div class="rv-inbox-empty"><strong>You’re up to date</strong>${copy}</div>`;
      return;
    }
    list.innerHTML = rows.map((request) => {
      const photo = imageFor(request);
      const response = request.store_response || {};
      const pending = ["pending_store", "needs_details"].includes(String(request.status));
      return `<article class="rv-inbox-card" data-request-card="${escapeHtml(request.id)}">
        <div class="rv-inbox-card-main">
          ${photo ? `<img class="rv-inbox-photo" src="${photo}" alt="Shopper reference photo" loading="lazy">` : ""}
          <div>
            <div class="rv-inbox-meta"><span class="readyvisit-status readyvisit-status-${escapeHtml(request.status)}">${escapeHtml(statusLabels[request.status] || "Updated")}</span><span>Received ${escapeHtml(readableDate(request.created_at))}</span></div>
            <h2>${escapeHtml(request.item_text || request.product_name || "Shopping request")}</h2>
            ${request.customer_name ? `<p class="rv-inbox-shopper">From ${escapeHtml(request.customer_name)}</p>` : ""}
            ${request.category ? `<p>Category: ${escapeHtml(request.category)}</p>` : ""}
            ${request.visit_at ? `<p><strong>Preferred visit:</strong> ${escapeHtml(readableDate(request.visit_at))}</p>` : ""}
            ${request.support_request ? `<p><strong>Requested support:</strong> ${escapeHtml(request.support_request)}</p>` : ""}
            ${request.variant ? `<p><strong>Variant:</strong> ${escapeHtml(request.variant)}</p>` : ""}
            ${pending && response.note ? `<div class="rv-inbox-reply"><strong>Your last question</strong><p>${escapeHtml(response.note)}</p></div>` : ""}
            ${request.customer_reply ? `<div class="rv-inbox-reply rv-inbox-shopper-reply"><strong>Shopper's latest reply</strong><p>${escapeHtml(request.customer_reply)}</p></div>` : ""}
            ${!pending ? `<div class="rv-inbox-reply"><strong>Your reply · ${escapeHtml(statusLabels[request.status] || request.status)}</strong>${response.item ? `<p>${escapeHtml(response.item)}${response.variant ? ` · ${escapeHtml(response.variant)}` : ""}${response.price_inr != null ? ` · ₹${Number(response.price_inr).toLocaleString("en-IN")}` : ""}</p>` : ""}${response.hold_until ? `<p>You said it will be set aside until ${escapeHtml(readableDate(response.hold_until))}. MallMaze does not lock stock.</p>` : ""}${response.support_status ? `<p>Support: ${escapeHtml(response.support_status)}</p>` : ""}${response.note ? `<p>${escapeHtml(response.note)}</p>` : ""}</div>` : ""}
          </div>
        </div>
        ${pending ? `<form class="rv-inbox-response" data-response-form="${escapeHtml(request.id)}">
          <h3>Confirm what you can provide</h3>
          <label>Item you checked<input name="confirmed_item" maxlength="160" value="${escapeHtml(request.product_name || "")}" placeholder="Item checked in store"></label>
          <div class="rv-inbox-response-grid">
            <label>Variant or model<input name="confirmed_variant" maxlength="120" value="${escapeHtml(request.variant || "")}" placeholder="Size, colour, model"></label>
            <label>Price (₹)<input name="confirmed_price" type="number" min="0" max="100000000" step="0.01" placeholder="Optional"></label>
          </div>
          <div class="rv-inbox-response-grid">
            <label>If set aside, until<input name="hold_until" type="datetime-local"><small>Only enter this after setting it aside. MallMaze does not lock stock.</small></label>
            ${request.support_request ? `<label>Support request<select name="support_status"><option value="confirmed">We can prepare it</option><option value="partial">Partly available</option><option value="unable">We cannot provide it</option></select></label>` : `<input type="hidden" name="support_status" value="not_requested">`}
          </div>
          <label>Message to shopper<textarea name="response_note" maxlength="500" placeholder="Alternative, entrance details, or anything the shopper should know"></textarea></label>
          <div class="rv-inbox-actions"><button type="button" data-response="confirmed" data-id="${escapeHtml(request.id)}">Confirm visit</button><button type="button" data-response="needs_details" data-id="${escapeHtml(request.id)}">Ask a question</button><button type="button" data-response="not_available" data-id="${escapeHtml(request.id)}">Can’t confirm</button></div>
        </form>` : ""}
      </article>`;
    }).join("");

    list.querySelectorAll("[data-response]").forEach((button) => {
      button.addEventListener("click", () => respond(button));
    });
  }

  async function loadRequests() {
    if (!currentStoreId) return;
    setStatus("Loading requests…");
    try {
      const data = await window.MM_API.visitRequests({ store_id: currentStoreId });
      requests = data.visit_requests || [];
      setStatus(`${requests.length} request${requests.length === 1 ? "" : "s"} for this store.`);
      render();
    } catch (error) {
      requests = [];
      setStatus(error.message || "Could not load store requests.", true);
      list.innerHTML = `<div class="rv-inbox-empty"><strong>Requests could not load</strong>${escapeHtml(error.message || "Check your store access and connection, then retry.")}</div>`;
    }
  }

  async function respond(button) {
    const id = String(button.dataset.id || "");
    const responseStatus = String(button.dataset.response || "");
    const form = Array.from(list.querySelectorAll("[data-response-form]")).find((candidate) => candidate.dataset.responseForm === id);
    if (!form) return;
    const values = new FormData(form);
    const item = String(values.get("confirmed_item") || "").trim();
    if (responseStatus === "confirmed" && !item) {
      setStatus("Enter the item you checked before confirming.", true);
      form.elements.confirmed_item.focus();
      return;
    }
    const responseNote = String(values.get("response_note") || "").trim();
    if (responseStatus === "needs_details" && responseNote.length < 3) {
      setStatus("Write the question or detail you need from the shopper.", true);
      form.elements.response_note.focus();
      return;
    }
    button.disabled = true;
    setStatus("Saving your reply…");
    const localHold = String(values.get("hold_until") || "");
    try {
      await window.MM_API.respondVisitRequest({
        id,
        status: responseStatus,
        confirmed_item: item,
        confirmed_variant: String(values.get("confirmed_variant") || "").trim(),
        confirmed_price: String(values.get("confirmed_price") || "").trim(),
        hold_until: localHold ? new Date(localHold).toISOString() : "",
        support_status: String(values.get("support_status") || "not_requested"),
        response_note: responseNote
      });
      setStatus("Reply sent to the shopper.");
      await loadRequests();
    } catch (error) {
      setStatus(error.message || "Could not save your reply.", true);
      button.disabled = false;
    }
  }

  async function init() {
    if (!window.MM_API) return;
    try {
      const data = await window.MM_API.myStores();
      stores = data.stores || [];
      if (!stores.length) {
        select.replaceChildren(new Option("No stores linked to this account", ""));
        select.disabled = true;
        setStatus("Sign in with an account that has Store Partner access.", true);
        list.innerHTML = `<div class="rv-inbox-empty"><strong>No store access found</strong>Open the Store Partner portal or contact MallMaze support to link your store.</div>`;
        return;
      }
      select.replaceChildren(...stores.map((store) => new Option(`${store.name || "MallMaze store"}${store.city ? ` · ${store.city}` : ""}`, String(store.id))));
      const params = new URLSearchParams(location.search);
      const requested = params.get("store") || "";
      currentStoreId = stores.some((store) => String(store.id) === requested) ? requested : String(stores[0].id);
      select.value = currentStoreId;
      select.addEventListener("change", () => { currentStoreId = select.value; loadRequests(); });
      document.getElementById("rv-refresh")?.addEventListener("click", loadRequests);
      await loadRequests();
    } catch (error) {
      select.replaceChildren(new Option("Sign in required", ""));
      select.disabled = true;
      setStatus(error.message || "Sign in as a Store Partner to view requests.", true);
      list.innerHTML = `<div class="rv-inbox-empty"><strong>Store sign-in required</strong>Sign in with a store-owner account, then return to this page.</div>`;
    }
  }

  document.querySelectorAll("[data-rv-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      filter = button.dataset.rvFilter || "open";
      document.querySelectorAll("[data-rv-filter]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      render();
    });
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible" && currentStoreId) loadRequests();
  }, 60000);
  document.addEventListener("DOMContentLoaded", init, { once: true });
})();
