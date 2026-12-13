(function () {
  const byId = (id) => document.getElementById(id);
  const list = byId('as-store-list');
  const detail = byId('as-store-detail');
  if (!list || !detail) return;

  let stores = [];
  let currentStatus = 'all';
  let selectedId = new URLSearchParams(location.search).get('store') || '';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const statusOf = (store) => String(store.verification_status || store.status || 'pending').toLowerCase();
  const isVerified = (store) => ['verified', 'active', 'approved'].includes(statusOf(store));
  const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value || 0));

  async function loadOperationalSummary() {
    try {
      const [overview, payouts] = await Promise.all([
        window.MM_API.adminOverview(),
        window.MM_API.adminPayouts().catch(() => ({}))
      ]);
      byId('as-ops-orders').textContent = Number(overview.orders || 0).toLocaleString('en-IN');
      byId('as-ops-revenue').textContent = money(overview.revenue_inr || 0);
      byId('as-ops-products').textContent = Number(overview.products || 0).toLocaleString('en-IN');
      byId('as-ops-payouts').textContent = money(payouts.summary?.store_payouts_inr || 0);
    } catch {
      ['as-ops-orders', 'as-ops-revenue', 'as-ops-products', 'as-ops-payouts'].forEach((id) => {
        byId(id).textContent = 'Unavailable';
      });
    }
  }

  function updateCounts() {
    byId('as-count-total').textContent = stores.length.toLocaleString('en-IN');
    byId('as-count-pending').textContent = stores.filter((store) => statusOf(store) === 'pending').length.toLocaleString('en-IN');
    byId('as-count-verified').textContent = stores.filter(isVerified).length.toLocaleString('en-IN');
    byId('as-count-rejected').textContent = stores.filter((store) => statusOf(store) === 'rejected').length.toLocaleString('en-IN');
  }

  function filteredStores() {
    const query = String(byId('as-search').value || '').trim().toLowerCase();
    return stores.filter((store) => {
      const statusMatches = currentStatus === 'all'
        || (currentStatus === 'verified' ? isVerified(store) : statusOf(store) === currentStatus);
      const text = [store.name, store.city, store.category, store.id, store.owner_name].join(' ').toLowerCase();
      return statusMatches && (!query || text.includes(query));
    });
  }

  function renderList(visible = filteredStores()) {
    byId('as-results-copy').textContent = `${visible.length} ${visible.length === 1 ? 'store' : 'stores'} shown`;
    if (!visible.length) {
      list.innerHTML = '<div class="as-empty-list">No stores match this filter.</div>';
      return;
    }
    list.innerHTML = visible.map((store) => `
      <button class="as-store-row" type="button" data-store-id="${escapeHtml(store.id)}" aria-current="${String(store.id) === selectedId}">
        <span class="as-store-avatar" aria-hidden="true">${escapeHtml((store.name || 'S').trim().slice(0, 1).toUpperCase())}</span>
        <span class="as-store-row-copy"><span class="as-store-name">${escapeHtml(store.name || 'Unnamed store')}</span><span class="as-store-meta">${escapeHtml([store.category, store.city].filter(Boolean).join(' · ') || store.id)}</span></span>
        <span class="as-status" data-status="${escapeHtml(statusOf(store))}">${escapeHtml(statusOf(store))}</span>
      </button>
    `).join('');
    list.querySelectorAll('[data-store-id]').forEach((button) => button.addEventListener('click', () => selectStore(button.dataset.storeId)));
  }

  function renderDetail() {
    const store = stores.find((item) => String(item.id) === selectedId);
    if (!store) {
      detail.innerHTML = '<div class="as-detail-empty"><span>01</span><h2>Select a store</h2><p>Choose a store from the directory to inspect its details and available actions.</p></div>';
      return;
    }
    const status = statusOf(store);
    const products = Array.isArray(store.products) ? store.products : [];
    const activeProducts = products.filter((product) => product.is_active !== false).length;
    const bank = store.bank || {};
    const contact = store.owner_email || store.email || 'No email on file';
    const bankLabel = bank.account_number_masked ? `${bank.account_number_masked} · ${bank.ifsc_code || 'IFSC pending'}` : 'Not provided';
    detail.innerHTML = `
      <div class="as-detail-title-row">
        <div><p class="as-detail-kicker">Store record · ${escapeHtml(store.id)}</p><h2>${escapeHtml(store.name || 'Unnamed store')}</h2><p class="as-detail-copy">${escapeHtml([store.category, store.city, store.state].filter(Boolean).join(' · ') || 'Store details')}</p></div>
        <span class="as-status" data-status="${escapeHtml(status)}">${escapeHtml(status)}</span>
      </div>
      <div class="as-detail-actions">
        ${status === 'pending' ? `<button type="button" class="as-button as-button-primary" id="as-verify">Approve store</button><button type="button" class="as-button as-button-danger" id="as-reject">Reject application</button>` : ''}
        ${status === 'rejected' ? `<button type="button" class="as-button as-button-primary" id="as-verify">Approve store</button>` : ''}
        <a class="as-button as-button-primary" href="dashboard.html?store=${encodeURIComponent(String(store.id))}">Open store workspace</a>
        <a class="as-button as-button-quiet" href="pos-orders.html?store=${encodeURIComponent(String(store.id))}">Orders</a>
        <a class="as-button as-button-quiet" href="inventory.html?store=${encodeURIComponent(String(store.id))}">Stock</a>
        <a class="as-button as-button-quiet" href="payments.html?store=${encodeURIComponent(String(store.id))}">Payments</a>
        <a class="as-button as-button-quiet" href="profit-loss.html?store=${encodeURIComponent(String(store.id))}">Profit &amp; loss</a>
        <a class="as-button as-button-quiet" href="store.html?id=${encodeURIComponent(String(store.id))}">View storefront</a>
      </div>
      <div class="as-detail-grid">
        <div class="as-detail-cell"><span>Store owner</span><strong>${escapeHtml(store.owner_name || 'Not listed')}</strong></div>
        <div class="as-detail-cell"><span>Contact</span><strong>${escapeHtml(store.owner_phone || store.phone || 'No phone on file')}</strong></div>
        <div class="as-detail-cell"><span>Email</span><strong>${escapeHtml(contact)}</strong></div>
        <div class="as-detail-cell"><span>Location</span><strong>${escapeHtml([store.address || store.address_line, store.city, store.state, store.postal_code].filter(Boolean).join(', ') || 'Address pending')}</strong></div>
        <div class="as-detail-cell"><span>Products</span><strong>${activeProducts} active · ${products.length} total</strong></div>
        <div class="as-detail-cell"><span>Payout setup</span><strong>${escapeHtml(store.payout_ready ? 'Ready' : `${store.payout_status || 'Pending'} · bank ${store.bank_verification_status || 'pending'}`)}</strong></div>
        <div class="as-detail-cell"><span>Bank destination</span><strong>${escapeHtml(bankLabel)}</strong></div>
        <div class="as-detail-cell"><span>Created</span><strong>${escapeHtml(store.created_at ? new Date(store.created_at).toLocaleDateString() : 'Not recorded')}</strong></div>
      </div>
      <section class="as-detail-section as-store-performance" aria-label="Selected store performance">
        <h3>Store performance</h3>
        <div class="as-store-performance-grid">
          <div><span>Recorded sales</span><strong id="as-store-revenue">Loading</strong></div>
          <div><span>Orders</span><strong id="as-store-orders">Loading</strong></div>
          <div><span>Gross profit</span><strong id="as-store-profit">Loading</strong></div>
          <div><span>Stock alerts</span><strong id="as-store-stock">Loading</strong></div>
        </div>
      </section>
      ${store.payout_error ? `<p class="as-message">Payout setup needs attention: ${escapeHtml(store.payout_error)}</p>` : ''}
      ${products.length ? `<section class="as-detail-section"><h3>Catalog preview</h3>${products.slice(0, 6).map((product) => `<div class="as-product-row"><span>${escapeHtml(product.name || 'Unnamed product')}</span><strong>${money(product.price_inr || product.price || 0)}</strong></div>`).join('')}${products.length > 6 ? `<p class="as-detail-copy">Showing 6 of ${products.length} products.</p>` : ''}</section>` : '<p class="as-detail-copy as-detail-section">This store has not added products yet.</p>'}
    `;
    byId('as-verify')?.addEventListener('click', () => updateStoreStatus('verify', store));
    byId('as-reject')?.addEventListener('click', () => updateStoreStatus('reject', store));
    loadStorePerformance(String(store.id));
  }

  async function loadStorePerformance(storeId) {
    try {
      const result = await window.MM_API.storeAnalytics(storeId);
      if (storeId !== selectedId) return;
      const data = result.analytics || result;
      byId('as-store-revenue').textContent = money(data.revenue_inr || 0);
      byId('as-store-orders').textContent = Number(data.order_count || 0).toLocaleString('en-IN');
      byId('as-store-profit').textContent = money(data.gross_profit_inr || 0);
      byId('as-store-stock').textContent = (Number(data.stock_summary?.low_stock_count || 0) + Number(data.stock_summary?.out_of_stock_count || 0)).toLocaleString('en-IN');
    } catch {
      if (storeId !== selectedId) return;
      ['as-store-revenue', 'as-store-orders', 'as-store-profit', 'as-store-stock'].forEach((id) => { byId(id).textContent = 'Unavailable'; });
    }
  }

  function selectStore(id) {
    selectedId = String(id || '');
    syncSelectedStoreUrl();
    renderList();
    renderDetail();
  }

  function syncSelectedStoreUrl() {
    const next = new URL(location.href);
    if (selectedId) next.searchParams.set('store', selectedId);
    else next.searchParams.delete('store');
    history.replaceState(null, '', next);
  }

  function renderDirectory() {
    const visible = filteredStores();
    if (!visible.some((store) => String(store.id) === selectedId)) selectedId = String(visible[0]?.id || '');
    syncSelectedStoreUrl();
    renderList(visible);
    renderDetail();
  }

  async function updateStoreStatus(action, store) {
    const approved = action === 'verify';
    if (approved && !window.confirm(`Approve ${store.name}?`)) return;
    const reason = approved ? '' : (window.prompt(`Why are you rejecting ${store.name}?`, 'Store application needs more information') || '').trim();
    if (!approved && !reason) return;
    const button = byId(approved ? 'as-verify' : 'as-reject');
    if (button) { button.disabled = true; button.textContent = approved ? 'Approving…' : 'Rejecting…'; }
    try {
      if (approved) await window.MM_API.verifyStore({ store_id: store.id });
      else await window.MM_API.rejectStore({ store_id: store.id, reason });
      await loadStores();
      window.alert(approved ? 'Store approved.' : 'Store rejected.');
    } catch (error) {
      renderDetail();
      window.alert(error.message || 'The store status could not be updated. Please try again.');
    }
  }

  async function loadStores() {
    byId('as-results-copy').textContent = 'Loading store records…';
    list.innerHTML = '<div class="as-empty-list">Loading all stores…</div>';
    try {
      const [response] = await Promise.all([window.MM_API.adminStores('all'), loadOperationalSummary()]);
      stores = Array.isArray(response.stores) ? response.stores : [];
      updateCounts();
      if (!stores.some((store) => String(store.id) === selectedId)) selectedId = String(stores[0]?.id || '');
      renderList();
      renderDetail();
    } catch (error) {
      list.innerHTML = `<div class="as-message as-error">${escapeHtml(error.message || 'Store records could not be loaded. Confirm administrator access and try again.')}</div>`;
      byId('as-results-copy').textContent = 'Could not load store records';
    }
  }

  byId('as-search').addEventListener('input', renderDirectory);
  byId('as-refresh').addEventListener('click', loadStores);
  document.querySelectorAll('.as-filters [data-status]').forEach((button) => button.addEventListener('click', () => {
    currentStatus = button.dataset.status;
    document.querySelectorAll('.as-filters [data-status]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    renderDirectory();
  }));
  loadStores();
})();
