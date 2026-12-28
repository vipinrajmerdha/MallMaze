(function () {
  'use strict';

  function byId(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function currentData(data) {
    const scopedData = typeof scoped === 'function' ? scoped(data) : data;
    return scopedData || data || {};
  }
  function locationCity(location) {
    if (typeof cityOf === 'function') return String(cityOf(location) || '').trim();
    const parts = String(location || '').split(',').map(function (part) { return part.trim(); });
    return parts[parts.length - 1] || '';
  }
  function updateQuery(values, removed) {
    const query = new URLSearchParams(window.location.search);
    (removed || []).forEach(function (key) { query.delete(key); });
    Object.keys(values).forEach(function (key) {
      if (values[key]) query.set(key, values[key]);
      else query.delete(key);
    });
    const text = query.toString();
    window.history.replaceState({}, '', window.location.pathname + (text ? '?' + text : '') + window.location.hash);
  }
  function emptyMarkup(title, copy) {
    return '<div class="storefront-empty"><strong>' + esc(title) + '</strong><span>' + esc(copy) + '</span></div>';
  }

  function renderMalls(data) {
    const source = currentData(data);
    const allMalls = Array.isArray(source.malls) && source.malls.length ? source.malls : ((data && data.malls) || []);
    const list = byId('malls-list');
    const form = byId('mall-discovery-form');
    if (!list || !form) return;
    const search = byId('mall-search');
    const citySelect = byId('mall-city-filter');
    const sortSelect = byId('mall-sort-filter');
    const meta = byId('mall-result-count');
    const params = new URLSearchParams(window.location.search);
    const cityNames = Array.from(new Set(allMalls.map(function (mall) { return locationCity(mall.location); }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b); });
    citySelect.innerHTML = '<option value="">All cities</option>' + cityNames.map(function (city) { return '<option value="' + esc(city) + '">' + esc(city) + '</option>'; }).join('');
    search.value = params.get('mallSearch') || '';
    citySelect.value = params.get('mallCity') || '';
    sortSelect.value = params.get('mallSort') || 'popular';

    function draw() {
      const term = search.value.trim().toLowerCase();
      const city = citySelect.value.toLowerCase();
      let malls = allMalls.filter(function (mall) {
        const text = [mall.name, mall.location, mall.description, locationCity(mall.location)].join(' ').toLowerCase();
        return (!term || text.includes(term)) && (!city || locationCity(mall.location).toLowerCase() === city);
      });
      if (sortSelect.value === 'name') malls.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || '')); });
      else malls.sort(function (a, b) { return Number(b.rating || 0) - Number(a.rating || 0); });
      if (meta) meta.textContent = malls.length + ' mall' + (malls.length === 1 ? '' : 's');
      if (!malls.length) {
        list.innerHTML = emptyMarkup('No malls match those filters.', 'Try another city or search term.') + '<button type="button" class="storefront-clear-inline" data-clear-malls>Clear filters</button>';
      } else {
        list.innerHTML = malls.map(function (mall) {
          const mallId = encodeURIComponent(String(mall.id || ''));
          const matchingStoreCount = (source.stores || data.stores || []).filter(function (store) { return String(store.mallId || store.mall_id || '') === String(mall.id); }).length;
          const storeCount = matchingStoreCount || Number(mall.storeCount || 0);
          return '<article class="storefront-mall-card">' +
            '<a class="storefront-mall-image" href="mall.html?id=' + mallId + '"><img src="' + esc(mall.image || 'assets/media/hero-mall.jpg') + '" alt="' + esc(mall.name) + '" loading="lazy" decoding="async" onerror="this.onerror=null;this.src=\'assets/media/hero-mall.jpg\'"></a>' +
            '<div class="storefront-mall-copy"><div class="storefront-mall-kicker">' + (mall.rating ? '<span>' + esc(Number(mall.rating).toFixed(1)) + ' rated</span>' : '<span>Local shopping</span>') + '<span>' + storeCount + ' stores</span></div>' +
            '<h2>' + esc(mall.name) + '</h2><p>' + esc(mall.location || mall.description || 'Explore local stores and offers.') + '</p>' +
            '<div class="storefront-card-actions"><a href="mall.html?id=' + mallId + '">Explore mall</a><a href="walkthrough.html?mallId=' + mallId + '">Walkthrough</a></div></div></article>';
        }).join('');
      }
      updateQuery({ mallSearch: search.value.trim(), mallCity: citySelect.value, mallSort: sortSelect.value === 'popular' ? '' : sortSelect.value }, ['category', 'price', 'trust']);
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); draw(); });
    form.addEventListener('click', function (event) {
      if (!event.target.closest('#clear-mall-filters')) return;
      search.value = '';
      citySelect.value = '';
      sortSelect.value = 'popular';
      draw();
    });
    search.addEventListener('input', draw);
    citySelect.addEventListener('change', draw);
    sortSelect.addEventListener('change', draw);
    list.addEventListener('click', function (event) {
      if (event.target.closest('[data-clear-malls]')) {
        search.value = '';
        citySelect.value = '';
        sortSelect.value = 'popular';
        draw();
      }
    });
    draw();
  }

  function renderMallDetail(data) {
    const source = currentData(data);
    const params = new URLSearchParams(window.location.search);
    const mallId = params.get('id') || '';
    const selectedCategory = (params.get('category') || '').toLowerCase();
    const mallSource = source.malls && source.malls.length ? source.malls : ((data && data.malls) || []);
    const mall = mallSource.find(function (item) { return String(item.id) === String(mallId); });
    const container = byId('mall-detail');
    if (!container) return;
    if (!mall) {
      container.innerHTML = emptyMarkup('Mall not found.', 'Choose a mall from the directory to see its stores.') + '<p class="storefront-back-link"><a href="malls.html">Browse all malls</a></p>';
      return;
    }
    const storeSource = source.stores && source.stores.length ? source.stores : ((data && data.stores) || []);
    const allStores = storeSource.filter(function (store) { return String(store.mallId || store.mall_id || '') === String(mall.id); });
    const visibleStores = selectedCategory ? allStores.filter(function (store) { return String(store.category || '').toLowerCase() === selectedCategory; }) : allStores;
    const cats = ['Fashion', 'Electronics', 'Beauty', 'Sports', 'Home & Living', 'Books', 'Kids', 'Food & Dining'];
    const categoryNav = cats.map(function (category) {
      const count = allStores.filter(function (store) { return String(store.category || '').toLowerCase() === category.toLowerCase(); }).length;
      const href = 'mall.html?id=' + encodeURIComponent(String(mall.id)) + (selectedCategory === category.toLowerCase() ? '' : '&category=' + encodeURIComponent(category));
      const active = selectedCategory === category.toLowerCase();
      return '<a class="storefront-category-tile' + (active ? ' is-active' : '') + '" href="' + href + '"><span>' + esc(category) + '</span><small>' + count + ' stores</small></a>';
    }).join('');
    const storeCards = visibleStores.length ? visibleStores.map(function (store) {
      const storeId = encodeURIComponent(String(store.id || ''));
      const image = store.image || store.banner || store.logo || 'assets/media/hero-mall.jpg';
      return '<a class="storefront-mall-store" href="store.html?id=' + storeId + '"><span class="storefront-mall-store-media"><img src="' + esc(image) + '" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src=\'assets/media/hero-mall.jpg\'"></span><span class="storefront-mall-store-copy"><span class="storefront-store-category">' + esc(store.category || 'Local store') + '</span><strong>' + esc(store.name) + '</strong><span>' + esc(store.floor || store.address || 'Mall store') + '</span><b>Visit store <span aria-hidden="true">&rarr;</span></b></span></a>';
    }).join('') : emptyMarkup(selectedCategory ? 'No stores in this category.' : 'No stores listed yet.', selectedCategory ? 'Choose another category or show all stores.' : 'Check again later for new mall partners.');
    const mallProducts = ((source.products && source.products.length ? source.products : ((data && data.products) || []))).filter(function (product) { return String(product.mallId || product.mall_id || '') === String(mall.id); }).slice(0, 8);
    const clearCategory = 'mall.html?id=' + encodeURIComponent(String(mall.id));
    container.innerHTML = '<div class="storefront-mall-hero"><img src="' + esc(mall.image || 'assets/media/hero-mall.jpg') + '" onerror="this.onerror=null;this.src=\'assets/media/hero-mall.jpg\'" alt="" loading="lazy"><div class="storefront-mall-hero-shade"></div><div class="storefront-mall-hero-copy"><a href="malls.html">&larr; All malls</a><span>' + esc(locationCity(mall.location) || 'Mall directory') + '</span><h2>' + esc(mall.name) + '</h2><p>' + esc(mall.description || mall.location || 'Explore stores, products and local offers.') + '</p><div class="storefront-card-actions"><a href="products.html">Shop products</a><a href="walkthrough.html?mallId=' + encodeURIComponent(String(mall.id)) + '">Virtual walkthrough</a><a href="scan.html">Scan &amp; Go</a></div></div></div>' +
      '<section class="storefront-mall-section"><div class="storefront-section-heading"><div><span>Explore the mall</span><h3>Shop by category</h3></div></div><div class="storefront-category-grid"><a class="storefront-category-tile' + (!selectedCategory ? ' is-active' : '') + '" href="' + clearCategory + '"><span>All stores</span><small>' + allStores.length + ' stores</small></a>' + categoryNav + '</div></section>' +
      '<section class="storefront-mall-section"><div class="storefront-section-heading"><div><span>' + (selectedCategory ? esc(selectedCategory) : 'Mall directory') + '</span><h3>' + (selectedCategory ? 'Stores in this category' : 'Stores at this mall') + '</h3></div>' + (selectedCategory ? '<a href="' + clearCategory + '">Show all stores</a>' : '') + '</div><div class="storefront-mall-store-grid">' + storeCards + '</div></section>' +
      (mallProducts.length ? '<section class="storefront-mall-section"><div class="storefront-section-heading"><div><span>From mall stores</span><h3>Popular products</h3></div><a href="products.html">Browse all products</a></div><div class="product-grid storefront-mall-products">' + mallProducts.map(function (product) { return typeof productCard === 'function' ? productCard(product) : ''; }).join('') + '</div></section>' : '');
  }

  function renderDeals(data) {
    const source = currentData(data);
    const products = source.products && source.products.length ? source.products : ((data && data.products) || []);
    const list = byId('deals-list');
    const form = byId('deals-discovery-form');
    if (!list || !form) return;
    const search = byId('deals-search');
    const category = byId('deals-category-filter');
    const discount = byId('deals-discount-filter');
    const sort = byId('deals-sort-filter');
    const meta = byId('deals-result-count');
    const activeFilters = byId('deals-active-filters');
    const discounted = products.filter(function (product) { return Number(product.originalPrice || 0) > Number(product.price || 0); });
    const labelledDeals = products.filter(function (product) { return /deal|offer|sale|discount/i.test(String(product.badge || '')); });
    const base = discounted.length ? discounted : labelledDeals;
    const categories = Array.from(new Set(base.map(function (product) { return product.category; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b); });
    const params = new URLSearchParams(window.location.search);
    category.innerHTML = '<option value="">All categories</option>' + categories.map(function (name) { return '<option value="' + esc(name) + '">' + esc(name) + '</option>'; }).join('');
    search.value = params.get('dealSearch') || '';
    category.value = params.get('dealCategory') || '';
    discount.value = params.get('minDiscount') || '';
    sort.value = params.get('dealSort') || 'discount';
    function draw() {
      const query = search.value.trim().toLowerCase();
      const selectedCategory = category.value;
      const minimum = Number(discount.value || 0);
      let items = base.filter(function (product) {
        const term = [product.name, product.brand, product.category, product.storeName, product.mallName].join(' ').toLowerCase();
        const saved = Number(product.originalPrice || 0) > Number(product.price || 0) ? Math.round((Number(product.originalPrice) - Number(product.price)) * 100 / Number(product.originalPrice)) : 0;
        return (!query || term.includes(query)) && (!selectedCategory || product.category === selectedCategory) && saved >= minimum;
      });
      if (sort.value === 'price_asc') items.sort(function (a, b) { return Number(a.price || 0) - Number(b.price || 0); });
      else if (sort.value === 'price_desc') items.sort(function (a, b) { return Number(b.price || 0) - Number(a.price || 0); });
      else if (sort.value === 'rating') items.sort(function (a, b) { return Number(b.rating || 0) - Number(a.rating || 0); });
      else items.sort(function (a, b) {
        const da = Number(a.originalPrice || 0) > Number(a.price || 0) ? (Number(a.originalPrice) - Number(a.price)) / Number(a.originalPrice) : 0;
        const db = Number(b.originalPrice || 0) > Number(b.price || 0) ? (Number(b.originalPrice) - Number(b.price)) / Number(b.originalPrice) : 0;
        return db - da;
      });
      if (meta) meta.textContent = items.length + ' offer' + (items.length === 1 ? '' : 's');
      if (activeFilters) {
        const chips = [];
        if (search.value.trim()) chips.push(['search', 'Search: ' + search.value.trim()]);
        if (category.value) chips.push(['category', 'Category: ' + category.value]);
        if (minimum) chips.push(['discount', minimum + '% off or more']);
        activeFilters.innerHTML = chips.map(function (chip) { return '<button type="button" class="deals-filter-chip" data-remove-deal-filter="' + chip[0] + '">' + esc(chip[1]) + '<span aria-hidden="true">&times;</span></button>'; }).join('');
      }
      document.querySelectorAll('[data-deal-quick]').forEach(function (button) {
        button.classList.toggle('is-active', Number(button.getAttribute('data-deal-quick')) === minimum);
        button.setAttribute('aria-pressed', String(Number(button.getAttribute('data-deal-quick')) === minimum));
      });
      if (!items.length) {
        list.innerHTML = base.length
          ? emptyMarkup('No offers match those filters.', 'Try a broader search or lower the minimum discount.') + '<button type="button" class="storefront-clear-inline" data-clear-deals>Clear filters</button>'
          : emptyMarkup('No active deals yet.', 'Nearby stores have not listed discounted offers. Browse the full product catalog instead.') + '<a class="storefront-empty-link" href="products.html">Explore products</a>';
      } else {
        list.innerHTML = items.map(function (product) {
          const original = Number(product.originalPrice || 0);
          const price = Number(product.price || 0);
          const saved = original > price && original > 0 ? Math.round((original - price) * 100 / original) : 0;
          const rating = Number(product.rating || 0);
          const currentPrice = typeof money === 'function' ? money(price) : price.toLocaleString('en-IN');
          const originalPrice = typeof money === 'function' ? money(original) : original.toLocaleString('en-IN');
          const savedPrice = typeof money === 'function' ? money(original - price) : (original - price).toLocaleString('en-IN');
          return '<a class="storefront-deal-card" href="product.html?id=' + encodeURIComponent(String(product.id)) + '"><div class="storefront-deal-media"><img src="' + esc(product.image || 'assets/media/hero-mall.jpg') + '" alt="' + esc(product.name) + '" loading="lazy" decoding="async"><span class="storefront-discount">' + (saved ? saved + '% off' : 'Local offer') + '</span></div><div class="storefront-deal-copy"><span class="storefront-deal-meta">' + esc(product.brand || product.category || 'Nearby find') + '</span><h2>' + esc(product.name) + '</h2><div class="storefront-deal-card-meta"><span class="storefront-deal-store">' + esc(product.storeName || 'Local store') + '</span>' + (rating > 0 ? '<span class="storefront-deal-rating" aria-label="Rated ' + rating.toFixed(1) + ' out of 5">&#9733; ' + rating.toFixed(1) + '</span>' : '') + '</div><div class="storefront-deal-prices"><strong class="storefront-deal-price">' + currentPrice + '</strong>' + (original > price ? '<del>' + originalPrice + '</del>' : '') + '</div>' + (original > price ? '<span class="storefront-deal-saved">Save ' + savedPrice + '</span>' : '') + '<span class="storefront-deal-view">View offer <span aria-hidden="true">&rarr;</span></span></div></a>';
        }).join('');
      }
      updateQuery({ dealSearch: search.value.trim(), dealCategory: category.value, minDiscount: discount.value, dealSort: sort.value === 'discount' ? '' : sort.value }, ['search', 'category', 'price']);
    }
    form.addEventListener('submit', function (event) { event.preventDefault(); draw(); });
    form.addEventListener('click', function (event) {
      if (!event.target.closest('#clear-deal-filters')) return;
      search.value = '';
      category.value = '';
      discount.value = '';
      sort.value = 'discount';
      draw();
    });
    document.querySelectorAll('[data-deal-quick]').forEach(function (button) {
      button.addEventListener('click', function () {
        discount.value = button.getAttribute('data-deal-quick') === discount.value ? '' : button.getAttribute('data-deal-quick');
        draw();
      });
    });
    if (activeFilters) activeFilters.addEventListener('click', function (event) {
      const chip = event.target.closest('[data-remove-deal-filter]');
      if (!chip) return;
      if (chip.getAttribute('data-remove-deal-filter') === 'search') search.value = '';
      if (chip.getAttribute('data-remove-deal-filter') === 'category') category.value = '';
      if (chip.getAttribute('data-remove-deal-filter') === 'discount') discount.value = '';
      draw();
    });
    search.addEventListener('input', draw);
    [category, discount, sort].forEach(function (control) { control.addEventListener('change', draw); });
    list.addEventListener('click', function (event) {
      if (event.target.closest('[data-clear-deals]')) {
        search.value = '';
        category.value = '';
        discount.value = '';
        sort.value = 'discount';
        draw();
      }
    });
    draw();
  }

  function attachStoreActions(data) {
    const button = byId('store-fast-btn');
    if (!button || button.dataset.fastBound) return;
    button.dataset.fastBound = 'true';
    const storeId = new URLSearchParams(window.location.search).get('id') || '';
    const store = ((data && data.stores) || []).find(function (item) { return String(item.id) === String(storeId); });
    const backLink = document.querySelector('.storefront-page .mm-page-head > a');
    if (!store) { button.disabled = true; button.setAttribute('aria-disabled', 'true'); return; }
    const mallId = store.mallId || store.mall_id || '';
    if (backLink) {
      backLink.href = mallId ? 'mall.html?id=' + encodeURIComponent(String(mallId)) : 'autoshelf.html?view=stores';
      backLink.textContent = mallId ? 'Back to mall' : 'Browse stores';
    }
    button.addEventListener('click', function () {
      if (window.MM_FAST_SHOPPING && typeof window.MM_FAST_SHOPPING.startSession === 'function') window.MM_FAST_SHOPPING.startSession(store);
    });
  }

  window.MM_StorefrontRenderer = { renderMalls: renderMalls, renderMallDetail: renderMallDetail, renderDeals: renderDeals, attachStoreActions: attachStoreActions };
})();
