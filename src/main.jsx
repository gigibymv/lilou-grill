import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ArrowRight, MapPin, Minus, Plus, ShoppingBag, UserRound } from 'lucide-react';
import Customer from './Customer.jsx';
import Admin from './Admin.jsx';
import BrandMark from './BrandMark.jsx';
import CartCount from './CartCount.jsx';
import { CartDrawer, Tracking } from './Checkout.jsx';
import PickupContact from './PickupContact.jsx';
import { api, cartSummary, discount, effectivePrice, maxQuantity, money, portionText, portions } from './shared.js';
import './styles.css';
import './buttons.css';

const cartKey = 'lilou-grill-cart';
const motionKey = 'lilou-grill-reduced-motion';
const motionQuery = '(prefers-reduced-motion: reduce)';

function useSiteMotion() {
  const [optOut, setOptOut] = useState(() => {
    try { return localStorage.getItem(motionKey) === 'true'; } catch { return false; }
  });
  const [systemReduced, setSystemReduced] = useState(() => matchMedia(motionQuery).matches);
  const reducedMotion = systemReduced || optOut;

  useEffect(() => {
    const preference = matchMedia(motionQuery);
    const sync = () => setSystemReduced(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-reduced-motion', reducedMotion);
  }, [reducedMotion]);

  function toggle() {
    const next = !optOut;
    setOptOut(next);
    try { localStorage.setItem(motionKey, String(next)); } catch { /* The setting still applies to this page. */ }
  }

  return { reducedMotion, systemReduced, toggle };
}

function readCart() {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) || '{}');
    return Object.fromEntries(Object.entries(saved).filter(([, quantity]) =>
      Number.isInteger(quantity) && quantity > 0 && quantity <= maxQuantity));
  } catch {
    return {};
  }
}

function Brand({ reducedMotion }) {
  return (
    <a className="brand" href="/" aria-label="Lilou Grill, accueil">
      <BrandMark reducedMotion={reducedMotion} />
    </a>
  );
}

function Header({ count, onCart, cartButton, view, onSelect, shopping, account, reducedMotion }) {
  return (
    <header className="site-header">
      <div className="layout header-inner">
        <Brand reducedMotion={reducedMotion} />
        <nav className="site-nav" aria-label="Navigation principale">
          <a href="/#menu" className={shopping && view === 'all' ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('all', true); } : undefined}>Le menu</a>
          <a href="/?vue=bons-plans#menu" className={shopping && view === 'deals' ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('deals', true); } : undefined}>
            Bons plans
          </a>
        </nav>
        <div className="header-actions">
          <a className="account-link" href="/mon-compte" aria-label="Mon compte" aria-current={account ? 'page' : undefined}>
            <UserRound size={18} aria-hidden="true" />
            <span>Mon compte</span>
          </a>
          <button ref={cartButton} className="header-cart" type="button" onClick={onCart} aria-label={`Panier, ${portions(count)}`}>
            <ShoppingBag size={18} aria-hidden="true" />
            <span className="header-cart-label">Panier</span>
            <CartCount count={count} reducedMotion={reducedMotion} />
          </button>
        </div>
      </div>
    </header>
  );
}

function CartShortcut({ buttonRef, summary, onOpen, animate }) {
  const { count, total, hasUnavailable } = summary;
  const label = hasUnavailable ? 'Vérifier le panier' : 'Voir le panier';
  return (
    <button ref={buttonRef} className="cart-shortcut action-button action-button--paper" type="button" onClick={onOpen}
      aria-label={`${label}, ${portions(count)}, ${money(total)}`}>
      <span className="cart-shortcut-icon"><ShoppingBag size={19} aria-hidden="true" /></span>
      <span className="cart-shortcut-copy">
        <span>{label}</span>
        <span key={count} className={animate ? 'cart-value-change' : undefined}>{portions(count)}</span>
      </span>
      <strong key={total} className={animate ? 'cart-value-change' : undefined}>{money(total)}</strong>
      <ArrowRight className="cart-shortcut-arrow" size={17} aria-hidden="true" />
    </button>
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

function ProductRow({ product, quantity, onQuantity, animate, heading: Heading }) {
  const deal = product.available && product.promoPrice != null;
  const addButton = useRef(null);

  function subtract(event) {
    if (quantity === 1 && document.activeElement === event.currentTarget && !addButton.current.disabled) {
      addButton.current.focus({ preventScroll: true });
    }
    onQuantity(product.id, -1, event);
  }

  return (
    <article className={product.image ? 'product-row' : 'product-row product-row-no-photo'}>
      {product.image && <div className="product-photo"><ProductImage product={product} /></div>}
      <div className="product-body">
        <Heading>{product.name}</Heading>
        <p>{portionText(product.portion)}</p>
        {product.description && <p>{product.description}</p>}
        {deal && <span className="deal-note">{discount(product)}</span>}
        {!product.available && <span className="portion">Indisponible</span>}
      </div>
      <div className="product-action">
        <Price product={product} />
        <div className="product-quantity" data-selected={quantity > 0 || undefined} role="group"
          aria-label={`Quantité de ${product.name}`}>
          {quantity > 0 && (
            <>
              <button type="button" onClick={subtract} aria-label={`Retirer une portion de ${product.name}`}>
                <Minus size={17} aria-hidden="true" />
              </button>
              <span key={quantity} className={animate ? 'cart-value-change' : undefined}>{quantity}</span>
            </>
          )}
          <button className="action-button action-button--gold" type="button"
            ref={addButton} onClick={(event) => onQuantity(product.id, 1, event)}
            disabled={!product.available} aria-disabled={quantity >= maxQuantity || undefined}
            aria-label={`Ajouter ${product.name} au panier`}>
            <Plus size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}

const specialties = ['Poissons braisés', 'Brochettes', 'Saucisses', 'Poulet'];

function HeroSpecialties() {
  return (
    <div className="hero-specialties">
      <ul className="hero-specialties-list" role="list">
        {specialties.map((specialty) => <li key={specialty}><span>{specialty}</span></li>)}
        <li className="hero-specialties-repeat" aria-hidden="true"><span>{specialties[0]}</span></li>
      </ul>
    </div>
  );
}

function Showcase({ onSelect, address }) {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-intro">
        <div className="hero-copy">
          <h1 id="hero-title">Mes grillades exceptionnelles</h1>
          <HeroSpecialties />
        </div>
        <div className="hero-order">
          <a className="hero-action action-button action-button--gold" href="/#menu"
            onClick={(event) => { event.preventDefault(); onSelect('all', true); }}>
            Voir le menu <ArrowDown size={18} aria-hidden="true" />
          </a>
          {address && (
            <p className="hero-pickup">
              <MapPin size={16} aria-hidden="true" />
              <span>Retrait · {address}</span>
            </p>
          )}
        </div>
      </div>
      <div className="hero-photo">
        <img src="/images/hero-grillades-braisees.webp"
          srcSet="/images/hero-grillades-braisees-760.webp 760w, /images/hero-grillades-braisees.webp 1448w"
          sizes="(max-width: 680px) calc(100vw - 32px), (max-width: 1280px) 52vw, 650px"
          alt="Maquereau braisé et brochettes grillées"
          width="1448" height="1086" fetchPriority="high" />
      </div>
    </section>
  );
}

function ProductList({ products, cart, onQuantity, animatedId, heading = 'h3' }) {
  return (
    <div className="product-list">
      {products.map((product) => <ProductRow key={product.id} product={product}
        quantity={cart[product.id] || 0} onQuantity={onQuantity} animate={animatedId === product.id} heading={heading} />)}
    </div>
  );
}

function Shop({ catalog, loadError, reload, view, onSelect, cart, onQuantity, animatedId }) {
  const allProducts = catalog?.products || [];
  const availableDeals = allProducts
    .filter((product) => product.available && product.promoPrice != null)
    .sort((a, b) => (1 - b.promoPrice / b.price) - (1 - a.promoPrice / a.price)
      || a.name.localeCompare(b.name, 'fr'));
  const products = view === 'deals' ? availableDeals : allProducts;
  const dishes = view === 'deals' ? products : products.filter((product) => product.category !== 'side');
  const sides = view === 'deals' ? [] : products.filter((product) => product.category === 'side');

  return (
    <main id="contenu" className="layout shop">
      <Showcase onSelect={onSelect} address={catalog?.address} />

      <section id="menu" className="menu-section" aria-labelledby="menu-title">
        <div className="menu-head">
          <div>
            <h2 id="menu-title">{view === 'deals' ? 'Les bons plans' : 'À la carte'}</h2>
            {view === 'deals' && <p>Les plus fortes remises en premier.</p>}
          </div>
          <div className="menu-filters" role="group" aria-label="Filtrer le menu">
            <button type="button" aria-pressed={view === 'all'} onClick={() => onSelect('all')}>Tout le menu</button>
            <button type="button" aria-pressed={view === 'deals'} onClick={() => onSelect('deals')}>Bons plans</button>
            {sides.length > 0 && <a href="#accompagnements">Accompagnements <ArrowDown size={13} aria-hidden="true" /></a>}
          </div>
        </div>
        {loadError ? (
          <div className="catalog-state" role="alert">
            Le menu n’a pas pu s’afficher. <button className="action-button action-button--gold" type="button" onClick={reload}>Réessayer</button>
          </div>
        ) : !catalog ? (
          <div className="catalog-state" role="status">Chargement du menu…</div>
        ) : products.length === 0 ? (
          <div className="catalog-state">{view === 'deals' ? 'Aucune promotion en cours.' : 'Aucun plat au menu pour le moment.'}</div>
        ) : (
          <>
            {dishes.length > 0 && <ProductList products={dishes} cart={cart} onQuantity={onQuantity} animatedId={animatedId} />}
            {sides.length > 0 && (
              <section id="accompagnements" className="menu-sides" aria-labelledby="menu-sides-title">
                <h3 id="menu-sides-title">Accompagnements</h3>
                <ProductList products={sides} cart={cart} onQuantity={onQuantity} animatedId={animatedId} heading="h4" />
              </section>
            )}
          </>
        )}
      </section>
    </main>
  );
}

function Footer({ address, motion }) {
  return (
    <footer className="site-footer">
      <div className="layout footer-inner">
        <Brand reducedMotion={motion.reducedMotion} />
        <div className="footer-location">
          <div>{address || 'Retrait chez Lilou Grill'}</div>
          <PickupContact />
        </div>
        <div className="footer-links">
          <a href="/equipe">Espace équipe</a>
          {!motion.systemReduced && <button type="button" aria-pressed={motion.reducedMotion} onClick={motion.toggle}>
            Réduire les animations
          </button>}
        </div>
      </div>
    </footer>
  );
}

function App() {
  const motion = useSiteMotion();
  const [path, setPath] = useState(window.location.pathname);
  const [view, setView] = useState(() => new URLSearchParams(window.location.search).get('vue') === 'bons-plans' ? 'deals' : 'all');
  const [catalog, setCatalog] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [cart, setCart] = useState(readCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartActivity, setCartActivity] = useState(null);
  const cartButton = useRef(null);
  const cartOpener = useRef(null);
  const cartShortcut = useRef(null);
  const firstAdd = useRef(null);
  const count = Object.values(cart).reduce((total, quantity) => total + quantity, 0);

  function reload() {
    setLoadError(false);
    api('/api/catalog').then(setCatalog).catch(() => setLoadError(true));
  }

  useEffect(reload, []);
  useEffect(() => {
    try { localStorage.setItem(cartKey, JSON.stringify(cart)); } catch { /* Storage is optional. */ }
  }, [cart]);
  useLayoutEffect(() => {
    const control = firstAdd.current;
    firstAdd.current = null;
    if (!control?.isConnected || !cartShortcut.current) return;
    const item = control.getBoundingClientRect();
    const shortcut = cartShortcut.current.getBoundingClientRect();
    if (item.right > shortcut.left && item.left < shortcut.right && item.bottom > shortcut.top) {
      window.scrollBy({ top: Math.ceil(item.bottom - shortcut.top + 8) });
    }
  }, [count]);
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
      document.querySelector('#menu')?.scrollIntoView({ behavior: motion.reducedMotion ? 'auto' : 'smooth' });
    }
  }

  function changeQuantity(id, delta, event) {
    const product = catalog?.products.find((entry) => entry.id === id);
    if (!product || (delta > 0 && (!product.available || (cart[id] ?? 0) >= maxQuantity))) return;
    if (delta > 0 && count === 0) firstAdd.current = event.currentTarget;
    setCart((current) => {
      const next = { ...current };
      const quantity = Math.min(maxQuantity, (current[id] ?? 0) + delta);
      if (quantity > 0) next[id] = quantity;
      else delete next[id];
      return next;
    });
    setCartActivity({ id, name: product.name });
  }

  function openCart(event) {
    cartOpener.current = event.currentTarget;
    setCartActivity(null);
    setCartOpen(true);
  }

  function closeCart() {
    setCartActivity(null);
    setCartOpen(false);
  }

  function ordered(order) {
    setCart({});
    setCartActivity(null);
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
  const products = catalog?.products ?? [];
  const summary = cartSummary(cart, products);
  const animatedId = cartActivity?.id ?? null;
  const latestQuantity = cart[cartActivity?.id] ?? 0;
  const announcement = cartActivity && (latestQuantity
    ? `${cartActivity.name}, ${portions(latestQuantity)} dans le panier.`
    : `${cartActivity.name} retiré du panier.`);

  return (
    <>
      <a className="skip-link" href="#contenu">Aller au contenu</a>
      <Header count={count} onCart={openCart} cartButton={cartButton}
        view={view} onSelect={selectView} shopping={shopping} account={account} reducedMotion={motion.reducedMotion} />
      {team ? <Admin /> : account ? <Customer /> : token ? (
        <Tracking token={token} address={catalog?.address} reducedMotion={motion.reducedMotion} />
      ) : (
        <Shop catalog={catalog} loadError={loadError} reload={reload} view={view} onSelect={selectView}
          cart={cart} onQuantity={changeQuantity} animatedId={animatedId} />
      )}
      <Footer address={catalog?.address} motion={motion} />
      {shopping && catalog && count > 0 && (
        <CartShortcut buttonRef={cartShortcut} summary={summary} onOpen={openCart} animate={Boolean(animatedId)} />
      )}
      <CartDrawer open={cartOpen} onClose={closeCart} cart={cart} setCart={setCart}
        products={products} summary={summary} onQuantity={changeQuantity} announcement={announcement} animatedId={animatedId}
        opener={cartOpener} fallbackFocus={cartButton}
        onCatalogChange={(products) => setCatalog((current) => current && ({ ...current, products }))}
        onOrdered={ordered} address={catalog?.address} />
      <span className="sr-only" role="status">{!cartOpen && announcement}</span>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
