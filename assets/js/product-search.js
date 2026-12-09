(function () {
  'use strict';

  function get(id) { return document.getElementById(id); }
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function emptyFilters() {
    return { search: '', category: '', brands: [], minPrice: '', maxPrice: '', rating: 0, inStock: false };
  }
  function copyFilters(filters) {
    return { search: filters.search, category: filters.category, brands: filters.brands.slice(), minPrice: filters.minPrice, maxPrice: filters.maxPrice, rating: filters.rating, inStock: filters.inStock };
  }
  function normalizeBrand(product) {
    const brand = String(product.brand || product.brand_name || product.manufacturer || '').trim();
    return brand || 'Local brands';
  }
  function normalizeSearchText(value) {
    return String(value == null ? '' : value).toLocaleLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\b([a-z0-9]*[^s\s])s\b/g, '$1').replace(/\s+/g, ' ').trim();
  }
  function normalizeProduct(product) {
    const stockCount = Number(product.stockCount != null ? product.stockCount : (product.stock_qty != null ? product.stock_qty : (product.inStock ? 1 : 0)));
    return Object.assign({}, product, {
      brand: normalizeBrand(product),
      category: String(product.category || 'Other').trim(),
      price: Number(product.price || product.price_inr || 0),
      originalPrice: Number(product.originalPrice || product.original_price_inr || product.price || 0),
      rating: Number(product.rating || product.rating_avg || 0),
      stockCount: stockCount,
      inStock: stockCount > 0
    });
  }
  function readInitialFilters(params) {
    const filters = emptyFilters();
    filters.search = params.get('search') || '';
    filters.category = params.get('category') || '';
    filters.brands = params.getAll('brand').concat(params.get('brands') ? params.get('brands').split(',') : []).filter(Boolean);
    filters.minPrice = params.get('min') || '';
    filters.maxPrice = params.get('max') || '';
    if (!filters.minPrice && !filters.maxPrice && params.get('price')) {
      const parts = params.get('price').split('-');
      if (parts.length === 2) { filters.minPrice = parts[0] === '0' ? '' : parts[0]; filters.maxPrice = parts[1] === '999' ? '' : parts[1]; }
    }
    filters.rating = Number(params.get('rating') || 0);
    filters.inStock = params.get('stock') === '1' || params.get('inStock') === 'true';
    return filters;
  }

  window.MM_ProductSearchRenderer = async function (data) {
    const form = get('product-search-form');
    const list = get('products-list');
    const panel = get('product-filter-panel');
    const backdrop = get('product-filter-backdrop');
    if (!form || !list || !panel || !backdrop) return;
    const discoveryLayout = panel.parentElement;
    const discoveryHost = discoveryLayout.parentElement;

    const scopedData = typeof scoped === 'function' ? scoped(data) : data;
    const rawProducts = scopedData && Array.isArray(scopedData.products) && scopedData.products.length
      ? scopedData.products
      : ((data && Array.isArray(data.products)) ? data.products : []);
    const products = rawProducts.map(normalizeProduct);
    const categories = Array.from(new Set(products.map(function (p) { return p.category; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b); });
    const brands = Array.from(new Set(products.map(function (p) { return p.brand; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b); });
    const params = new URLSearchParams(window.location.search);
    let pendingFilters = readInitialFilters(params);
    let appliedFilters = copyFilters(pendingFilters);
    let sortMode = params.get('sort') || 'rec';
    if (sortMode === 'reco') sortMode = 'rec';
    const categoryControl = get('product-category-filter');
    const brandControl = get('product-brand-options');
    const minControl = get('product-min-price');
    const maxControl = get('product-max-price');
    const inStockControl = get('product-in-stock');
    const searchControl = get('product-search-input');
    const sortControl = get('product-sort-filter');
    const mobileQuery = window.matchMedia('(max-width: 767px)');

    categoryControl.innerHTML = '<option value="">All categories</option>' + categories.map(function (category) {
      return '<option value="' + escapeHtml(category) + '">' + escapeHtml(category) + '</option>';
    }).join('');
    brandControl.innerHTML = brands.length ? brands.map(function (brand) {
      return '<label class="product-brand-option"><input type="checkbox" value="' + escapeHtml(brand) + '" /><span>' + escapeHtml(brand) + '</span></label>';
    }).join('') : '<p class="product-filter-empty">Brand details are not available for these products.</p>';

    function syncControls(filters) {
      searchControl.value = filters.search;
      categoryControl.value = filters.category;
      minControl.value = filters.minPrice;
      maxControl.value = filters.maxPrice;
      inStockControl.checked = filters.inStock;
      Array.from(brandControl.querySelectorAll('input[type="checkbox"]')).forEach(function (checkbox) {
        checkbox.checked = filters.brands.includes(checkbox.value);
      });
      Array.from(document.querySelectorAll('input[name="product-rating-filter"]')).forEach(function (radio) {
        radio.checked = Number(radio.value) === Number(filters.rating);
      });
      sortControl.value = sortMode;
      updateAppliedCount();
    }
    function readFacetControls() {
      const selectedRating = document.querySelector('input[name="product-rating-filter"]:checked');
      return {
        search: pendingFilters.search,
        category: categoryControl.value,
        brands: Array.from(brandControl.querySelectorAll('input[type="checkbox"]:checked')).map(function (checkbox) { return checkbox.value; }),
        minPrice: minControl.value,
        maxPrice: maxControl.value,
        rating: selectedRating ? Number(selectedRating.value) : 0,
        inStock: inStockControl.checked
      };
    }
    function countFacetFilters(filters) {
      return (filters.category ? 1 : 0) + filters.brands.length + (filters.minPrice !== '' ? 1 : 0) + (filters.maxPrice !== '' ? 1 : 0) + (filters.rating ? 1 : 0) + (filters.inStock ? 1 : 0);
    }
    function updateAppliedCount() {
      const count = countFacetFilters(appliedFilters);
      const badge = get('filter-selection-count');
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    function matches(product, filters) {
      const query = normalizeSearchText(filters.search);
      if (query) {
        const haystack = normalizeSearchText([product.name, product.brand, product.category, product.storeName, product.mallName, product.badge].join(' '));
        if (!haystack.includes(query)) return false;
      }
      if (filters.category && product.category !== filters.category) return false;
      if (filters.brands.length && !filters.brands.includes(product.brand)) return false;
      if (filters.minPrice !== '' && product.price < Number(filters.minPrice)) return false;
      if (filters.maxPrice !== '' && product.price > Number(filters.maxPrice)) return false;
      if (filters.rating && product.rating < filters.rating) return false;
      if (filters.inStock && !product.inStock) return false;
      return true;
    }
    function filteredProducts(filters) {
      const result = products.filter(function (product) { return matches(product, filters); });
      if (sortMode === 'price_asc') result.sort(function (a, b) { return a.price - b.price; });
      else if (sortMode === 'price_desc') result.sort(function (a, b) { return b.price - a.price; });
      else if (sortMode === 'discount') result.sort(function (a, b) {
        const da = a.originalPrice > a.price ? (a.originalPrice - a.price) / a.originalPrice : 0;
        const db = b.originalPrice > b.price ? (b.originalPrice - b.price) / b.originalPrice : 0;
        return db - da;
      });
      else if (sortMode === 'rating_desc') result.sort(function (a, b) { return b.rating - a.rating; });
      else result.sort(function (a, b) { return (Number(b.inStock) - Number(a.inStock)) || (b.rating - a.rating); });
      return result;
    }
    function moneyLabel(value) {
      const number = Number(value);
      return Number.isFinite(number) ? String.fromCharCode(8377) + number.toLocaleString('en-IN', { maximumFractionDigits: 0 }) : String(value);
    }
    function updateUrl() {
      const next = new URLSearchParams(window.location.search);
      ['category', 'search', 'price', 'trust', 'min', 'max', 'rating', 'stock', 'inStock', 'brand', 'brands'].forEach(function (key) { next.delete(key); });
      if (appliedFilters.category) next.set('category', appliedFilters.category);
      if (appliedFilters.search) next.set('search', appliedFilters.search);
      if (appliedFilters.minPrice) next.set('min', appliedFilters.minPrice);
      if (appliedFilters.maxPrice) next.set('max', appliedFilters.maxPrice);
      if (appliedFilters.rating) next.set('rating', String(appliedFilters.rating));
      if (appliedFilters.inStock) next.set('stock', '1');
      appliedFilters.brands.forEach(function (brand) { next.append('brand', brand); });
      if (sortMode && sortMode !== 'rec') next.set('sort', sortMode); else next.delete('sort');
      const query = next.toString();
      window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : '') + window.location.hash);
    }
    function renderChips() {
      const host = get('active-filter-chips');
      const chips = [];
      if (appliedFilters.search) chips.push({ key: 'search', label: 'Search: ' + appliedFilters.search });
      if (appliedFilters.category) chips.push({ key: 'category', label: appliedFilters.category });
      appliedFilters.brands.forEach(function (brand) { chips.push({ key: 'brand', value: brand, label: brand }); });
      if (appliedFilters.minPrice) chips.push({ key: 'minPrice', label: 'From ' + moneyLabel(appliedFilters.minPrice) });
      if (appliedFilters.maxPrice) chips.push({ key: 'maxPrice', label: 'Up to ' + moneyLabel(appliedFilters.maxPrice) });
      if (appliedFilters.rating) chips.push({ key: 'rating', label: appliedFilters.rating + String.fromCharCode(9733) + ' & up' });
      if (appliedFilters.inStock) chips.push({ key: 'inStock', label: 'In stock' });
      if (!chips.length) { host.innerHTML = ''; host.hidden = true; return; }
      host.hidden = false;
      host.innerHTML = chips.map(function (chip) {
        return '<button type="button" class="active-filter-chip" data-remove-filter="' + chip.key + '"' + (chip.value ? ' data-filter-value="' + escapeHtml(chip.value) + '"' : '') + '>' + escapeHtml(chip.label) + '<span aria-hidden="true">&times;</span><span class="sr-only">Remove filter</span></button>';
      }).join('') + '<button type="button" class="active-filter-clear" data-clear-applied>Clear all</button>';
    }
    function draw(filters, liveCount) {
      const matching = filteredProducts(filters);
      const meta = get('products-meta');
      if (meta) meta.innerHTML = '<strong>' + matching.length + ' product' + (matching.length === 1 ? '' : 's') + '</strong><span> from nearby stores</span>';
      if (liveCount) {
        const resultCount = get('product-filter-result-count');
        if (resultCount) resultCount.textContent = String(matching.length);
      }
      if (!matching.length) {
        list.innerHTML = '<div class="product-empty-state"><span class="product-empty-icon">Search</span><h2>No matching products</h2><p>Try a different search or clear one of your filters.</p><button type="button" data-clear-applied>Clear filters</button></div>';
      } else if (typeof productCard === 'function') {
        list.innerHTML = matching.map(function (product) { return productCard(product); }).join('');
      } else {
        list.innerHTML = matching.map(function (product) { return '<a class="product-card-link" href="product.html?id=' + encodeURIComponent(product.id) + '"><img src="' + escapeHtml(product.image) + '" alt=""><b>' + escapeHtml(product.name) + '</b><span>' + moneyLabel(product.price) + '</span></a>'; }).join('');
      }
      renderChips();
      updateUrl();
      if (typeof renderRecentlyViewedRail === 'function') renderRecentlyViewedRail(products);
    }
    function updatePendingResultCount() {
      const resultCount = get('product-filter-result-count');
      if (resultCount) resultCount.textContent = String(filteredProducts(pendingFilters).length);
    }
    function clearFilterState(keepSearch) {
      const next = emptyFilters();
      if (keepSearch) next.search = pendingFilters.search;
      pendingFilters = next;
      syncControls(pendingFilters);
    }
    function closeDrawer(discard) {
      if (discard) { pendingFilters = copyFilters(appliedFilters); syncControls(pendingFilters); }
      panel.classList.remove('is-open');
      backdrop.classList.remove('is-visible');
      if (panel.parentElement === document.body) {
        discoveryLayout.insertBefore(panel, discoveryLayout.firstElementChild);
        discoveryHost.insertBefore(backdrop, discoveryLayout);
      }
      get('open-product-filters').setAttribute('aria-expanded', 'false');
      panel.setAttribute('aria-hidden', mobileQuery.matches ? 'true' : 'false');
      document.body.classList.remove('product-filters-open');
    }
    function openDrawer() {
      pendingFilters = copyFilters(appliedFilters);
      syncControls(pendingFilters);
      document.body.appendChild(backdrop);
      document.body.appendChild(panel);
      panel.classList.add('is-open');
      backdrop.classList.add('is-visible');
      get('open-product-filters').setAttribute('aria-expanded', 'true');
      panel.setAttribute('aria-hidden', 'false');
      document.body.classList.add('product-filters-open');
    }
    function updateFromControls(commit) {
      pendingFilters = readFacetControls();
      if (mobileQuery.matches) updatePendingResultCount();
      else if (commit) { appliedFilters = copyFilters(pendingFilters); draw(appliedFilters, false); }
    }
    function clearApplied() {
      appliedFilters = emptyFilters();
      pendingFilters = copyFilters(appliedFilters);
      syncControls(appliedFilters);
      draw(appliedFilters, false);
    }

    syncControls(pendingFilters);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      appliedFilters.search = searchControl.value.trim();
      pendingFilters.search = appliedFilters.search;
      draw(appliedFilters, false);
    });
    categoryControl.addEventListener('change', function () { updateFromControls(true); });
    brandControl.addEventListener('change', function () { updateFromControls(true); });
    panel.addEventListener('change', function (event) {
      if (event.target.matches('input[name="product-rating-filter"], #product-in-stock')) updateFromControls(true);
    });
    [minControl, maxControl].forEach(function (control) {
      control.addEventListener('input', function () { updateFromControls(false); });
      control.addEventListener('change', function () { updateFromControls(true); });
    });
    sortControl.addEventListener('change', function () { sortMode = sortControl.value; draw(appliedFilters, false); });
    get('open-product-filters').addEventListener('click', function () {
      if (mobileQuery.matches) openDrawer();
      else panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    get('close-product-filters').addEventListener('click', function () { closeDrawer(true); });
    get('product-filter-backdrop').addEventListener('click', function () { closeDrawer(true); });
    get('clear-pending-product-filters').addEventListener('click', function () { clearFilterState(true); updatePendingResultCount(); });
    get('apply-product-filters').addEventListener('click', function () {
      pendingFilters = readFacetControls();
      appliedFilters = copyFilters(pendingFilters);
      draw(appliedFilters, false);
      closeDrawer(false);
    });
    get('clear-all-product-filters').addEventListener('click', clearApplied);
    get('active-filter-chips').addEventListener('click', function (event) {
      const clear = event.target.closest('[data-clear-applied]');
      if (clear) { clearApplied(); return; }
      const chip = event.target.closest('[data-remove-filter]');
      if (!chip) return;
      const key = chip.getAttribute('data-remove-filter');
      if (key === 'brand') appliedFilters.brands = appliedFilters.brands.filter(function (brand) { return brand !== chip.getAttribute('data-filter-value'); });
      else if (key === 'search') appliedFilters.search = '';
      else if (key === 'category') appliedFilters.category = '';
      else if (key === 'minPrice' || key === 'maxPrice') appliedFilters[key] = '';
      else if (key === 'rating') appliedFilters.rating = 0;
      else if (key === 'inStock') appliedFilters.inStock = false;
      pendingFilters = copyFilters(appliedFilters);
      syncControls(appliedFilters);
      draw(appliedFilters, false);
    });
    list.addEventListener('click', function (event) {
      if (event.target.closest('[data-clear-applied]')) clearApplied();
    });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape' && panel.classList.contains('is-open')) closeDrawer(true); });
    mobileQuery.addEventListener('change', function (event) {
      if (!event.matches) closeDrawer(true);
      panel.setAttribute('aria-hidden', event.matches ? 'true' : 'false');
    });
    panel.setAttribute('aria-hidden', mobileQuery.matches ? 'true' : 'false');
    draw(appliedFilters, false);
  };
})();
