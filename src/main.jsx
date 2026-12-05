import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowUpRight, Flame, Plus, ReceiptText, ShoppingBag, TicketPercent, UserRound } from 'lucide-react';
import Customer from './Customer.jsx';
import Admin from './Admin.jsx';
import { CartDrawer, Tracking } from './Checkout.jsx';
import { api, discount, effectivePrice, money, portionText } from './shared.js';
import './styles.css';

const cartKey = 'lilou-grill-cart';

function readCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) || '{}');
    return Object.fromEntries(Object.entries(saved).filter(([, quantity]) =>
      Number.isInteger(quantity) && quantity > 0 && quantity <= 20));
  } catch {
    return {};
  }
}

function Brand() {
  return (
    <a className="brand" href="/" aria-label="Lilou Grill, accueil">
      <Flame aria-hidden="true" /><span>Lilou Grill</span>
    </a>
  );
}

function Header({ count, onCart, view, onSelect, shopping }) {
  return (
    <header className="site-header">
      <div className="layout header-inner">
        <Brand />
        <nav className="site-nav" aria-label="Navigation principale">
          <a href="/#menu" className={shopping && view === 'all' ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('all', true); } : undefined}>Le menu</a>
          <a href="/?vue=bons-plans#menu" className={shopping && view === 'deals' ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('deals', true); } : undefined}>
            Bons plans
          </a>
        </nav>
        <div className="header-actions">
          <a className="account-link" href="/mon-compte" aria-label="Mon compte">
            <UserRound size={18} aria-hidden="true" />
            <span>Mon compte</span>
          </a>
          <button className="header-cart" onClick={onCart} aria-label={`Panier, ${count} portion${count === 1 ? '' : 's'}`}>
          <ShoppingBag size={18} aria-hidden="true" />
          <span className="header-cart-label">Panier</span>
          <span className="cart-count">{count}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

function ProductImage({ product, eager = false }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [product.image]);
  return product.image && !imageFailed ? (
    <img src={product.image} alt="" width="512" height="512" loading={eager ? 'eager' : 'lazy'}
      onError={() => setImageFailed(true)} />
  ) : null;
}

function Price({ product }) {
  return (
    <div className="price-line">
      <strong>{money(effectivePrice(product))}</strong>
      {product.promoPrice != null && <del>{money(product.price)}</del>}
    </div>
  );
}

function ProductRow({ product, quantity, onAdd }) {
  const deal = product.available && product.promoPrice != null;
  return (
    <article className="product-row">
      <div className="product-photo">
        <ProductImage product={product} />
      </div>
      <div className="product-body">
        <h3>{product.name}</h3>
        <p>{product.description || portionText(product.portion)}</p>
        {product.description && <span className="portion">{portionText(product.portion)}</span>}
        {deal && <span className="deal-note">{discount(product)}</span>}
        {!product.available && <span className="portion">Indisponible</span>}
      </div>
      <div className="product-action">
        <Price product={product} />
        <button className="add-product" onClick={() => onAdd(product.id)}
          disabled={!product.available || quantity >= 20}
          aria-label={`Ajouter ${product.name} au panier`}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}

function Showcase({ onSelect }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-intro">
        <h1 id="hero-title">Le goût<br /><span>de la braise.</span></h1>
        <p>Poissons braisés, saucisses et brochettes grillées. Choisissez vos portions et payez au retrait.</p>
        <a className="hero-action" href="/#menu" onClick={(event) => { event.preventDefault(); onSelect('all', true); }}>
          Voir le menu <ArrowDown size={19} aria-hidden="true" />
        </a>
      </div>
      <div className="hero-photo"><img src="/images/hero-green-grill.webp" alt="Assiette de grillades" fetchPriority="high" /></div>
      <a className="hero-tile deals-tile" href="/?vue=bons-plans#menu" onClick={(event) => { event.preventDefault(); onSelect('deals', true); }}>
        <span className="tile-icons"><TicketPercent aria-hidden="true" /><ArrowUpRight aria-hidden="true" /></span>
        <span>Les bons plans</span>
      </a>
      <a className="hero-tile orders-tile" href="/mon-compte">
        <span className="tile-icons"><ReceiptText aria-hidden="true" /><ArrowUpRight aria-hidden="true" /></span>
        <span>Mes commandes</span>
      </a>
    </section>
  );
}

function Shop({ catalog, loadError, reload, view, onSelect, cart, onAdd }) {
  const allProducts = catalog?.products || [];
  const availableDeals = allProducts
    .filter((product) => product.available && product.promoPrice != null)
    .sort((a, b) => (1 - b.promoPrice / b.price) - (1 - a.promoPrice / a.price)
      || a.name.localeCompare(b.name, 'fr'));
  const products = view === 'deals' ? availableDeals : allProducts;

  return (
    <main id="contenu" className="layout shop">
      <Showcase onSelect={onSelect} />

      <section id="menu" className="menu-section" aria-labelledby="menu-title">
        <div className="menu-head">
          <div>
            <h2 id="menu-title">{view === 'deals' ? 'Les bons plans' : 'À la carte'}</h2>
            <p>{view === 'deals' ? 'Les plus fortes remises du moment.' : 'Portions individuelles, grillées à la commande.'}</p>
          </div>
          <div className="menu-filters" role="group" aria-label="Filtrer le menu">
            <button aria-pressed={view === 'all'} onClick={() => onSelect('all')}>Tout le menu</button>
            <button aria-pressed={view === 'deals'} onClick={() => onSelect('deals')}>Bons plans</button>
          </div>
        </div>
        {loadError ? (
          <div className="catalog-state" role="alert">
            Le menu est momentanément indisponible. <button onClick={reload}>Réessayer</button>
          </div>
        ) : !catalog ? (
          <div className="catalog-state" role="status">Chargement du menu…</div>
        ) : products.length === 0 ? (
          <div className="catalog-state">{view === 'deals' ? 'Aucune promotion en cours.' : 'Le menu est en cours de préparation.'}</div>
        ) : (
          <div className="product-list">
            {products.map((product) => <ProductRow key={product.id} product={product}
              quantity={cart[product.id] || 0} onAdd={onAdd} />)}
          </div>
        )}
        {catalog?.demo && <p className="demo-note">Catalogue de démonstration. Les photos sont des illustrations, les produits et les prix sont des exemples.</p>}
      </section>
    </main>
  );
}

function Footer({ address }) {
  return (
    <footer className="site-footer">
      <div className="layout footer-inner">
        <Brand />
        <span className="footer-location">{address || 'Retrait chez Lilou Grill'}</span>
        <a href="/equipe">Espace équipe</a>
      </div>
    </footer>
  );
}

function App() {
  const [path, setPath] = useState(window.location.pathname);
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('vue') === 'bons-plans' ? 'deals' : 'all');
  const [catalog, setCatalog] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [cart, setCart] = useState(readCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  function reload() {
    setLoadError(false);
    api('/api/catalog').then(setCatalog).catch(() => setLoadError(true));
  }

  useEffect(reload, []);
  useEffect(() => {
    try { localStorage.setItem(cartKey, JSON.stringify(cart)); } catch { /* Storage is optional. */ }
  }, [cart]);
  useEffect(() => {
    function onPopState() {
      setPath(window.location.pathname);
      setView(new URLSearchParams(window.location.search).get('vue') === 'bons-plans' ? 'deals' : 'all');
      setCartOpen(false);
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function selectView(next, jump = false) {
    setView(next);
    const target = next === 'deals' ? '/?vue=bons-plans#menu' : '/#menu';
    window.history.replaceState(null, '', target);
    if (jump) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.querySelector('#menu')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }

  function add(id) {
    const product = catalog.products.find((entry) => entry.id === id);
    if (!product?.available) return;
    setCart((current) => ({ ...current, [id]: Math.min((current[id] || 0) + 1, 20) }));
    setAnnouncement(`${product.name} ajouté au panier.`);
  }

  function ordered(order) {
    setCart({});
    setCartOpen(false);
    const location = `/suivi/${order.token}`;
    window.history.pushState(null, '', location);
    setPath(location);
    window.scrollTo({ top: 0 });
  }

  const token = path.match(/^\/suivi\/([A-Za-z0-9_-]+)\/?$/)?.[1];
  const team = path === '/equipe' || path === '/equipe/';
  const account = /^\/mon-compte\/?$/.test(path);
  const shopping = !team && !token && !account;
  const count = Object.values(cart).reduce((total, quantity) => total + quantity, 0);

  return (
    <>
      <a className="skip-link" href="#contenu">Aller au contenu</a>
      <Header count={count} onCart={() => setCartOpen(true)} view={view} onSelect={selectView} shopping={shopping} />
      {team ? <Admin /> : account ? <Customer /> : token ? <Tracking token={token} address={catalog?.address} /> : (
        <Shop catalog={catalog} loadError={loadError} reload={reload} view={view} onSelect={selectView} cart={cart} onAdd={add} />
      )}
      <Footer address={catalog?.address} />
      <CartDrawer open={cartOpen} onClose={() => setCartOpen(false)} cart={cart} setCart={setCart}
        products={catalog?.products || []}
        onCatalogChange={(products) => setCatalog((current) => current && ({ ...current, products }))}
        onOrdered={ordered} address={catalog?.address} />
      <span className="sr-only" role="status">{announcement}</span>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
