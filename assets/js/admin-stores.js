(function () {
  const byId = (id) => document.getElementById(id);
  const list = byId('as-store-list');
  const detail = byId('as-store-detail');
  if (!list || !detail) return;

  let stores = [];
  let currentStatus = 'all';
  let selectedId = new URLSearchParams(location.search).get('store') || '';
  const holdTimers = new WeakMap();
  document.addEventListener('pointerdown', (event) => {
    const button = event.target.closest?.('[data-hold-confirm]');
    if (!button || (event.pointerType === 'mouse' && event.button !== 0)) return;
    button.setPointerCapture?.(event.pointerId);
    button.classList.add('is-holding');
    button.style.setProperty('--as-hold-progress', '0%');
    const started = performance.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / 850);
      button.style.setProperty('--as-hold-progress', `${Math.round(progress * 100)}%`);
      if (progress >= 1) {
        window.clearInterval(timer);
        holdTimers.delete(button);
        button.dataset.holdReady = 'true';
        button.classList.add('is-held');
        try { navigator.vibrate?.(18); } catch { /* optional haptic feedback */ }
      }
    }, 16);
    holdTimers.set(button, timer);
  });
  document.addEventListener('pointerup', (event) => {
    const button = event.target.closest?.('[data-hold-confirm]');
    if (!button) return;
    const timer = holdTimers.get(button);
    if (timer) {
      window.clearInterval(timer);
      holdTimers.delete(button);
      button.classList.remove('is-holding');
      button.style.setProperty('--as-hold-progress', '0%');
      try { button.releasePointerCapture?.(event.pointerId); } catch { /* pointer may already be released */ }
      window.setTimeout(() => button.classList.remove('is-held'), 120);
    }
  });
  document.addEventListener('pointercancel', (event) => {
    const button = event.target.closest?.('[data-hold-confirm]');
    if (!button) return;
    const timer = holdTimers.get(button);
    if (timer) window.clearInterval(timer);
    holdTimers.delete(button);
    delete button.dataset.holdReady;
    button.classList.remove('is-holding', 'is-held');
    button.style.setProperty('--as-hold-progress', '0%');
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-hold-confirm]');
    if (!button) return;
    if (event.detail === 0) {
      const action = button.id === 'as-suspend' ? 'suspend this store' : 'reject this store application';
      if (window.confirm(`Confirm you want to ${action}?`)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (button.dataset.holdReady === 'true') {
      delete button.dataset.holdReady;
      button.classList.remove('is-holding', 'is-held');
      button.style.setProperty('--as-hold-progress', '0%');
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    button.classList.add('hold-again');
    try { navigator.vibrate?.(8); } catch { /* optional haptic feedback */ }
    window.setTimeout(() => button.classList.remove('hold-again'), 420);
  }, true);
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
        || (currentStatus === 'verified' ? isVerified(store)
          : currentStatus === 'unverified' ? !isVerified(store)
            : statusOf(store) === currentStatus);
      const text = [store.name, store.legal_business_name, store.city, store.category, store.id,
        store.owner_name, store.owner_email, store.owner_phone, store.representative_email,
        store.representative_phone, store.application_status].join(' ').toLowerCase();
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
    const contact = store.owner_email || store.email || store.representative_email || 'No email on file';
    const bankLabel = bank.account_number_masked ? `${bank.account_number_masked} · ${bank.ifsc_code || 'IFSC pending'}` : 'Not provided';
    detail.innerHTML = `
      <div class="as-detail-title-row">
        <div><p class="as-detail-kicker">Store record · ${escapeHtml(store.id)}</p><h2>${escapeHtml(store.name || 'Unnamed store')}</h2><p class="as-detail-copy">${escapeHtml([store.category, store.city, store.state].filter(Boolean).join(' · ') || 'Store details')}</p></div>
        <span class="as-status" data-status="${escapeHtml(status)}">${escapeHtml(status)}</span>
      </div>
      <div class="as-detail-actions">
        ${status === 'pending' ? `<button type="button" class="as-button as-button-primary" id="as-verify">Approve store</button><button type="button" class="as-button as-button-danger as-hold-confirm" id="as-reject" data-hold-confirm title="Press and hold for 0.8 seconds to reject this application">Hold to reject</button>` : ''}
        ${status === 'pending' ? `<button type="button" class="as-button as-button-quiet" id="as-request-info">Request more information</button>` : ''}
        ${status === 'rejected' ? `<button type="button" class="as-button as-button-primary" id="as-verify">Approve store</button>` : ''}
        ${isVerified(store) ? `<button type="button" class="as-button as-button-danger as-hold-confirm" id="as-suspend" data-hold-confirm title="Press and hold for 0.8 seconds to suspend this store">Hold to suspend</button>` : ''}
        <a class="as-button as-button-primary" href="dashboard.html?store=${encodeURIComponent(String(store.id))}">Open store workspace</a>
        <a class="as-button as-button-quiet" href="pos-orders.html?store=${encodeURIComponent(String(store.id))}">Orders</a>
        <a class="as-button as-button-quiet" href="inventory.html?store=${encodeURIComponent(String(store.id))}">Stock</a>
        <a class="as-button as-button-quiet" href="payments.html?store=${encodeURIComponent(String(store.id))}">Payments</a>
        <a class="as-button as-button-quiet" href="profit-loss.html?store=${encodeURIComponent(String(store.id))}">Profit &amp; loss</a>
        <a class="as-button as-button-quiet" href="store.html?id=${encodeURIComponent(String(store.id))}">View storefront</a>
      </div>
      <div class="as-detail-grid">
        ${store.legal_business_name ? `<div class="as-detail-cell"><span>Legal business name</span><strong>${escapeHtml(store.legal_business_name)}</strong></div>` : ''}
        ${store.business_type ? `<div class="as-detail-cell"><span>Business type</span><strong>${escapeHtml(store.business_type)}</strong></div>` : ''}
        ${store.gstin ? `<div class="as-detail-cell"><span>GSTIN · ${escapeHtml(store.gst_verification_status || 'manual review')}</span><strong>${escapeHtml(store.gstin)}</strong></div>` : '<div class="as-detail-cell"><span>GST registration</span><strong>Not provided</strong></div>'}
        ${store.gst_verification_result ? `<div class="as-detail-cell"><span>GST provider result · name ${store.gst_name_match ? 'matches' : 'needs review'}</span><strong>${escapeHtml([store.gst_verification_result.legal_name, store.gst_verification_result.trade_name, store.gst_verification_result.principal_place_of_business].filter(Boolean).join(' · ') || store.gst_verification_result.provider || 'No provider data')}</strong></div>` : ''}
        ${store.google_place_id ? `<div class="as-detail-cell"><span>Google Place ID</span><strong>${escapeHtml(store.google_place_id)}</strong></div>` : ''}
        ${store.representative_name ? `<div class="as-detail-cell"><span>Representative</span><strong>${escapeHtml(store.representative_name)} · ${escapeHtml(store.representative_relationship || 'relationship not specified')}</strong></div>` : ''}
        ${store.representative_name ? `<div class="as-detail-cell"><span>Representative OTP checks</span><strong>Email ${store.representative_email_verified ? 'verified' : 'pending'} · Mobile ${store.representative_phone_verified ? 'verified' : 'pending'}</strong></div>` : ''}
        ${store.duplicate_review ? `<div class="as-detail-cell"><span>Potential duplicate</span><strong>Review ${Number(store.potential_duplicates?.length || 0)} matching record(s) before approval.</strong></div>` : ''}
        ${store.application_status ? `<div class="as-detail-cell"><span>Application status</span><strong>${escapeHtml(store.application_status)}</strong></div>` : ''}
        ${store.additional_information_request ? `<div class="as-detail-cell"><span>Information requested</span><strong>${escapeHtml(store.additional_information_request)}</strong></div>` : ''}
        ${store.rejection_reason ? `<div class="as-detail-cell"><span>Rejection reason</span><strong>${escapeHtml(store.rejection_reason)}</strong></div>` : ''}
        ${store.suspension_reason ? `<div class="as-detail-cell"><span>Suspension reason</span><strong>${escapeHtml(store.suspension_reason)}</strong></div>` : ''}
        <div class="as-detail-cell"><span>Store owner</span><strong>${escapeHtml(store.owner_name || 'Not listed')}</strong></div>
        <div class="as-detail-cell"><span>Representative mobile</span><strong>${escapeHtml(store.representative_phone || store.owner_phone || store.phone || 'No phone on file')}</strong></div>
        <div class="as-detail-cell"><span>Email</span><strong>${escapeHtml(contact)}</strong></div>
        <div class="as-detail-cell"><span>Storefront visibility</span><strong>${store.is_published === false ? 'Hidden until approval' : 'Visible to shoppers'}</strong></div>
        <div class="as-detail-cell"><span>Location</span><strong>${escapeHtml([store.address || store.address_line, store.city, store.state, store.postal_code].filter(Boolean).join(', ') || 'Address pending')}</strong></div>
        <div class="as-detail-cell"><span>Products</span><strong>${activeProducts} active · ${products.length} total</strong></div>
        <div class="as-detail-cell"><span>Payout setup</span><strong>${escapeHtml(store.payout_ready ? 'Ready' : `${store.payout_status || 'Pending'} · bank ${store.bank_verification_status || 'pending'}`)}</strong></div>
        <div class="as-detail-cell"><span>Bank destination</span><strong>${escapeHtml(bankLabel)}</strong></div>
        <div class="as-detail-cell"><span>Created</span><strong>${escapeHtml(store.created_at ? new Date(store.created_at).toLocaleDateString() : 'Not recorded')}</strong></div>
      </div>
      ${store.application_audit?.length ? `<section class="as-detail-section"><h3>Application audit</h3>${store.application_audit.map((event) => `<div class="as-product-row"><span>${escapeHtml(event.action)}${event.reason ? ` · ${escapeHtml(event.reason)}` : ''}</span><strong>${escapeHtml(event.at ? new Date(event.at).toLocaleString() : '')}</strong></div>`).join('')}</section>` : ''}
      ${store.verification_evidence_type ? `<section class="as-detail-section"><h3>Approval evidence</h3><div class="as-detail-cell"><span>Basis</span><strong>${escapeHtml(store.verification_evidence_type.replaceAll('_', ' '))}</strong></div>${store.verification_evidence_note ? `<p>${escapeHtml(store.verification_evidence_note)}</p>` : ''}<div class="as-detail-cell"><span>Reviewed by</span><strong>${escapeHtml(store.verification_evidence_reviewed_by || 'Administrator')} · ${escapeHtml(store.verification_evidence_reviewed_at ? new Date(store.verification_evidence_reviewed_at).toLocaleString() : '')}</strong></div></section>` : ''}
      ${store.business_documents_metadata?.length ? `<section class="as-detail-section"><h3>Private supporting documents</h3>${store.business_documents_metadata.map((document) => `<div class="as-product-row"><span>${escapeHtml(document.name)} · ${Math.ceil(Number(document.size || 0) / 1024)} KB</span><button class="as-button as-button-quiet" type="button" data-business-document="${escapeHtml(document.id)}">Download</button></div>`).join('')}</section>` : ''}
      ${store.access_requests?.length ? `<section class="as-detail-section"><h3>Access requests</h3>${store.access_requests.map((request) => `<div class="as-product-row"><span>${escapeHtml(request.user_name || request.user_email || request.user_id)} · ${escapeHtml(request.status)}${request.message ? ` · ${escapeHtml(request.message)}` : ''}</span><strong>${escapeHtml(request.created_at ? new Date(request.created_at).toLocaleString() : '')}</strong></div>`).join('')}</section>` : ''}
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
    byId('as-request-info')?.addEventListener('click', () => updateStoreStatus('request-info', store));
    byId('as-suspend')?.addEventListener('click', () => updateStoreStatus('suspend', store));
    detail.querySelectorAll('[data-business-document]').forEach((button) => button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const query = new URLSearchParams({ store_id: store.id, document_id: button.dataset.businessDocument });
        const response = await fetch(`${window.MM_CONFIG.API_BASE_URL}/admin/stores/document?${query}`, {
          credentials: 'include',
          headers: window.MM_API.token?.() ? { authorization: `Bearer ${window.MM_API.token()}` } : {}
        });
        if (!response.ok) throw new Error('Document download was denied or unavailable.');
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = (store.business_documents_metadata || []).find((item) => item.id === button.dataset.businessDocument)?.name || 'business-document';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        window.alert(error.message || 'Document download failed.');
      } finally { button.disabled = false; }
    }));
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
    const requestInfo = action === 'request-info';
    const suspend = action === 'suspend';
    const duplicateSummary = store.duplicate_review
      ? `\n\nPotential matches: ${(store.potential_duplicates || []).map((item) => `${item.name} (${item.status})`).join(', ') || 'See application record'}. Confirm that you reviewed them.`
      : '';
    const gstReview = store.gstin && (store.gst_verification_status !== 'active' || store.gst_name_match === false)
      ? `\n\nGST status: ${store.gst_verification_status || 'manual review required'}; provider name ${store.gst_name_match ? 'matches' : 'does not match or is unavailable'}. Confirm that you reviewed the GST result.`
      : '';
    let verificationPayload = {};
    if (approved) {
      const documents = Array.isArray(store.business_documents_metadata) ? store.business_documents_metadata : [];
      const documentsAvailable = store.business_documents_enabled !== false;
      const matchingGst = Boolean(store.gstin && String(store.gst_verification_status || '').toLowerCase() === 'active' && store.gst_name_match === true);
      const evidenceOptions = [
        ...(documents.length && documentsAvailable ? [{ key: '1', type: 'business_document', label: 'Reviewed business document(s)' }] : []),
        ...(matchingGst ? [{ key: '2', type: 'gst_match', label: 'Active GST record with matching business name' }] : []),
        { key: '3', type: 'in_person_check', label: 'In-person storefront check' }
      ];
      const defaultChoice = evidenceOptions.find((item) => item.type === 'gst_match')?.key
        || evidenceOptions.find((item) => item.type === 'business_document')?.key
        || '3';
      const choice = (window.prompt(`Select the evidence used to verify ${store.name}:\n${evidenceOptions.map((item) => `${item.key} — ${item.label}`).join('\n')}\n\nEnter the number shown.`, defaultChoice) || '').trim();
      if (!choice) return;
      const evidenceType = evidenceOptions.find((item) => item.key === choice)?.type;
      if (evidenceType === 'business_document') {
        const list = documents.map((document, index) => `${index + 1}. ${document.name}`).join('\n');
        const selected = (window.prompt(`Download and inspect the document(s) first, then enter the number(s) you reviewed.\n${list}\n\nExample: 1 or 1,2`, '1') || '').trim();
        if (!selected) return;
        const indexes = [...new Set(selected.split(',').map((value) => Number(value.trim())))];
        const reviewed = indexes.filter((index) => Number.isInteger(index) && index >= 1 && index <= documents.length).map((index) => documents[index - 1].id);
        if (!reviewed.length) { window.alert('Enter at least one valid document number after reviewing it.'); return; }
        if (!window.confirm(`Confirm you downloaded and reviewed:\n${reviewed.map((id) => documents.find((document) => document.id === id)?.name).join('\n')}\n\nApprove ${store.name}?${duplicateSummary}${gstReview}`)) return;
        verificationPayload = { verification_evidence_type: 'business_document', business_documents_reviewed: true, verification_evidence_document_ids: reviewed };
      } else if (evidenceType === 'gst_match') {
        if (!window.confirm(`Confirm the active GST provider result and matching business name for ${store.name}.${duplicateSummary}${gstReview}\n\nApprove this store?`)) return;
        verificationPayload = { verification_evidence_type: 'gst_match' };
      } else if (evidenceType === 'in_person_check') {
        const note = (window.prompt(`Record what you observed at ${store.name}: storefront/signboard, business operation, and who or what established authority to represent it.\n\nAt least 20 characters are required.`, '') || '').trim();
        if (note.length < 20) { window.alert('Add a specific in-person check note of at least 20 characters.'); return; }
        if (!window.confirm(`Approve ${store.name} using the recorded in-person check?${duplicateSummary}${gstReview}`)) return;
        verificationPayload = { verification_evidence_type: 'in_person_check', verification_evidence_note: note };
      } else {
        window.alert('Choose one of the available evidence options.');
        return;
      }
    }
    const reason = approved ? '' : (window.prompt(`${requestInfo ? 'What information should the applicant provide' : suspend ? 'Why are you suspending' : 'Why are you rejecting'} ${store.name}?`, '') || '').trim();
    if (!approved && !reason) return;
    const button = byId(approved ? 'as-verify' : requestInfo ? 'as-request-info' : suspend ? 'as-suspend' : 'as-reject');
    if (button) { button.disabled = true; button.textContent = approved ? 'Approving…' : requestInfo ? 'Sending request…' : suspend ? 'Suspending…' : 'Rejecting…'; }
    try {
      if (approved) await window.MM_API.verifyStore({ store_id: store.id, duplicate_review_confirmed: true, gst_review_confirmed: true, ...verificationPayload });
      else if (requestInfo) await window.MM_API.requestStoreInformation({ store_id: store.id, reason });
      else if (suspend) await window.MM_API.suspendStore({ store_id: store.id, reason });
      else await window.MM_API.rejectStore({ store_id: store.id, reason });
      await loadStores();
      window.alert(approved ? 'Store approved.' : requestInfo ? 'Information request recorded.' : suspend ? 'Store suspended.' : 'Store rejected.');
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
