(function () {
  const file = location.pathname.split('/').pop().toLowerCase();
  const params = new URLSearchParams(location.search);
  const isCustomerOrders = file === 'orders.html' && params.get('view') === 'customer';
  const links = [
    ['orders.html?view=customer', 'My Orders', isCustomerOrders],
    ['wishlist.html', 'Wishlist', file === 'wishlist.html'],
    ['reservations.html', 'Reservations', file === 'reservations.html'],
    ['notifications.html', 'Updates', file === 'notifications.html'],
    ['signin.html', 'Account & Security', file === 'signin.html' || file === 'login.html']
  ];
  const nav = document.createElement('nav');
  nav.className = 'mm-account-nav';
  nav.setAttribute('aria-label', 'Your MallMaze account');
  nav.innerHTML = `
    <div class="mm-account-nav-copy"><strong>Your account</strong><span>Orders, saves and profile settings</span></div>
    <div class="mm-account-nav-links">${links.map(([href, label, active]) => `
      <a class="mm-account-nav-link" href="${href}"${active ? ' aria-current="page"' : ''}>${label}</a>
    `).join('')}</div>
  `;

  const mount = () => {
    const shopperShell = document.getElementById('mm-shopper-orders-shell');
    const main = isCustomerOrders && shopperShell
      ? shopperShell.querySelector('main')
      : document.querySelector('main');
    if (!main || main.querySelector('.mm-account-nav')) return;
    document.body.classList.add('mm-account-page');
    if (file === 'signin.html' || file === 'login.html') {
      document.body.classList.add('mm-account-login-page');
      main.classList.add('mm-account-center-main');
      main.insertBefore(nav, main.firstChild);
      return;
    }
    if (file === 'reservations.html') {
      main.classList.add('mm-account-page');
      main.insertBefore(nav, main.firstChild);
      return;
    }
    const header = main.querySelector('.mm-page-head, header');
    if (header) header.insertAdjacentElement('afterend', nav);
    else main.insertBefore(nav, main.firstChild);
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
