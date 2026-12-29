(() => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});

  const menuButton = document.querySelector('.landing-menu-toggle');
  const menu = document.getElementById('landing-nav');
  const closeMenu = () => {
    menu?.classList.remove('is-open');
    menuButton?.setAttribute('aria-expanded', 'false');
    menuButton?.setAttribute('aria-label', 'Open navigation');
  };
  menuButton?.addEventListener('click', () => {
    const open = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!open));
    menuButton.setAttribute('aria-label', open ? 'Open navigation' : 'Close navigation');
    menu?.classList.toggle('is-open', !open);
  });
  menu?.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
  document.addEventListener('click', (event) => {
    if (menuButton && menu && !menuButton.contains(event.target) && !menu.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });

  const isSignedIn = () => {
    try {
      return Boolean(window.MM_API?.token?.());
    } catch {
      return false;
    }
  };

  // If the user is already signed in, send signin.html?next=... links straight to their target.
  document.querySelectorAll('a[href^="signin.html?"]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (!isSignedIn()) return;
      try {
        const url = new URL(link.getAttribute('href'), window.location.href);
        const next = url.searchParams.get('next');
        if (next) {
          event.preventDefault();
          window.location.href = next;
        }
      } catch {}
    });
  });

  // Gate the landing search form behind sign-in when the user is not authenticated.
  const searchForm = document.querySelector('.reference-search');
  searchForm?.addEventListener('submit', (event) => {
    if (isSignedIn()) return;
    event.preventDefault();
    const input = searchForm.querySelector('input[name="search"]');
    const query = String(input?.value || '').trim();
    const target = query ? `products.html?search=${encodeURIComponent(query)}` : 'products.html';
    window.location.href = `signin.html?next=${encodeURIComponent(target)}`;
  });

  const ring = document.getElementById('reference-ring');
  if (!ring) return;

  const cardsData = [
    { image: 'assets/media/products/samsung-qled-tv.webp', category: 'Electronics', title: 'Find tech nearby', store: 'Raj Electronics', position: 'center' },
    { image: 'assets/media/store-banners/trendy-threads-desktop.webp', category: 'Fashion', title: 'New local styles', store: 'Trendy Threads', position: 'center' },
    { image: 'assets/media/store-banners/balaji-super-bazaar-desktop.webp', category: 'Everyday needs', title: 'Shop close to home', store: 'Balaji Super Bazaar', position: 'center' },
    { image: 'assets/media/store-banners/raj-electronics-desktop.webp', category: 'Local stores', title: 'Browse your options', store: 'MallMaze storefronts', position: 'right center' },
    { image: 'assets/media/mallmaze-hero-street-night.webp', category: 'Around you', title: 'Discover what is near', store: 'Local shopping, connected', position: 'center' },
    { image: 'assets/media/store-banners/trendy-threads-desktop.webp', category: 'Clothing', title: 'Explore your style', store: 'Stores around you', position: 'left center' },
    { image: 'assets/media/products/samsung-qled-tv.webp', category: 'Compare locally', title: 'See nearby choices', store: 'Products from local stores', position: 'right center' },
    { image: 'assets/media/store-banners/balaji-super-bazaar-desktop.webp', category: 'Grocery', title: 'Everyday, made easier', store: 'Nearby neighborhood shops', position: 'left center' },
    { image: 'assets/media/mallmaze-hero-street-day.webp', category: 'MallMaze', title: 'Your neighborhood', store: 'One place to explore', position: 'center' },
    { image: 'assets/media/store-banners/raj-electronics-desktop.webp', category: 'Electronics', title: 'A store page of your own', store: 'Discover local shops', position: 'center' },
    { image: 'assets/media/store-banners/trendy-threads-desktop.webp', category: 'Reserve & try', title: 'Shop how you prefer', store: 'When a store offers it', position: 'right center' },
    { image: 'assets/media/store-banners/balaji-super-bazaar-desktop.webp', category: 'Local discovery', title: 'Good finds are closer', store: 'Explore MallMaze', position: 'center' }
  ];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cardCount = 30;
  const cards = [];
  for (let index = 0; index < cardCount; index += 1) {
    const data = cardsData[index % cardsData.length];
    const card = document.createElement('article');
    card.className = 'reference-card';
    const image = document.createElement('img');
    image.src = data.image;
    image.alt = '';
    image.decoding = 'async';
    image.style.objectPosition = data.position;
    const copy = document.createElement('span');
    copy.className = 'reference-card-copy';
    const category = document.createElement('small');
    category.textContent = data.category;
    const title = document.createElement('strong');
    title.textContent = data.title;
    const store = document.createElement('span');
    store.textContent = data.store;
    copy.append(category, title, store);
    card.append(image, copy);
    ring.append(card);
    cards.push(card);
  }

  const config = { step: 360 / cardCount, cutoff: 66, speed: 1.9 };
  let phase = -2;
  let frame = 0;
  let lastTime = 0;
  let visible = true;
  let inView = true;
  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  function placeCards() {
    const width = window.innerWidth;
    const radius = isMobile() ? Math.max(145, Math.min(205, width * 0.52)) : Math.min(880, Math.max(520, width * 0.66));
    cards.forEach((card, index) => {
      const angle = ((index * config.step + phase) % 360 + 540) % 360 - 180;
      if (Math.abs(angle) > config.cutoff) {
        card.style.visibility = 'hidden';
        return;
      }
      card.style.visibility = 'visible';
      const radians = angle * Math.PI / 180;
      const cosine = Math.cos(radians);
      card.style.transform = `translate3d(${(radius * Math.sin(radians)).toFixed(2)}px, 0, ${(radius * (1 - cosine)).toFixed(2)}px) rotateY(${-angle.toFixed(3)}deg)`;
      card.style.filter = `brightness(${(0.84 + 0.42 * (1 / cosine - 1)).toFixed(3)})`;
    });
  }
  function tick(time) {
    frame = 0;
    if (!lastTime) lastTime = time;
    const delta = Math.min((time - lastTime) / 1000, .1);
    lastTime = time;
    if (!reducedMotion.matches && visible && inView) phase -= config.speed * delta;
    placeCards();
    if (!reducedMotion.matches && visible && inView) frame = window.requestAnimationFrame(tick);
  }
  function start() {
    if (frame || reducedMotion.matches || !visible || !inView) return;
    lastTime = 0;
    frame = window.requestAnimationFrame(tick);
  }
  function stop() {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    lastTime = 0;
  }
  function refreshMotion() {
    if (reducedMotion.matches || !visible || !inView) stop();
    placeCards();
    start();
  }
  const observer = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => {
        inView = entries[0]?.isIntersecting ?? true;
        refreshMotion();
      }, { threshold: 0 })
    : null;
  observer?.observe(ring);
  document.addEventListener('visibilitychange', () => {
    visible = !document.hidden;
    refreshMotion();
  });
  reducedMotion.addEventListener?.('change', refreshMotion);
  window.addEventListener('resize', placeCards, { passive: true });
  placeCards();
  start();
})();
