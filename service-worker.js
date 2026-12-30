const CACHE = 'mallmaze-static-v95';

const ASSETS = [
  '/',
  '/index.html',
  '/shop.html',
  '/signin.html',
  '/manifest.webmanifest',
  '/assets/media/mallmaze-app-icon-180.png',
  '/assets/media/mallmaze-app-icon-192.png',
  '/assets/media/mallmaze-app-icon-512.png',
  '/reservations.html',
  '/visit-requests.html',
  '/malls.html',
  '/mall.html',
  '/products.html',
  '/deals.html',
  '/product.html',
  '/compare.html',
  '/register-store.html',
  '/dashboard.html',
  '/autoshelf.html',
  '/autoshelf.html?view=stores',
  '/autoshelf.html?view=create',
  '/store.html',
  '/cart.html',
  '/orders.html',
  '/order.html',
  '/checkout-success.html',
  '/notifications.html',
  '/support.html',
  '/scan.html',
  '/scan-receipt.html',
  '/verify-receipt.html',
  '/sw-reset.html',
  '/offline.html',
  '/assets/js/main.js?v=microinteractions-20261230-1',
  '/assets/js/store-register.js?v=store-verification-micro-20261230-2',
  '/assets/css/store-register.css?v=maps-location-20261229-1',
  '/assets/js/maps-integration.js?v=maps-location-20261229-1',
  '/assets/js/geolocation.js?v=maps-location-20261229-1',
  '/assets/js/store-page.js?v=account-cart-registration-20261230-1',
  '/assets/js/qc-enhancements.js?v=account-cart-registration-20261230-1',
  '/assets/js/store-visit-requests.js?v=readyvisit-20261229-1',
  '/assets/js/product-reviews.js?v=reviews-20261228-1',
  '/assets/css/product-reviews.css?v=reviews-20261228-1',
  '/assets/js/home-video-guard.js?v=video-guard-20261210-1',
  '/assets/js/marketplace.js?v=marketplace-20261210-1',
  '/assets/css/compare-ux.css?v=compare-20261210-1',
  '/assets/css/tokens.css?v=ux-20261209-2',
  '/assets/css/qc-ui.css?v=qc-20261227-17',
  '/assets/css/shopper-experience.css?v=ux-account-20261228-1',
  '/assets/css/shop-ux.css?v=marketplace-20261209-4',
  '/assets/js/product-search.js?v=marketplace-20261209-3',
  '/assets/js/storefront-pages.js?v=marketplace-20261209-2',
  '/assets/js/storefront-pages.js?v=marketplace-20261209-3',
  '/assets/css/storefront-ux.css?v=marketplace-20261209-2',
  '/assets/css/storefront-ux.css?v=marketplace-20261209-3',
  '/assets/css/home-refresh.css?v=marketplace-20261210-2',
  '/assets/css/store-directory.css?v=maps-location-20261229-1',
  '/data/product-search-samples.json',
  '/assets/js/qr.js',
  '/assets/js/runtime-guard.js',
  '/assets/js/config.js',
  '/assets/js/api-client.js?v=product-photo-studio-20261219-2',
  '/assets/js/api-client.js?v=reviews-20261228-1',
  '/assets/js/api-client.js?v=readyvisit-20261229-1',
  '/assets/js/api-client.js?v=api-place-pin-20261230-2',
  '/assets/js/product-camera-studio.js?v=product-photo-studio-20261228-1',
  '/assets/css/product-camera-studio.css?v=product-photo-studio-20261220-2',
  '/assets/js/auth-guard.js?v=store-access-20261214-1',
  '/assets/js/admin-stores.js?v=admin-hold-confirm-20261230-2',
  '/assets/js/merchant-workspace.js?v=merchant-workspace-20261213-2',
  '/assets/js/merchant-portal-ui.js?v=merchant-pos-20261213-3',
  '/assets/js/store-portal-nav.js?v=merchant-nav-20261219-1',
  '/assets/css/merchant-workspace.css?v=merchant-nav-20261219-1',
  '/assets/css/merchant-portal-ui.css?v=merchant-nav-20261219-1',
  '/assets/css/tailwind.css',
  '/assets/css/styles.css?v=microinteractions-20261230-2',
  '/assets/css/react-styles.css?v=marketplace-20261227-1',
  '/assets/css/commerce-premium.css?v=account-menu-20261228-1',
  '/assets/css/account-center.css?v=account-center-20261228-2',
  '/assets/js/account-center.js?v=account-center-20261228-1',
  '/assets/css/reservations-ux.css?v=reservations-ux-20261228-4',
  '/assets/css/readyvisit.css?v=readyvisit-20261229-1',
  '/assets/css/landing-page.css?v=landing-20261229-2',
  '/assets/css/landing-reference-hero.css?v=landing-20261229-1',
  '/assets/css/signin-page.css?v=signin-20261229-1',
  '/assets/js/landing-page.js?v=landing-20261229-2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.allSettled(ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => (k === CACHE ? null : caches.delete(k)))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isSameOrigin = url.origin === self.location.origin;
  if (isSameOrigin && url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(new Request(req, { cache: 'no-store' })));
    return;
  }
  const shouldPreferNetwork = req.mode === 'navigate' || (isSameOrigin && ['script', 'style'].includes(req.destination));

  if (shouldPreferNetwork) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          if (isSameOrigin) caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached) return cached;
          if (req.mode === 'navigate') {
            const offline = await caches.match('/offline.html');
            if (offline) return offline;
          }
          throw new Error('Network request failed and no cache entry exists.');
        })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          const copy = res.clone();
          // Only cache same-origin GETs to avoid caching opaque cross-origin responses.
          if (isSameOrigin) caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(async () => {
          // Offline fallback for navigations
          if (req.mode === 'navigate') {
            const offline = await caches.match('/offline.html');
            if (offline) return offline;
          }
          return cached;
        });
    })
  );
});
