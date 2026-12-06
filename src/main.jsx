import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, MapPin, Minus, Plus, ShoppingBag, UserRound } from 'lucide-react';
import Customer from './Customer.jsx';
import Admin from './Admin.jsx';
import BrandMark from './BrandMark.jsx';
import CartCount from './CartCount.jsx';
import { CartDrawer, Tracking } from './Checkout.jsx';
import PickupContact from './PickupContact.jsx';
import { api, cartSummary, catalogLabelKey, discount, effectivePrice, maxQuantity, money, portionText, portions, uniqueCatalogLabels } from './shared.js';
import './styles.css';
import './buttons.css';
import './menu-canopy.css';

const cartKey = 'lilou-grill-cart';
const motionQuery = '(prefers-reduced-motion: reduce)';
const menuCategories = [
  { id: 'dishes', label: 'Plats', slug: '' },
  { id: 'deals', label: 'Bons plans', slug: 'bons-plans' },
  { id: 'sides', label: 'Accompagnements', slug: 'accompagnements' },
];
const customCategoryPrefix = 'category:';

function readMenuCategory() {
  if (window.location.pathname === '/' && window.location.hash === '#accompagnements') return 'sides';
  const params = new URLSearchParams(window.location.search);
  const category = catalogLabelKey(params.get('categorie') || '');
  if (category) return customCategoryPrefix + category;
  const query = params.get('vue');
  return menuCategories.find(({ slug }) => slug === query)?.id ?? 'dishes';
}

function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia(motionQuery).matches);

  useEffect(() => {
    const preference = matchMedia(motionQuery);
    const sync = () => setReducedMotion(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, []);

  return reducedMotion;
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
          <a href="/#menu" className={shopping && view !== 'deals' ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('dishes', true); } : undefined}>Le menu</a>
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
          <button ref={cartButton} className="header-cart" type="button" onClick={onCart} aria-haspopup="dialog"
            aria-label={`Panier, ${portions(count)}`}>
            <ShoppingBag size={18} aria-hidden="true" />
            <span className="header-cart-label">Panier</span>
            <CartCount count={count} reducedMotion={reducedMotion} />
          </button>
        </div>
      </div>
    </header>
  );
}

function CartShortcut({ buttonRef, count, hasUnavailable, onOpen, reducedMotion }) {
  const label = hasUnavailable ? 'Vérifier le panier' : 'Voir le panier';
  return (
    <button ref={buttonRef} className="cart-shortcut action-button" type="button" onClick={onOpen}
      aria-haspopup="dialog" aria-label={`${label}, ${portions(count)}`}>
      <ShoppingBag size={24} aria-hidden="true" />
      <CartCount count={count} reducedMotion={reducedMotion} />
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
      {product.promoPrice != null && (
        <div className="price-promotion">
          <del>{money(product.price)}</del>
          {product.available && <span className="deal-note">{discount(product)}</span>}
        </div>
      )}
    </div>
  );
}

function ProductAction({ product, quantity, onQuantity, animate, option = '' }) {
  const addButton = useRef(null);

  function subtract(event) {
    if (quantity === 1 && document.activeElement === event.currentTarget && !addButton.current.disabled) {
      addButton.current.focus({ preventScroll: true });
    }
    onQuantity(product.id, -1, event);
  }

  const label = option || product.name;
  return (
    <div className="product-action">
      <Price product={product} />
      <div className="product-quantity" data-selected={quantity > 0 || undefined} role="group"
        aria-label={`Quantité de ${label}`}>
        {quantity > 0 && (
          <>
            <button type="button" onClick={subtract} aria-label={`Retirer une portion de ${label}`}>
              <Minus size={17} aria-hidden="true" />
            </button>
            <span key={quantity} className={animate ? 'cart-value-change' : undefined}>{quantity}</span>
          </>
        )}
        <button className="action-button" type="button"
          ref={addButton} onClick={(event) => onQuantity(product.id, 1, event)}
          disabled={!product.available} aria-disabled={quantity >= maxQuantity || undefined}
          aria-label={`Ajouter ${label} au panier`}>
          <Plus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function ProductRow({ product, grouped, ...controls }) {
  const Heading = grouped ? 'h4' : 'h3';
  return (
    <article className={product.image ? 'product-row' : 'product-row product-row-no-photo'}>
      {product.image && <div className="product-photo"><ProductImage product={product} /></div>}
      <div className="product-body">
        <Heading>{product.name}</Heading>
        <p>{portionText(product.portion)}</p>
        {product.description && <p>{product.description}</p>}
        {!product.available && <span className="portion">Indisponible</span>}
      </div>
      <ProductAction product={product} {...controls} />
    </article>
  );
}

const specialties = ['Poisson braisé', 'Brochette de bœuf', 'Saucisse', 'Poulet'];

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
          <h1 id="hero-title">Le vrai goût de la braise</h1>
          <HeroSpecialties />
        </div>
        <div className="hero-order">
          <a className="hero-action action-button" href="/#menu"
            onClick={(event) => { event.preventDefault(); onSelect('dishes', true); }}>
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
          alt="Maquereau braisé et brochettes de bœuf"
          width="1448" height="1086" fetchPriority="high" />
      </div>
    </section>
  );
}

function VariantGroup({ name, products, cart, onQuantity, animatedId }) {
  const photo = products.find((product) => product.image);
  const namesDiffer = products.some((product) => product.name !== products[0].name);
  const commonPortion = products.every((product) => product.portion === products[0].portion)
    ? portionText(products[0].portion)
    : '';
  const commonDescription = products.every((product) => product.description === products[0].description)
    ? products[0].description : '';
  const sorted = [...products].sort((a, b) => effectivePrice(a) - effectivePrice(b));
  return (
    <article className="product-group">
      <header className="product-group-heading">
        {photo && <div className="product-group-photo"><ProductImage product={photo} /></div>}
        <div>
          <h4>{name}</h4>
          {commonPortion && <p>{commonPortion}</p>}
          {commonDescription && <p>{commonDescription}</p>}
        </div>
      </header>
      <ul className="product-options">
        {sorted.map((product) => (
          <li key={product.id}>
            {(namesDiffer || !commonPortion || (product.description && !commonDescription) || !product.available) && (
              <div className="product-option-details">
                {namesDiffer && <strong>{product.name}</strong>}
                {!commonPortion && <span>{portionText(product.portion)}</span>}
                {product.description && !commonDescription && <span>{product.description}</span>}
                {!product.available && <span>Indisponible en ligne</span>}
              </div>
            )}
            <ProductAction product={product} quantity={cart[product.id] || 0} onQuantity={onQuantity}
              animate={animatedId === product.id}
              option={`${product.name}${commonPortion ? '' : `, ${portionText(product.portion)},`} à ${money(effectivePrice(product))}`} />
          </li>
        ))}
      </ul>
    </article>
  );
}

function groupProducts(products, getName) {
  const groups = new Map();
  for (const product of products) {
    const name = getName(product);
    const key = catalogLabelKey(name);
    if (!groups.has(key)) groups.set(key, { name, products: [] });
    groups.get(key).products.push(product);
  }
  return [...groups.values()];
}

function ProductList({ products, cart, onQuantity, animatedId, grouped = false }) {
  const entries = grouped
    ? groupProducts(products, (product) => product.subcategory || '').flatMap((group) =>
      group.name ? [group] : group.products.map((product) => ({ product })))
    : products.map((product) => ({ product }));
  return (
    <div className="product-list">
      {entries.map(({ product, name, products: options }) => product ? (
        <ProductRow key={product.id} product={product} grouped={grouped}
          quantity={cart[product.id] || 0} onQuantity={onQuantity} animate={animatedId === product.id} />
      ) : (
        <VariantGroup key={`group-${name}`} name={name} products={options} cart={cart} onQuantity={onQuantity} animatedId={animatedId} />
      ))}
    </div>
  );
}

function Shop({ catalog, loadError, reload, view, onSelect, cart, onQuantity, animatedId }) {
  const allProducts = catalog?.products || [];
  const customCategories = uniqueCatalogLabels(allProducts.map((product) => product.categoryLabel))
    .map((label) => ({ id: customCategoryPrefix + catalogLabelKey(label), label }));
  const custom = customCategories.find(({ id }) => id === view);
  const activeView = (custom || menuCategories.some(({ id }) => id === view)) ? view : 'dishes';
  const products = activeView === 'deals'
    ? allProducts.filter((product) => product.available && product.promoPrice != null)
      .sort((a, b) => (1 - b.promoPrice / b.price) - (1 - a.promoPrice / a.price)
        || a.name.localeCompare(b.name, 'fr'))
    : allProducts.filter((product) => custom
      ? custom.id === customCategoryPrefix + catalogLabelKey(product.categoryLabel)
      : !product.categoryLabel && (product.category === 'side') === (activeView === 'sides'));
  const emptyMessage = activeView === 'deals' ? 'Aucune promotion en cours.' :
    activeView === 'sides' ? 'Aucun accompagnement au menu pour le moment.' : 'Aucun produit au menu pour le moment.';
  const families = activeView !== 'deals' && products.some((product) => product.family)
    ? groupProducts(products, (product) => product.family || 'Autres produits')
    : [];

  return (
    <main id="contenu" className="layout shop">
      <Showcase onSelect={onSelect} address={catalog?.address} />

      <section id="menu" className="menu-canopy" aria-labelledby="menu-title">
        <div className="menu-head">
          <h2 id="menu-title">À la carte</h2>
          <div className="menu-filters" role="group" aria-label="Catégories du menu">
            {[...menuCategories, ...customCategories].map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={activeView === id} onClick={() => onSelect(id)}>{label}</button>
            ))}
          </div>
        </div>
        {loadError ? (
          <div className="catalog-state" role="alert">
            Le menu n’a pas pu s’afficher. <button className="action-button" type="button" onClick={reload}>Réessayer</button>
          </div>
        ) : !catalog ? (
          <div className="catalog-state" role="status">Chargement du menu…</div>
        ) : products.length === 0 ? (
          <div className="catalog-state">{emptyMessage}</div>
        ) : families.length ? (
          <div className="menu-families">
            {families.map(({ name, products: items }) => (
              <section className="menu-family" key={name}>
                <h3>{name}</h3>
                <ProductList products={items} cart={cart} onQuantity={onQuantity} animatedId={animatedId} grouped />
              </section>
            ))}
          </div>
        ) : (
          <ProductList products={products} cart={cart} onQuantity={onQuantity} animatedId={animatedId} />
        )}
      </section>
    </main>
  );
}

function Footer({ address, reducedMotion }) {
  return (
    <footer className="site-footer">
      <div className="layout footer-inner">
        <Brand reducedMotion={reducedMotion} />
        <div className="footer-location">
          <h2>Retrait et contact</h2>
          <p>{address || 'Chez Lilou Grill'}</p>
          <PickupContact />
        </div>
      </div>
    </footer>
  );
}

function App() {
  const reducedMotion = useReducedMotion();
  const [path, setPath] = useState(window.location.pathname);
  const [view, setView] = useState(readMenuCategory);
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
    if (item.right > shortcut.left && item.left < shortcut.right + 5 &&
      item.bottom > shortcut.top - 5 && item.top < shortcut.bottom) {
      window.scrollBy({ top: Math.ceil(item.bottom - shortcut.top + 12) });
    }
  }, [count]);
  useEffect(() => {
    function alignOldMenuLink() {
      if (window.location.pathname === '/' && window.location.hash === '#accompagnements') {
        window.history.replaceState(null, '', '/?vue=accompagnements#menu');
        document.getElementById('menu')?.scrollIntoView();
      }
    }

    function onPopState() {
      setPath(window.location.pathname);
      setView(readMenuCategory());
      setCartOpen(false);
      alignOldMenuLink();
    }
    alignOldMenuLink();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function selectView(next, jump = false) {
    setView(next);
    const slug = menuCategories.find(({ id }) => id === next)?.slug;
    const target = next.startsWith(customCategoryPrefix)
      ? `/?categorie=${encodeURIComponent(next.slice(customCategoryPrefix.length))}#menu`
      : slug ? `/?vue=${slug}#menu` : '/#menu';
    window.history.replaceState(null, '', target);
    if (jump) {
      document.querySelector('#menu')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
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
        view={view} onSelect={selectView} shopping={shopping} account={account} reducedMotion={reducedMotion} />
      {team ? <Admin /> : account ? <Customer /> : token ? (
        <Tracking token={token} address={catalog?.address} reducedMotion={reducedMotion} />
      ) : (
        <Shop catalog={catalog} loadError={loadError} reload={reload} view={view} onSelect={selectView}
          cart={cart} onQuantity={changeQuantity} animatedId={animatedId} />
      )}
      <Footer address={catalog?.address} reducedMotion={reducedMotion} />
      {shopping && catalog && count > 0 && (
        <CartShortcut buttonRef={cartShortcut} count={count} hasUnavailable={summary.hasUnavailable}
          onOpen={openCart} reducedMotion={reducedMotion} />
      )}
      <CartDrawer open={cartOpen} onClose={closeCart} cart={cart} setCart={setCart}
        products={products} summary={summary} onQuantity={changeQuantity} announcement={announcement} animatedId={animatedId}
        opener={cartOpener} fallbackFocus={cartButton}
        onCatalogChange={(products) => setCatalog((current) => current && ({ ...current, products }))}
        onOrdered={ordered} address={catalog?.address} orangeMoney={catalog?.orangeMoney} />
      <span className="sr-only" role="status">{!cartOpen && announcement}</span>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
