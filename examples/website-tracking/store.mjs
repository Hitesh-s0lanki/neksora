const products = [
  { id: 'morning-cup', name: 'The Morning Cup', category: 'home', subtitle: 'Stoneware · Oat', price: 24, tag: 'A DAILY RITUAL', description: 'A generous shape, a soft oat glaze, and a handle that feels right at home in your hand.' },
  { id: 'everyday-tote', name: 'The Everyday Tote', category: 'everyday', subtitle: 'Canvas · Natural', price: 38, tag: 'TAKE THE SLOW ROAD', description: 'An easy companion for market mornings, books, and everything the day brings along.' },
  { id: 'evening-lamp', name: 'The Evening Lamp', category: 'home', subtitle: 'Table lamp · Moss', price: 89, tag: 'SETTLE IN', description: 'A little pool of light for the end of the day. A simple silhouette in a quiet moss green.' },
];
const money = (value) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
const item = (p, quantity = 1) => ({ item_id: p.id, item_name: p.name, price: p.price, quantity });
const commerce = (name, value) => window.neksora('ecommerce', name, value);
const drawings = {
  'morning-cup': '<ellipse cx="200" cy="247" rx="100" ry="15" fill="#b7a68c" opacity=".24"/><path d="M251 133q73-18 62 55-7 39-57 34" fill="none" stroke="#c4b08f" stroke-width="23"/><path d="M253 139q51-11 43 46-6 24-38 23" fill="none" stroke="#e6d5b8" stroke-width="9"/><path d="M111 128h153l-8 96q-2 32-69 33-66-1-68-33Z" fill="url(#cup)"/><ellipse cx="187" cy="129" rx="77" ry="19" fill="#ddc9a7"/><ellipse cx="187" cy="130" rx="65" ry="12" fill="#8f7657"/><ellipse cx="187" cy="133" rx="62" ry="8" fill="#6b5038"/><path d="M132 151v61" stroke="#f8eedc" stroke-width="5" opacity=".45"/>',
  'everyday-tote': '<ellipse cx="200" cy="268" rx="110" ry="13" fill="#7c8266" opacity=".2"/><path d="M149 126v-27q0-74 57-74t57 74v27" fill="none" stroke="#bcae90" stroke-width="15"/><path d="M144 126v-27q0-69 56-69t56 69v27" fill="none" stroke="#ece1c9" stroke-width="11"/><path d="m109 110 169 2 19 151q-91 29-207-1Z" fill="url(#canvas)"/><path d="m121 121-16 132m159-132 17 134M105 256q80 23 178 0" stroke="#bbaa88" stroke-width="1.5" fill="none"/><path d="M136 110v51m119-50v52" stroke="#b9aa8d" stroke-width="10"/><text x="191" y="208" text-anchor="middle" fill="#667052" font-family="Georgia,serif" font-size="33">f&amp;f.</text>',
  'evening-lamp': '<ellipse cx="200" cy="270" rx="100" ry="13" fill="#74765f" opacity=".2"/><path d="M190 137h18v123h-18Z" fill="#4b5d41"/><path d="M139 257q61-32 120 0v13H139Z" fill="#4d6042"/><path d="M92 149q4-130 108-133 104 3 109 133Z" fill="url(#lamp)"/><ellipse cx="200" cy="149" rx="109" ry="14" fill="#354830"/><ellipse cx="200" cy="151" rx="91" ry="7" fill="#d5c8a3"/><path d="M258 159v66" stroke="#394a32" stroke-width="2"/><circle cx="258" cy="225" r="4" fill="#394a32"/>',
};
let artworkID = 0;
function art(p) {
  const prefix = `object-${artworkID++}-`;
  return `<svg viewBox="0 0 400 320" role="img" aria-label="${p.name}"><defs><linearGradient id="cup"><stop stop-color="#c6b08b"/><stop offset=".5" stop-color="#ecddc2"/><stop offset="1" stop-color="#cdb897"/></linearGradient><linearGradient id="canvas"><stop stop-color="#cfc0a2"/><stop offset=".5" stop-color="#eee4cd"/><stop offset="1" stop-color="#d0c0a0"/></linearGradient><linearGradient id="lamp"><stop stop-color="#3b5034"/><stop offset=".5" stop-color="#798569"/><stop offset="1" stop-color="#485c3c"/></linearGradient></defs>${drawings[p.id]}</svg>`.replaceAll('id="cup"', `id="${prefix}cup"`).replaceAll('id="canvas"', `id="${prefix}canvas"`).replaceAll('id="lamp"', `id="${prefix}lamp"`).replaceAll('url(#cup)', `url(#${prefix}cup)`).replaceAll('url(#canvas)', `url(#${prefix}canvas)`).replaceAll('url(#lamp)', `url(#${prefix}lamp)`);
}
let category = 'all';
let query = '';
const bag = new Map();
let checkoutStarted = false;
let toastTimer;
function toast(message) {
  document.getElementById('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { document.getElementById('toast').textContent = ''; }, 3000);
}
function renderProducts() {
  const visible = products.filter((p) => (category === 'all' || p.category === category) && `${p.name} ${p.subtitle}`.toLowerCase().includes(query.toLowerCase()));
  document.getElementById('products').innerHTML = visible.map((p) => `<article class="product"><button class="product-media" data-view="${p.id}" aria-label="View ${p.name}">${art(p)}<span class="product-tag">${p.tag}</span></button><div class="product-info"><div><button class="product-title" data-view="${p.id}">${p.name}</button><p>${p.subtitle}</p></div><span class="price">${money(p.price)}</span></div><button class="add-button" data-add="${p.id}">Add to bag <span aria-hidden="true">+</span></button></article>`).join('');
  document.getElementById('empty-results').hidden = visible.length > 0;
  if (visible.length) commerce('view_item_list', { item_list_id: category, item_list_name: 'The everyday collection', items: visible.map((p) => item(p)) });
}
function viewProduct(p) {
  document.getElementById('product-details').innerHTML = `<div class="detail-art">${art(p)}</div><p class="eyebrow">${p.subtitle}</p><h2 id="product-title">${p.name}</h2><p>${p.description}</p><p id="product-added" role="status"></p><button class="button primary" data-add="${p.id}">Add to bag <span>${money(p.price)} +</span></button>`;
  commerce('view_item', { currency: 'USD', value: p.price, items: [item(p)] });
  document.getElementById('product-dialog').showModal();
}
function addToBag(p) {
  bag.set(p.id, (bag.get(p.id) ?? 0) + 1);
  checkoutStarted = false;
  commerce('add_to_cart', { currency: 'USD', value: p.price, items: [item(p)] });
  document.getElementById('bag-count').textContent = [...bag.values()].reduce((a, b) => a + b, 0);
  toast(`${p.name} added to your bag.`);
  if (document.getElementById('product-dialog').open) document.getElementById('product-added').textContent = 'Added to your bag.';
  if (document.getElementById('bag-dialog').open) renderBag();
}
function bagItems() { return [...bag].map(([id, quantity]) => item(products.find((p) => p.id === id), quantity)); }
function bagValue() { return bagItems().reduce((sum, p) => sum + p.price * p.quantity, 0); }
function renderBag() {
  document.getElementById('bag-content').innerHTML = bag.size ? `${[...bag].map(([id, quantity]) => {
    const p = products.find((p) => p.id === id);
    return `<div class="bag-item"><div><p>${p.name}</p><small>${quantity} × ${money(p.price)}</small><br><button class="remove-item" data-remove="${id}">Remove</button></div><span>${money(p.price * quantity)}</span></div>`;
  }).join('')}<div class="bag-total"><span>Subtotal</span><strong>${money(bagValue())}</strong></div><button id="checkout" class="button primary">${checkoutStarted ? 'Place demo order' : 'Continue to checkout'} <span aria-hidden="true">↗</span></button><p class="bag-note">Sample checkout. No payment is collected and no real order is placed.</p>` : '<p>Your bag is taking a little breather.</p><p class="bag-note">Find something you love in the collection.</p><button class="button primary" id="continue-shopping">Explore the collection ↗</button>';
}
document.addEventListener('click', (event) => {
  const view = event.target.closest('[data-view]');
  const add = event.target.closest('[data-add]');
  const remove = event.target.closest('[data-remove]');
  if (view) viewProduct(products.find((p) => p.id === view.dataset.view));
  if (add) addToBag(products.find((p) => p.id === add.dataset.add));
  if (remove) {
    const p = products.find((p) => p.id === remove.dataset.remove);
    const quantity = bag.get(p.id);
    commerce('remove_from_cart', { currency: 'USD', value: p.price * quantity, items: [item(p, quantity)] });
    bag.delete(p.id); checkoutStarted = false;
    document.getElementById('bag-count').textContent = [...bag.values()].reduce((a, b) => a + b, 0);
    renderBag();
  }
  if (event.target.closest('.close-dialog')) event.target.closest('dialog').close();
  if (event.target.closest('#continue-shopping')) document.getElementById('bag-dialog').close();
  if (event.target.closest('#checkout')) {
    if (!checkoutStarted) {
      commerce('begin_checkout', { currency: 'USD', value: bagValue(), items: bagItems() });
      checkoutStarted = true; renderBag(); document.getElementById('checkout').focus();
    } else {
      const order = 'sample-' + crypto.randomUUID();
      commerce('purchase', { transaction_id: order, currency: 'USD', value: bagValue(), items: bagItems() });
      bag.clear(); checkoutStarted = false;
      document.getElementById('bag-count').textContent = '0';
      document.getElementById('bag-content').innerHTML = '<h3>A little something to look forward to.</h3><p>This was a sample order. No payment was taken.</p>';
      document.getElementById('order-status').textContent = 'Your demo order is complete.';
    }
  }
});
document.getElementById('open-bag').addEventListener('click', () => {
  document.getElementById('order-status').textContent = '';
  renderBag();
  if (bag.size) commerce('view_cart', { currency: 'USD', value: bagValue(), items: bagItems() });
  document.getElementById('bag-dialog').showModal();
});
document.querySelectorAll('[data-category]').forEach((button) => button.addEventListener('click', () => {
  category = button.dataset.category;
  document.querySelectorAll('[data-category]').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
  query = ''; document.getElementById('search').value = '';
  document.getElementById('search-status').textContent = '';
  document.title = (category === 'all' ? 'The collection' : category === 'home' ? 'For your home' : 'On the go') + ' — Form & Field';
  history.pushState({}, '', '/demo/collection/' + category);
  renderProducts();
}));
document.getElementById('store-search').addEventListener('submit', (event) => {
  event.preventDefault();
  query = document.getElementById('search').value.trim();
  category = 'all';
  document.querySelectorAll('[data-category]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.category === 'all')));
  document.title = 'Search the collection — Form & Field';
  history.pushState({}, '', '/demo/search?q=' + encodeURIComponent(query));
  document.getElementById('search-status').textContent = query ? `Showing results for “${query}”` : '';
  renderProducts();
});
document.getElementById('newsletter').addEventListener('submit', (event) => {
  event.preventDefault();
  window.neksora('track', 'newsletter_signup', { form_id: 'newsletter' });
  document.getElementById('newsletter-status').textContent = 'Thank you! This is a sample signup; nothing was sent.';
  event.target.reset();
});
function restoreCollection() {
  const url = new URL(location.href);
  const routeCategory = url.pathname.split('/').at(-1);
  category = ['all', 'home', 'everyday'].includes(routeCategory) ? routeCategory : 'all';
  query = url.pathname === '/demo/search' ? url.searchParams.get('q') ?? '' : '';
  document.getElementById('search').value = query;
  document.getElementById('search-status').textContent = query ? `Showing results for “${query}”` : '';
  document.querySelectorAll('[data-category]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.category === category)));
  renderProducts();
}
window.addEventListener('popstate', restoreCollection);
// Page views, sessions, scroll, engagement, form and search events come from
// the hosted SDK. Commerce events are wired to real storefront actions above.
restoreCollection();
