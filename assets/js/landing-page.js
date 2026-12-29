(() => {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});

  const menuButton = document.querySelector('.landing-menu-toggle');
  const menu = document.getElementById('landing-nav');
  menuButton?.addEventListener('click', () => {
    const isOpen = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!isOpen));
    menuButton.setAttribute('aria-label', isOpen ? 'Open navigation' : 'Close navigation');
    menu?.classList.toggle('is-open', !isOpen);
  });
  menu?.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => {
    menu.classList.remove('is-open');
    menuButton?.setAttribute('aria-expanded', 'false');
    menuButton?.setAttribute('aria-label', 'Open navigation');
  }));

  const stores = [
    {
      name: 'Raj Electronics', category: 'Electronics · Hyderabad', description: 'Browse products shared by this local store.',
      image: 'assets/media/store-banners/raj-electronics-desktop.webp', avatar: 'R', alt: 'Raj Electronics storefront preview'
    },
    {
      name: 'Trendy Threads', category: 'Fashion · Hyderabad', description: 'Discover styles listed by a neighborhood shop.',
      image: 'assets/media/store-banners/trendy-threads-desktop.webp', avatar: 'T', alt: 'Trendy Threads storefront preview'
    },
    {
      name: 'Balaji Super Bazaar', category: 'Grocery · Hyderabad', description: 'Explore everyday essentials from a local store.',
      image: 'assets/media/store-banners/balaji-super-bazaar-desktop.webp', avatar: 'B', alt: 'Balaji Super Bazaar storefront preview'
    }
  ];
  const showcase = document.getElementById('showcase-window');
  const image = document.getElementById('showcase-image');
  const name = document.getElementById('showcase-name');
  const category = document.getElementById('showcase-category');
  const description = document.getElementById('showcase-description');
  const avatar = document.getElementById('showcase-avatar');
  const dots = document.getElementById('showcase-dots');
  let activeStore = 0;
  let carouselTimer = 0;

  function paintStore(index) {
    if (!showcase || !image) return;
    activeStore = (index + stores.length) % stores.length;
    const store = stores[activeStore];
    showcase.classList.add('is-changing');
    const nextImage = new Image();
    nextImage.onload = () => {
      image.src = store.image;
      image.alt = store.alt;
      name.textContent = store.name;
      category.textContent = store.category;
      description.textContent = store.description;
      avatar.textContent = store.avatar;
      window.setTimeout(() => showcase.classList.remove('is-changing'), 90);
    };
    nextImage.onerror = () => showcase.classList.remove('is-changing');
    nextImage.src = store.image;
    dots?.querySelectorAll('.showcase-dot').forEach((dot, dotIndex) => {
      dot.setAttribute('aria-current', String(dotIndex === activeStore));
    });
  }

  if (dots) {
    stores.forEach((store, index) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'showcase-dot';
      dot.setAttribute('aria-label', `Show ${store.name}`);
      dot.setAttribute('aria-current', String(index === 0));
      dot.addEventListener('click', () => { paintStore(index); restartCarousel(); });
      dots.append(dot);
    });
  }
  function stopCarousel() { window.clearInterval(carouselTimer); carouselTimer = 0; }
  function restartCarousel() {
    stopCarousel();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return;
    carouselTimer = window.setInterval(() => paintStore(activeStore + 1), 5600);
  }
  document.querySelector('[data-showcase-prev]')?.addEventListener('click', () => { paintStore(activeStore - 1); restartCarousel(); });
  document.querySelector('[data-showcase-next]')?.addEventListener('click', () => { paintStore(activeStore + 1); restartCarousel(); });
  showcase?.addEventListener('mouseenter', stopCarousel);
  showcase?.addEventListener('mouseleave', restartCarousel);
  showcase?.addEventListener('focusin', stopCarousel);
  showcase?.addEventListener('focusout', restartCarousel);
  document.addEventListener('visibilitychange', () => document.hidden ? stopCarousel() : restartCarousel());
  restartCarousel();

  const video = document.getElementById('landing-video');
  const videoSource = video?.querySelector('source[data-src]');
  const videoToggle = document.querySelector('[data-video-toggle]');
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const shouldLoadVideo = window.matchMedia('(min-width: 761px)').matches && !reducedMotion && !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType);

  const loadVideo = () => {
    if (!video || !videoSource) return;
    if (!videoSource.src) {
      videoSource.src = videoSource.dataset.src;
      video.load();
    }
  };
  const showVideoState = (playing) => {
    if (!videoToggle) return;
    videoToggle.innerHTML = playing
      ? '<span aria-hidden="true">Ⅱ</span> Pause video'
      : '<span aria-hidden="true">▶</span> Play video';
    videoToggle.setAttribute('aria-pressed', String(!playing));
  };

  if (video && videoSource && !reducedMotion) {
    if (shouldLoadVideo) {
      loadVideo();
      video.play().then(() => showVideoState(true)).catch(() => showVideoState(false));
    } else {
      showVideoState(false);
    }
    videoToggle?.addEventListener('click', () => {
      if (video.paused) {
        loadVideo();
        video.play().then(() => showVideoState(true)).catch(() => showVideoState(false));
      } else {
        video.pause();
        showVideoState(false);
      }
    });
  } else {
    videoToggle?.remove();
  }
})();
