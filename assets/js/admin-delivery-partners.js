(function () {
  const $ = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const list = $('dp-list');
  const form = $('dp-form');
  if (!list || !form) return;

  let partners = [];
  let otpChallenge = null;
  let partnerQuery = "";

  function statusText(partner) {
    if (partner.payout_ready) return 'Bank verified';
    return `Bank ${String(partner.bank_verification_status || partner.payout_status || 'pending').replaceAll('_', ' ')}`;
  }

  function render() {
    const verified = partners.filter((partner) => partner.payout_ready).length;
    const defaultPartner = partners.find((partner) => partner.is_default);
    $('dp-stat-total').textContent = partners.length.toLocaleString('en-IN');
    $('dp-stat-verified').textContent = verified.toLocaleString('en-IN');
    $('dp-stat-default').textContent = defaultPartner?.name || 'Not set';
    $('dp-stat-attention').textContent = (partners.length - verified).toLocaleString('en-IN');
    const visible = partners.filter((partner) =>
      [partner.name, partner.email, partner.phone, partner.city, partner.state, partner.bank?.ifsc_code]
        .join(' ').toLowerCase().includes(partnerQuery)
    );
    $('dp-count').textContent = partnerQuery
      ? `${visible.length} shown · ${partners.length} total`
      : `${partners.length} ${partners.length === 1 ? 'delivery partner' : 'delivery partners'}`;
    if (!visible.length) {
      list.innerHTML = partners.length
        ? '<div class="dp-empty">No delivery partners match this search. Try a name, city or IFSC.</div>'
        : '<div class="dp-empty">No delivery partner is set up yet. Add and verify one to enable online delivery checkout.</div>';
      return;
    }
    list.innerHTML = visible.map((partner) => `
      <article class="dp-partner-card">
        <div class="dp-partner-head">
          <div><h3>${escapeHtml(partner.name || 'Delivery partner')}</h3><p>${escapeHtml(partner.email || 'No email')} · ${escapeHtml(partner.phone || 'No phone')}</p></div>
          <span class="as-status" data-status="${partner.payout_ready ? 'verified' : 'pending'}">${escapeHtml(statusText(partner))}</span>
        </div>
        <div class="dp-bank-info"><span>${escapeHtml(partner.bank?.beneficiary_name || 'Account holder not listed')}</span><strong>${escapeHtml(partner.bank?.account_number_masked || 'Bank not submitted')}</strong><small>${escapeHtml(partner.bank?.ifsc_code || 'IFSC pending')}${partner.is_default ? ' · Default recipient' : ''}</small></div>
        ${partner.payout_error ? `<p class="as-message as-error">${escapeHtml(partner.payout_error)}</p>` : ''}
        <div class="dp-actions">
          <button class="as-button" type="button" data-edit="${escapeHtml(partner.id)}">Edit bank details</button>
          ${partner.has_payout_account ? `<button class="as-button" type="button" data-refresh="${escapeHtml(partner.id)}">Check bank status</button>` : ''}
          ${partner.payout_ready && !partner.is_default ? `<button class="as-button as-button-primary" type="button" data-default="${escapeHtml(partner.id)}">Set as default</button>` : ''}
        </div>
      </article>
    `).join('');
    list.querySelectorAll('[data-edit]').forEach((button) => button.addEventListener('click', () => editPartner(partners.find((partner) => partner.id === button.dataset.edit))));
    list.querySelectorAll('[data-refresh]').forEach((button) => button.addEventListener('click', () => refreshPartner(button.dataset.refresh, button)));
    list.querySelectorAll('[data-default]').forEach((button) => button.addEventListener('click', () => setDefault(button.dataset.default, button)));
  }

  function editPartner(partner) {
    if (!partner) return;
    $('dp-id').value = partner.id || '';
    $('dp-name').value = partner.name || '';
    $('dp-beneficiary').value = partner.bank?.beneficiary_name || '';
    $('dp-email').value = partner.email || '';
    $('dp-phone').value = partner.phone || '';
    $('dp-address').value = partner.address || '';
    $('dp-city').value = partner.city || '';
    $('dp-state').value = partner.state || '';
    $('dp-postal-code').value = partner.postal_code || '';
    $('dp-account').value = '';
    $('dp-ifsc').value = partner.bank?.ifsc_code || '';
    $('dp-type').value = partner.bank?.account_type || 'current';
    $('dp-pan').value = '';
    $('dp-default').checked = partner.is_default === true;
    $('dp-form-title').textContent = 'Update delivery partner';
    $('dp-submit').textContent = 'Send security code';
    $('dp-cancel-edit').hidden = false;
    $('dp-message').textContent = 'Enter the full account number again. MallMaze only keeps the masked bank account returned by Razorpay.';
    otpChallenge = null;
    $('dp-otp-panel').hidden = true;
    $('dp-beneficiary').focus();
  }

  function resetForm() {
    form.reset();
    $('dp-id').value = '';
    $('dp-form-title').textContent = 'Add a delivery partner';
    $('dp-submit').textContent = 'Send security code';
    $('dp-cancel-edit').hidden = true;
    $('dp-otp-panel').hidden = true;
    $('dp-message').textContent = '';
    $('dp-account').value = '';
    otpChallenge = null;
  }

  function readPayoutPayload() {
    return {
      name: $('dp-name').value,
      owner_name: $('dp-beneficiary').value,
      beneficiary_name: $('dp-beneficiary').value,
      email: $('dp-email').value,
      phone: $('dp-phone').value,
      address: $('dp-address').value,
      city: $('dp-city').value,
      state: $('dp-state').value,
      postal_code: $('dp-postal-code').value,
      account_number: $('dp-account').value,
      ifsc_code: $('dp-ifsc').value,
      account_type: $('dp-type').value,
      pan: $('dp-pan').value,
      is_default: $('dp-default').checked,
      bank_terms_accepted: $('dp-bank-authorized').checked === true,
      razorpay_terms_accepted: $('dp-razorpay-terms').checked === true
    };
  }

  async function load() {
    $('dp-refresh').disabled = true;
    list.innerHTML = '<div class="dp-empty">Loading delivery partners…</div>';
    try {
      const data = await window.MM_API.adminDeliveryPartners();
      partners = Array.isArray(data.delivery_partners) ? data.delivery_partners : [];
      render();
    } catch (error) {
      list.innerHTML = `<div class="as-message as-error">${escapeHtml(error.message || 'Could not load delivery partners.')}</div>`;
    } finally { $('dp-refresh').disabled = false; }
  }

  async function refreshPartner(id, button) {
    button.disabled = true;
    button.textContent = 'Checking…';
    try {
      await window.MM_API.refreshDeliveryPartnerBankVerification({ delivery_partner_id: id });
      await load();
    } catch (error) {
      window.alert(error.message || 'Could not check the bank verification status.');
      button.disabled = false;
      button.textContent = 'Check bank status';
    }
  }

  async function setDefault(id, button) {
    button.disabled = true;
    try {
      await window.MM_API.setDefaultDeliveryPartner({ delivery_partner_id: id });
      await load();
    } catch (error) {
      window.alert(error.message || 'Could not set this delivery partner as default.');
      button.disabled = false;
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = $('dp-submit');
    submit.disabled = true;
    try {
      if (!otpChallenge) {
        const requested = await window.MM_API.requestDeliveryPartnerBankOtp({ delivery_partner_id: $('dp-id').value || undefined, ...readPayoutPayload() });
        otpChallenge = requested;
        $('dp-id').value = requested.delivery_partner_id;
        $('dp-otp-panel').hidden = false;
        $('dp-otp-message').textContent = requested.message || `A code was sent to ${requested.destination}. It expires in 5 minutes.`;
        $('dp-message').textContent = 'Ask the delivery partner to enter the code they received. It is bound to these exact bank details.';
        submit.textContent = 'Verify code and save account';
        $('dp-otp').focus();
        return;
      }
      const result = await window.MM_API.saveDeliveryPartner({
        delivery_partner_id: $('dp-id').value,
        challenge_id: otpChallenge.challenge_id,
        security_code: $('dp-otp').value,
        ...readPayoutPayload()
      });
      $('dp-message').textContent = result.message || 'Delivery partner saved.';
      resetForm();
      await load();
    } catch (error) {
      if (!/incorrect security code/i.test(error.message || '')) {
        otpChallenge = null;
        submit.textContent = 'Send a new security code';
      }
      $('dp-message').textContent = error.message || 'Could not save this partner account.';
    } finally { submit.disabled = false; }
  });

  $('dp-cancel-edit').addEventListener('click', resetForm);
  $('dp-refresh').addEventListener('click', load);
  $('dp-search').addEventListener('input', () => {
    partnerQuery = $('dp-search').value.trim().toLowerCase();
    render();
  });
  load();
})();
