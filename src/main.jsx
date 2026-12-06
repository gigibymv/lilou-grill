import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDown, ChevronDown, MapPin, Minus, Plus, ShoppingBag, UserRound, X } from 'lucide-react';
import Customer from './Customer.jsx';
import Admin from './Admin.jsx';
import BrandMark from './BrandMark.jsx';
import CartCount from './CartCount.jsx';
import { CartDrawer, Tracking } from './Checkout.jsx';
import PickupContact from './PickupContact.jsx';
import { api, cartSummary, catalogLabelKey, customerPortionText, discount, effectivePrice, maxQuantity, money, portions, uniqueCatalogLabels } from './shared.js';
import './styles.css';
import './buttons.css';
import './menu-canopy.css';

const cartKey = 'lilou-grill-cart';
const motionQuery = '(prefers-reduced-motion: reduce)';
const menuCategories = [
  { id: 'dishes', label: 'Plats', slug: '' },
  { id: 'sides', label: 'Accompagnements', slug: 'accompagnements' },
];
const customCategoryPrefix = 'category:';
const drinkMenuOrder = new Map(
  ['Bière', 'Jus Brasseries', 'Autres jus et Malta', 'Eau']
    .map((name, index) => [catalogLabelKey(name), index]),
);
const drinkNameOrder = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });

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

function Brand({ reducedMotion, team, logo }) {
  return (
    <a className="brand" href="/" aria-label="Lilou Grill, accueil">
      {team || logo ? <img className="brand-mark brand-logo" src={logo || "/images/lilou-grill-logo.svg"} alt="" width={657} height={289} /> : (
        <BrandMark reducedMotion={reducedMotion} />
      )}
    </a>
  );
}

function Header({ count, onCart, cartButton, onSelect, shopping, account, reducedMotion, team }) {
  if (team) {
    return (
      <header className="site-header">
        <div className="layout header-inner team-header-inner"><Brand team /></div>
      </header>
    );
  }
  return (
    <header className="site-header">
      <div className="layout header-inner">
        <Brand reducedMotion={reducedMotion} />
        <nav className="site-nav" aria-label="Navigation principale">
          <a href="/#menu" className={shopping ? 'is-current' : undefined}
            onClick={shopping ? (event) => { event.preventDefault(); onSelect('dishes', true); } : undefined}>Le menu</a>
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
      {(product.available || quantity > 0) && (
        <div className="product-quantity" data-selected={quantity > 0 || undefined} role="group"
          aria-label={`Quantité de ${label}`}>
          {quantity > 0 && (
            <>
              <button className="action-button" type="button" onClick={subtract} aria-label={`Retirer une portion de ${label}`}>
                <Minus size={16} aria-hidden="true" />
              </button>
              <span key={quantity} className={animate ? 'cart-value-change' : undefined}>{quantity}</span>
            </>
          )}
          <button className="action-button" type="button"
            ref={addButton} onClick={(event) => onQuantity(product.id, 1, event)}
            disabled={!product.available} aria-disabled={quantity >= maxQuantity || undefined}
            aria-label={`Ajouter ${label} au panier`}>
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

function ProductRow({ product, grouped, children, ...controls }) {
  const Heading = grouped ? 'h4' : 'h3';
  const portion = customerPortionText(product.portion);
  return (
    <article className="product-card">
      <Heading>{product.name}</Heading>
      {portion && <p>{portion}</p>}
      {product.description && <p>{product.description}</p>}
      {!product.available && <p>Indisponible</p>}
      <ProductAction product={product} {...controls} />
      {children}
    </article>
  );
}

const specialties = ['Poisson braisé', 'Brochettes de bœuf', 'Saucisse', 'Poulet'];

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
            <details className="hero-pickup">
              <summary>
                <MapPin size={14} aria-hidden="true" />
                <span>Retrait sur place</span>
                <ChevronDown className="hero-pickup-chevron" size={14} aria-hidden="true" />
              </summary>
              <p>{address}</p>
            </details>
          )}
        </div>
      </div>
      <div className="hero-photo">
        <img src="/images/hero-grillades-braisees.webp"
          srcSet="/images/hero-grillades-braisees-760.webp 760w, /images/hero-grillades-braisees.webp 1448w"
          sizes="(max-width: 680px) calc(100vw - 32px), (max-width: 1280px) 52vw, 650px"
          alt="Plateau de poisson braisé, brochettes, saucisses et poulet, avec du piment rouge et de la sauce verte"
          width="1448" height="1086" fetchPriority="high" />
      </div>
    </section>
  );
}

function VariantGroup({ name, products, cart, onQuantity, animatedId, children }) {
  const namesDiffer = products.some((product) => product.name !== products[0].name);
  const showOptionPortion = products.some((product) => product.portion !== products[0].portion);
  const commonPortion = showOptionPortion ? '' : customerPortionText(products[0].portion);
  const commonDescription = products.every((product) => product.description === products[0].description)
    ? products[0].description : '';
  const allUnavailable = products.every((product) => !product.available);
  const sorted = [...products].sort((a, b) => effectivePrice(a) - effectivePrice(b));
  return (
    <article className="product-card">
      <h4>{name}</h4>
      {commonPortion && <p>{commonPortion}</p>}
      {commonDescription && <p>{commonDescription}</p>}
      {allUnavailable && commonDescription !== 'Sur commande via WhatsApp' && <p>Indisponible en ligne</p>}
      <ul className="product-options">
        {sorted.map((product, index) => {
          const previous = sorted[index - 1];
          const showName = namesDiffer && product.name !== previous?.name;
          const portion = showOptionPortion ? customerPortionText(product.portion) : '';
          const description = commonDescription || product.description === previous?.description
            ? '' : product.description;
          const optionUnavailable = !product.available && !allUnavailable;
          const label = [product.name, portion].filter(Boolean).join(', ');
          return (
            <li key={product.id}>
              {description && (
                <div className="product-option-intro">
                  {showName && <strong>{product.name}</strong>}
                  <p>{description}</p>
                </div>
              )}
              {((showName && !description) || portion || optionUnavailable) && (
                <div className="product-option-details">
                  {showName && !description && <strong>{product.name}</strong>}
                  {portion && <span>{portion}</span>}
                  {optionUnavailable && <span>Indisponible en ligne</span>}
                </div>
              )}
              <ProductAction product={product} quantity={cart[product.id] || 0} onQuantity={onQuantity}
                animate={animatedId === product.id} option={`${label} à ${money(effectivePrice(product))}`} />
            </li>
          );
        })}
      </ul>
      {children}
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

function ProductList({ products, cart, onQuantity, animatedId, renderSides, grouped = false }) {
  const entries = grouped
    ? groupProducts(products, (product) => product.subcategory || '').flatMap((group) =>
      group.name ? [group] : group.products.map((product) => ({ product })))
    : products.map((product) => ({ product }));
  return (
    <div className="product-list">
      {entries.map(({ product, name, products: options }) => product ? (
        <ProductRow key={product.id} product={product} grouped={grouped}
          quantity={cart[product.id] || 0} onQuantity={onQuantity} animate={animatedId === product.id}>
          {renderSides([product])}
        </ProductRow>
      ) : (
        <VariantGroup key={`group-${name}`} name={name} products={options} cart={cart} onQuantity={onQuantity} animatedId={animatedId}>
          {renderSides(options)}
        </VariantGroup>
      ))}
    </div>
  );
}

function SideSuggestions({ products, cart, onQuantity, animatedId, onClose }) {
  const panel = useRef(null);

  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, []);

  return (
    <section ref={panel} className="menu-side-suggestions" aria-labelledby="menu-side-suggestions-title">
      <div className="menu-side-suggestions-heading">
        <div>
          <h5 id="menu-side-suggestions-title">Ajouter un accompagnement</h5>
          <p>Facultatif</p>
        </div>
        <button type="button" className="menu-side-dismiss" onClick={onClose} aria-label="Fermer les suggestions">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <ul className="product-options">
        {products.map((product) => (
          <li key={product.id}>
            <strong className="product-option-details">{product.name}</strong>
            <ProductAction product={product} quantity={cart[product.id] || 0} onQuantity={onQuantity}
              animate={animatedId === product.id} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Shop({ catalog, loadError, reload, view, onSelect, cart, onQuantity, animatedId }) {
  const [suggestedDishId, setSuggestedDishId] = useState(null);
  const suggestionOpener = useRef(null);
  const allProducts = catalog?.products || [];
  const availableSides = allProducts.filter((product) => product.category === 'side' && product.available);
  const customCategories = uniqueCatalogLabels(allProducts.map((product) => product.categoryLabel))
    .map((label) => ({ id: customCategoryPrefix + catalogLabelKey(label), label }));
  const custom = customCategories.find(({ id }) => id === view);
  const activeView = (custom || menuCategories.some(({ id }) => id === view)) ? view : 'dishes';
  const drinksView = custom?.id === customCategoryPrefix + 'boissons';
  const products = allProducts.filter((product) => custom
    ? custom.id === customCategoryPrefix + catalogLabelKey(product.categoryLabel) && (!drinksView || product.available)
    : !product.categoryLabel && (product.category === 'side') === (activeView === 'sides'));
  if (drinksView) {
    products.sort((first, second) => {
      const firstRank = drinkMenuOrder.get(catalogLabelKey(first.name)) ?? drinkMenuOrder.size;
      const secondRank = drinkMenuOrder.get(catalogLabelKey(second.name)) ?? drinkMenuOrder.size;
      return firstRank - secondRank || drinkNameOrder.compare(first.name, second.name);
    });
  }
  const emptyMessage = activeView === 'sides'
    ? 'Aucun accompagnement au menu pour le moment.' : 'Aucun produit au menu pour le moment.';
  const families = products.some((product) => product.family)
    ? groupProducts(products, (product) => product.family || 'Autres produits')
    : [];

  useEffect(() => {
    setSuggestedDishId(null);
  }, [view]);

  function changeMenuQuantity(id, delta, event) {
    onQuantity(id, delta, event);
    if (delta < 0 || !availableSides.length || (cart[id] || 0) >= maxQuantity) return;
    const product = products.find((item) => item.id === id);
    if (!product?.available || product.category !== 'main' || product.categoryLabel) return;
    suggestionOpener.current = event.currentTarget;
    setSuggestedDishId(id);
  }

  function renderSides(dishes) {
    if (!cart[suggestedDishId] || !availableSides.length || !dishes.some(({ id }) => id === suggestedDishId)) return null;
    return (
      <SideSuggestions products={availableSides} cart={cart} onQuantity={onQuantity} animatedId={animatedId}
        onClose={() => {
          suggestionOpener.current?.focus({ preventScroll: true });
          setSuggestedDishId(null);
        }} />
    );
  }

  return (
    <main id="contenu" className="layout shop">
      <Showcase onSelect={onSelect} address={catalog?.address} />

      <section id="menu" className="menu-canopy" aria-labelledby="menu-title">
        <div className="menu-head">
          <h2 id="menu-title" tabIndex={-1}>À la carte</h2>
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
                <ProductList products={items} cart={cart} onQuantity={changeMenuQuantity}
                  animatedId={animatedId} renderSides={renderSides} grouped />
              </section>
            ))}
          </div>
        ) : (
          <ProductList products={products} cart={cart} onQuantity={changeMenuQuantity}
            animatedId={animatedId} renderSides={renderSides} />
        )}
      </section>
    </main>
  );
}

function Footer({ address, team, shopping, onSelect }) {
  function showMenu(event) {
    if (!shopping || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onSelect('dishes', true);
    requestAnimationFrame(() => document.getElementById('menu-title')?.focus({ preventScroll: true }));
  }

  return (
    <footer className="site-footer">
      <div className="layout footer-inner">
        <Brand logo="/images/lilou-grill-logo-light.svg" />
        <section className="footer-location" aria-labelledby="footer-pickup-title">
          <h2 id="footer-pickup-title">Retrait et contact</h2>
          <p>{address || 'Retrait chez Lilou Grill'}</p>
          <PickupContact />
        </section>
        {!team && (
          <nav className="footer-nav" aria-labelledby="footer-nav-title">
            <h2 id="footer-nav-title">Commander</h2>
            <ul>
              <li><a href="/#menu" onClick={showMenu}>Le menu</a></li>
              <li><a href="/mon-compte">Mon compte</a></li>
            </ul>
          </nav>
        )}
      </div>
      <div className="layout footer-bottom">
        <small>© {new Date().getFullYear()} Lilou Grill. Tous droits réservés.</small>
        <a href="/equipe" aria-current={team ? 'page' : undefined}>Espace équipe</a>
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
        onSelect={selectView} shopping={shopping} account={account} reducedMotion={reducedMotion} team={team} />
      {team ? <Admin /> : account ? <Customer /> : token ? (
        <Tracking token={token} address={catalog?.address} reducedMotion={reducedMotion} />
      ) : (
        <Shop catalog={catalog} loadError={loadError} reload={reload} view={view} onSelect={selectView}
          cart={cart} onQuantity={changeQuantity} animatedId={animatedId} />
      )}
      <Footer address={catalog?.address} team={team} shopping={shopping} onSelect={selectView} />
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
