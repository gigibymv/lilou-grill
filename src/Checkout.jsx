import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Check, CheckCircle2, CircleAlert, Clipboard, Clock3,
  MapPin, Minus, Plus, RefreshCw, ShoppingBag, Wallet, X,
} from 'lucide-react';
import { api, effectivePrice, money, portionText, statuses } from './shared.js';
import './checkout.css';

const maxQuantity = 20;
const submissionKey = 'lilou-checkout-submission';
const progress = ['received', 'preparing', 'ready', 'collected'];

const trackingMessages = {
  received: 'L’équipe Lilou Grill a reçu votre commande. Consultez cette page pour savoir quand elle sera prête.',
  preparing: 'Votre commande est en cours de préparation.',
  ready: 'Vous pouvez récupérer votre commande chez Lilou Grill. Présentez votre numéro au comptoir.',
  collected: 'Votre commande a été récupérée. Merci et bon appétit !',
  cancelled: 'Votre commande a été annulée.',
};

function previousSubmission() {
  try {
    return JSON.parse(sessionStorage.getItem(submissionKey));
  } catch {
    return null;
  }
}

function rememberSubmission(submission) {
  try {
    if (submission) sessionStorage.setItem(submissionKey, JSON.stringify(submission));
    else sessionStorage.removeItem(submissionKey);
  } catch {
    // The in-memory copy also supports retries if browser storage is unavailable.
  }
}

function PickupDetails({ address }) {
  return (
    <div className="pickup-details">
      <div>
        <MapPin size={19} aria-hidden="true" />
        <span>
          <strong>Retrait chez Lilou Grill</strong>
          <span>{address || 'Dès que votre commande est prête'}</span>
        </span>
      </div>
      <div>
        <Wallet size={19} aria-hidden="true" />
        <span>
          <strong>Paiement sur place</strong>
          <span>Au moment du retrait</span>
        </span>
      </div>
    </div>
  );
}

export function CartDrawer({ open, onClose, cart, setCart, products, onCatalogChange, onOrdered, address }) {
  const dialog = useRef(null);
  const opener = useRef(null);
  const submitting = useRef(false);
  const attempt = useRef(undefined);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState(undefined);
  const rows = Object.entries(cart).flatMap(([id, quantity]) => {
    const product = products.find((item) => item.id === id);
    return product && quantity > 0 ? [{ product, quantity }] : [];
  });
  const availableRows = rows.filter(({ product }) => product.available);
  const total = availableRows.reduce((sum, { product, quantity }) => sum + effectivePrice(product) * quantity, 0);
  const count = availableRows.reduce((sum, { quantity }) => sum + quantity, 0);
  const hasUnavailable = rows.length !== availableRows.length || rows.length !== Object.keys(cart).length;

  useEffect(() => {
    const element = dialog.current;
    if (open && !element.open) {
      opener.current = document.activeElement;
      element.showModal();
    }
    if (!open && element.open) {
      element.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api('/api/customer/session', { signal: controller.signal }).then(({ customer: current }) => {
      if (controller.signal.aborted) return;
      setCustomer(current);
      if (current) setName((value) => value || current.name);
    }).catch(() => {
      if (!controller.signal.aborted) setCustomer(undefined);
    });
    return () => controller.abort();
  }, [open]);

  function changeQuantity(id, amount) {
    setCart((current) => {
      const next = { ...current };
      const quantity = Math.min(maxQuantity, (current[id] ?? 0) + amount);
      if (quantity > 0) next[id] = quantity;
      else delete next[id];
      return next;
    });
  }

  function removeUnavailable() {
    setCart((current) => Object.fromEntries(
      Object.entries(current).filter(([id]) => products.some((product) => product.id === id && product.available)),
    ));
    setNotice('Le panier a été mis à jour. Vérifiez les articles avant de confirmer.');
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !count || !name.trim() || hasUnavailable) return;

    const payload = {
      name: name.trim(),
      items: availableRows.map(({ product, quantity }) => ({
        id: product.id,
        quantity,
        price: effectivePrice(product),
      })).sort((first, second) => first.id.localeCompare(second.id)),
    };
    const fingerprint = JSON.stringify(payload);
    if (attempt.current === undefined) attempt.current = previousSubmission();
    if (attempt.current?.fingerprint !== fingerprint) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      const requestId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      attempt.current = { fingerprint, requestId };
      rememberSubmission(attempt.current);
    }

    submitting.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { order } = await api('/api/orders', {
        method: 'POST',
        body: { ...payload, requestId: attempt.current.requestId },
      });
      attempt.current = null;
      rememberSubmission(null);
      setName('');
      onOrdered(order);
    } catch (error) {
      const changedProducts = error.data?.products;
      if (error.data?.code === 'catalog_changed' && Array.isArray(changedProducts)) {
        const availableIds = new Set(changedProducts.filter((product) => product.available).map((product) => product.id));
        onCatalogChange(changedProducts);
        setCart((current) => Object.fromEntries(Object.entries(current).filter(([id]) => availableIds.has(id))));
        setNotice('Les prix ou les disponibilités ont changé. Vérifiez votre panier, puis confirmez à nouveau.');
      } else if (error.data?.code === 'request_conflict') {
        attempt.current = null;
        rememberSubmission(null);
        setNotice('Vérifiez votre panier, puis confirmez à nouveau.');
      } else {
        setNotice(error.data?.error || 'Impossible de joindre Lilou Grill. Vous pouvez réessayer.');
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function close() {
    if (!submitting.current) onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="cart-drawer"
      aria-labelledby="cart-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right ||
              event.clientY < bounds.top || event.clientY > bounds.bottom) close();
        }
      }}
    >
      <div className="cart-drawer-content">
        <header className="cart-heading">
          <div>
            <h2 id="cart-title">Mon panier</h2>
            <p>{count} {count > 1 ? 'portions' : 'portion'}</p>
          </div>
          <button className="checkout-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fermer le panier" autoFocus>
            <X size={22} aria-hidden="true" />
          </button>
        </header>

        <div className="cart-scroll">
          {notice && <p className="checkout-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{notice}</p>}
          {hasUnavailable && (
            <div className="checkout-notice" role="status">
              <CircleAlert size={18} aria-hidden="true" />
              <span>
                Un article du panier n’est plus disponible.{' '}
                <button className="checkout-inline-button" type="button" onClick={removeUnavailable} disabled={busy}>
                  Mettre le panier à jour
                </button>
              </span>
            </div>
          )}

          {rows.length ? (
            <ul className="cart-items">
              {rows.map(({ product, quantity }) => (
                <li key={product.id} className="cart-item">
                  <div className="cart-item-photo">
                    {product.image && <img src={product.image} alt="" referrerPolicy="no-referrer" />}
                  </div>
                  <div className="cart-item-info">
                    <strong>{product.name}</strong>
                    <span>{product.available ? portionText(product.portion) : 'Indisponible'}</span>
                    <div className="cart-quantity" role="group" aria-label={`Quantité de ${product.name}`}>
                      <button type="button" onClick={() => changeQuantity(product.id, -1)} disabled={busy} aria-label={`Retirer une portion de ${product.name}`}>
                        <Minus size={15} aria-hidden="true" />
                      </button>
                      <span>{quantity}</span>
                      <button type="button" onClick={() => changeQuantity(product.id, 1)} disabled={busy || !product.available || quantity >= maxQuantity} aria-label={`Ajouter une portion de ${product.name}`}>
                        <Plus size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <strong className="cart-line-total">{money(effectivePrice(product) * quantity)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <div className="cart-empty">
              <ShoppingBag size={32} strokeWidth={1.5} aria-hidden="true" />
              <p>Votre panier est vide.</p>
              <button className="checkout-secondary" type="button" onClick={close}>Voir le menu</button>
            </div>
          )}

          {count > 0 && (
            <form className="cart-form" id="cart-order-form" onSubmit={submit}>
              <PickupDetails address={address} />
              <label htmlFor="pickup-name">Prénom pour le retrait</label>
              <input id="pickup-name" name="name" autoComplete="given-name" maxLength={60} required
                placeholder="Votre prénom" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
              {customer && <p className="cart-account-note">La commande sera enregistrée dans votre espace client.</p>}
              {customer === null && <p className="cart-account-note">
                <a href="/mon-compte">Connectez-vous</a> pour retrouver vos commandes dans votre espace client.
              </p>}
            </form>
          )}
        </div>

        {count > 0 && (
          <footer className="cart-footer">
            <div className="cart-total"><span>Total</span><strong>{money(total)}</strong></div>
            <button className="checkout-primary" type="submit" form="cart-order-form" disabled={busy || !name.trim() || hasUnavailable}>
              {busy ? 'Envoi en cours…' : 'Confirmer la commande'}
            </button>
          </footer>
        )}
      </div>
    </dialog>
  );
}

export function Tracking({ token, address }) {
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [clipboardMessage, setClipboardMessage] = useState('');
  const lastStatus = useRef(null);

  useEffect(() => {
    lastStatus.current = null;
    setOrder(null);
    setError('');
    setClipboardMessage('');
    setLoading(true);
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;

    async function fetchOrder() {
      if (pending) return;
      pending = true;
      try {
        const result = await api(`/api/orders/${encodeURIComponent(token)}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        lastStatus.current = result.order.status;
        setOrder(result.order);
        setError('');
      } catch (problem) {
        if (controller.signal.aborted) return;
        if (problem.status === 404) {
          lastStatus.current = 'missing';
          setOrder(null);
          setError('Ce lien de suivi est introuvable. Vérifiez le lien reçu lors de la confirmation.');
        } else {
          setError('Le suivi est momentanément indisponible. Réessayez dans un instant.');
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    fetchOrder();
    const timer = window.setInterval(() => {
      if (!document.hidden && !['collected', 'cancelled', 'missing'].includes(lastStatus.current)) fetchOrder();
    }, 10000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [token, reload]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setClipboardMessage('Lien copié.');
    } catch {
      setClipboardMessage('Vous pouvez copier le lien dans la barre d’adresse.');
    }
  }

  const currentStep = order ? progress.indexOf(order.status) : -1;

  return (
    <main id="contenu" className="tracking-page">
      <a className="tracking-back" href="/"><ArrowLeft size={17} aria-hidden="true" /> Retour au menu</a>
      {loading && <p className="tracking-feedback" role="status">Chargement de la commande…</p>}
      {!order && !loading && error && (
        <div className="tracking-card tracking-feedback">
          <p role="alert">{error}</p>
          <button className="checkout-secondary" type="button" onClick={() => setReload((current) => current + 1)}>Réessayer</button>
        </div>
      )}

      {order && (
        <>
          <header className="tracking-heading">
            <span className="tracking-heading-icon">
              {order.status === 'cancelled' ? <CircleAlert size={27} aria-hidden="true" /> : <CheckCircle2 size={27} aria-hidden="true" />}
            </span>
            <h1>Commande {order.number}</h1>
            <p aria-live="polite">{trackingMessages[order.status]}</p>
          </header>

          <div className="tracking-columns">
            <section className="tracking-card" aria-labelledby="tracking-status-title">
              <div className="tracking-card-heading">
                <h2 id="tracking-status-title">Suivi du retrait</h2>
                <button className="checkout-icon-button" type="button" aria-label="Actualiser le suivi" title="Actualiser le suivi"
                  onClick={() => setReload((current) => current + 1)}>
                  <RefreshCw size={18} aria-hidden="true" />
                </button>
              </div>
              {error && <p className="checkout-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
              {order.status === 'cancelled' ? (
                <p className="tracking-cancelled" role="status"><X size={17} aria-hidden="true" /> Annulée</p>
              ) : (
                <ol className="tracking-progress">
                  {progress.map((step, index) => (
                    <li key={step} className={index === currentStep ? 'current' : index < currentStep ? 'done' : ''}
                      aria-current={index === currentStep ? 'step' : undefined}>
                      <span className="tracking-step-icon">
                        {index < currentStep || (index === currentStep && step === 'collected')
                          ? <Check size={15} aria-hidden="true" />
                          : index === currentStep ? <Clock3 size={15} aria-hidden="true" /> : <span />}
                      </span>
                      <span>{statuses[step]}</span>
                    </li>
                  ))}
                </ol>
              )}
              {order.status !== 'cancelled' && <PickupDetails address={order.address || address} />}
            </section>

            <section className="tracking-card" aria-labelledby="tracking-summary-title">
              <h2 id="tracking-summary-title">Votre commande</h2>
              <ul className="tracking-items">
                {order.items.map((item) => (
                  <li key={item.id}>
                    <div><strong>{item.quantity} × {item.name}</strong><span>{portionText(item.portion)}</span></div>
                    <strong>{money(item.price * item.quantity)}</strong>
                  </li>
                ))}
              </ul>
              <div className="cart-total"><span>Total</span><strong>{money(order.total)}</strong></div>
            </section>
          </div>

          <div className="tracking-link">
            <button className="checkout-secondary" type="button" onClick={copyLink}>
              <Clipboard size={17} aria-hidden="true" /> Copier le lien de suivi
            </button>
            <a className="checkout-primary" href={`/mon-compte#commande=${token}`}>Enregistrer dans mon espace</a>
            <span role="status">{clipboardMessage}</span>
          </div>
        </>
      )}
    </main>
  );
}
