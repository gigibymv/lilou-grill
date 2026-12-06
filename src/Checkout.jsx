import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, CircleAlert, Clipboard, Clock3,
  LoaderCircle, MapPin, Minus, Plus, RefreshCw, ShoppingBag, Wallet, X,
} from 'lucide-react';
import { api, effectivePrice, maxQuantity, money, portionText, portions } from './shared.js';
import PickupContact from './PickupContact.jsx';
import PhoneField, { normalizePhoneInput } from './PhoneField.jsx';
import './checkout.css';

const submissionKey = 'lilou-checkout-submission';
const orderSteps = [
  { id: 'received', label: 'Commande reçue', short: 'Reçue' },
  { id: 'preparing', label: 'Commande en cours de préparation', short: 'Préparation' },
  { id: 'ready', label: 'Prête au retrait', short: 'Prête' },
  { id: 'collected', label: 'Commande retirée', short: 'Retirée' },
];
const paymentSteps = [
  { id: 'payment', label: 'Attente de paiement', short: 'Paiement' },
  { id: 'received', label: 'Commande validée', short: 'Validée' },
  ...orderSteps.slice(1),
];

const trackingMessages = {
  received: 'Commande reçue. Vérifiez ici qu’elle est prête avant de passer.',
  preparing: 'Nous préparons votre commande.',
  ready: 'Votre commande est prête. Présentez ce numéro au comptoir.',
  collected: 'Commande retirée.',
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

async function checkoutAttempt(payload, previous) {
  const serialized = JSON.stringify(payload);
  if (previous?.serialized === serialized) return previous;

  let fingerprint;
  try {
    const result = await globalThis.crypto.subtle?.digest('SHA-256', new TextEncoder().encode(serialized));
    if (result) fingerprint = Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    // Keep the request identifier in memory if the browser cannot persist a safe fingerprint.
  }
  const saved = previous ?? previousSubmission();
  if (saved?.requestId && (fingerprint ? saved.fingerprint === fingerprint :
    !saved.fingerprint && !saved.serialized)) return { ...saved, serialized };

  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const requestId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  rememberSubmission({ requestId, fingerprint });
  return { requestId, serialized, fingerprint };
}

function PickupDetails({ address, title = 'Retrait chez Lilou Grill', orangeMoney, confirmed }) {
  return (
    <div className="pickup-details">
      <div>
        <MapPin size={19} aria-hidden="true" />
        <span>
          <strong>{title}</strong>
          {address && <span className="pickup-address">{address}</span>}
          <PickupContact />
        </span>
      </div>
      <div>
        <Wallet size={19} aria-hidden="true" />
        <span>
          <strong>{orangeMoney ? 'Paiement Orange Money' : 'Paiement au comptoir'}</strong>
          {orangeMoney && <span>{confirmed ? 'Paiement validé.' : 'La préparation commence après validation du paiement.'}</span>}
        </span>
      </div>
    </div>
  );
}

function CartSide({ product, quantity, busy, keepOptions, onQuantity, onSubtract, animate }) {
  const addButton = useRef(null);
  const price = effectivePrice(product);

  return (
    <li className="cart-side" data-selected={quantity > 0 || undefined}>
      <div className="cart-side-label">
        <strong>{product.name}</strong>
        {product.available ? (
          <span><strong>{money(price * (quantity || 1))}</strong>
            {quantity > 1 && <> · {money(price)} / portion</>}
          </span>
        ) : <span>Indisponible</span>}
      </div>
      <div className="cart-side-quantity" role="group" aria-label={`Quantité de ${product.name}`}>
        {quantity > 0 && (
          <>
            <button className="checkout-icon-button cart-side-control" type="button" disabled={busy}
              aria-label={`Retirer une portion de ${product.name}`}
              onClick={(event) => onSubtract(product, quantity, event, keepOptions && product.available ? addButton.current : undefined)}>
              <Minus size={17} aria-hidden="true" />
            </button>
            <span key={quantity} className={animate ? 'cart-value-change' : undefined}>{quantity}</span>
          </>
        )}
        <button ref={addButton} className="checkout-icon-button cart-side-control" type="button"
          disabled={busy || !product.available} aria-disabled={quantity >= maxQuantity || undefined}
          aria-label={`Ajouter ${product.name} au panier`} onClick={(event) => onQuantity(product.id, 1, event)}>
          <Plus size={17} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

export function CartDrawer({ open, onClose, cart, setCart, products, summary, onQuantity, announcement, animatedId,
  opener, fallbackFocus, onCatalogChange, onOrdered, address, orangeMoney }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const passwordField = useRef(null);
  const submitting = useRef(false);
  const attempt = useRef(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loginRequired, setLoginRequired] = useState(false);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState(undefined);
  const { rows, availableRows, count, total, hasUnavailable } = summary;
  const hasDishes = rows.some(({ product }) => product.category !== 'side' && !product.categoryLabel);
  const itemGroups = new Map();
  for (const row of rows) {
    if (row.product.category === 'side') continue;
    const label = row.product.categoryLabel || 'Plats';
    if (!itemGroups.has(label)) itemGroups.set(label, []);
    itemGroups.get(label).push(row);
  }
  const sides = products.filter((product) => product.category === 'side' && (cart[product.id] || (hasDishes && product.available)));

  useEffect(() => {
    const element = dialog.current;
    if (open && !element.open) element.showModal();
    if (!open && element.open) {
      element.close();
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
      else fallbackFocus.current?.focus();
    }
  }, [open, opener, fallbackFocus]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api('/api/checkout/session', { signal: controller.signal }).then(({ customer: current }) => {
      if (controller.signal.aborted) return;
      setCustomer(current);
      if (current) {
        setName((value) => value || current.name);
        setPhone((value) => value || current.phone);
        setLoginRequired(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setCustomer(undefined);
    });
    return () => controller.abort();
  }, [open]);
  useEffect(() => {
    if (loginRequired) passwordField.current?.focus();
  }, [loginRequired]);

  function subtract(product, quantity, event, focusTarget = closeButton.current) {
    if (quantity === 1 && document.activeElement === event.currentTarget) focusTarget.focus({ preventScroll: true });
    onQuantity(product.id, -1, event);
  }

  function removeUnavailable() {
    setCart((current) => Object.fromEntries(
      Object.entries(current).filter(([id]) => products.some((product) => product.id === id && product.available)),
    ));
    setNotice({ text: 'Les articles indisponibles ont été retirés du panier.', role: 'status' });
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !count || !name.trim() || !phone.trim() || hasUnavailable) return;

    const payload = {
      name: name.trim(),
      phone: normalizePhoneInput(phone),
      items: availableRows.map(({ product, quantity }) => ({
        id: product.id,
        quantity,
        price: effectivePrice(product),
      })).sort((first, second) => first.id.localeCompare(second.id)),
    };
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (loginRequired) {
        const { customer: signedIn } = await api('/api/customer/login', { method: 'POST', body: { phone: payload.phone, password } });
        setCustomer(signedIn);
        setLoginRequired(false);
        setPassword('');
      }
      attempt.current = await checkoutAttempt(payload, attempt.current);
      const request = { method: 'POST', body: { ...payload, requestId: attempt.current.requestId } };
      const { order } = await api('/api/checkout', request).catch(async (error) => {
        if (error.data?.code !== 'checkout_session') throw error;
        await api('/api/checkout/session');
        return api('/api/checkout', request);
      });
      if (!order?.token) throw new Error('Réponse de commande incomplète.');
      attempt.current = null;
      rememberSubmission(null);
      setName('');
      setPhone('');
      setPassword('');
      setLoginRequired(false);
      onOrdered(order);
    } catch (error) {
      const changedProducts = error.data?.products;
      if (error.data?.code === 'catalog_changed' && Array.isArray(changedProducts)) {
        const availableIds = new Set(changedProducts.filter((product) => product.available).map((product) => product.id));
        onCatalogChange(changedProducts);
        setCart((current) => Object.fromEntries(Object.entries(current).filter(([id]) => availableIds.has(id))));
        setNotice({ text: 'Le menu a changé. Vérifiez les articles et les prix avant de confirmer.' });
      } else if (error.data?.code === 'checkout_account_exists') {
        setLoginRequired(true);
        setNotice({ text: 'Ce numéro est déjà associé à un compte. Connectez-vous pour continuer.' });
      } else if (error.data?.code === 'request_conflict') {
        attempt.current = null;
        rememberSubmission(null);
        setNotice({ text: 'Vérifiez votre panier, puis confirmez à nouveau.' });
      } else {
        setNotice({ text: error.data?.error || 'La confirmation n’a pas pu être vérifiée. Réessayez depuis ce panier.' });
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
            <p>{portions(count)}</p>
          </div>
          <button ref={closeButton} className="checkout-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fermer le panier" autoFocus>
            <X size={22} aria-hidden="true" />
          </button>
        </header>

        <div className="cart-scroll">
          <span className="sr-only" role="status">{open && announcement}</span>

          {[...itemGroups].map(([name, items], index) => (
            <section className="cart-section" key={name} aria-labelledby={`cart-group-${index}`}>
              <h3 className="cart-section-title" id={`cart-group-${index}`}>{name}</h3>
              <ul className="cart-items">
                {items.map(({ product, quantity }) => {
                  const unitPrice = effectivePrice(product);
                  const label = product.subcategory ? `${product.name}, ${portionText(product.portion)}, à ${money(unitPrice)}` : product.name;
                  return (
                    <li key={product.id} className={product.image ? 'cart-item' : 'cart-item cart-item-no-photo'}>
                      {product.image && (
                        <div className="cart-item-photo">
                          <img src={product.image} alt="" referrerPolicy="no-referrer" />
                        </div>
                      )}
                      <div className="cart-item-info">
                        <strong>{product.name}</strong>
                        <span>{product.available ? portionText(product.portion) : 'Indisponible'}</span>
                        {product.subcategory && quantity > 1 && <span>{money(unitPrice)} / portion</span>}
                        <div className="cart-quantity" role="group" aria-label={`Quantité de ${label}`}>
                          <button type="button" onClick={(event) => subtract(product, quantity, event)} disabled={busy} aria-label={`Retirer une portion de ${label}`}>
                            <Minus size={15} aria-hidden="true" />
                          </button>
                          <span key={quantity} className={animatedId === product.id ? 'cart-value-change' : undefined}>{quantity}</span>
                          <button type="button" onClick={(event) => onQuantity(product.id, 1, event)} disabled={busy || !product.available}
                            aria-disabled={quantity >= maxQuantity || undefined} aria-label={`Ajouter une portion de ${label}`}>
                            <Plus size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <strong className="cart-line-total">{money(unitPrice * quantity)}</strong>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          {rows.length === 0 && (
            <div className="cart-empty">
              <ShoppingBag size={32} strokeWidth={1.5} aria-hidden="true" />
              <p>Votre panier est vide.</p>
              <button className="action-button action-button--paper" type="button" onClick={close}>Voir le menu</button>
            </div>
          )}

          {sides.length > 0 && (
            <section className="cart-section cart-sides" aria-labelledby="cart-sides-title">
              <div className="cart-sides-heading">
                <h3 className="cart-section-title" id="cart-sides-title">Accompagnements</h3>
                {hasDishes && <span>Facultatif</span>}
              </div>
              <ul>
                {sides.map((product) => (
                  <CartSide key={product.id} product={product} quantity={cart[product.id] || 0} busy={busy}
                    keepOptions={count > 1} onQuantity={onQuantity} onSubtract={subtract} animate={animatedId === product.id} />
                ))}
              </ul>
            </section>
          )}

          {count > 0 && (
            <form className="cart-section cart-form" id="cart-order-form" aria-labelledby="cart-pickup-title" onSubmit={submit}>
              <h3 className="cart-section-title" id="cart-pickup-title">Retrait</h3>
              <PickupDetails address={address} title="Lilou Grill" orangeMoney={orangeMoney} />
              <fieldset className="cart-contact-fields">
                <legend>Vos coordonnées</legend>
                <label htmlFor="pickup-name">Nom et prénom</label>
                <input id="pickup-name" name="name" autoComplete="name" maxLength={100} required
                  value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
                <PhoneField id="pickup-phone" value={phone} disabled={busy} onChange={(value) => {
                  setPhone(value);
                  if (loginRequired) {
                    setLoginRequired(false);
                    setPassword('');
                    setNotice(null);
                  }
                }} />
                {loginRequired && (
                  <>
                    <label htmlFor="pickup-account-password">Mot de passe</label>
                    <input ref={passwordField} id="pickup-account-password" type="password" autoComplete="current-password"
                      required maxLength={128} value={password} disabled={busy}
                      onChange={(event) => setPassword(event.target.value)} />
                  </>
                )}
                {!loginRequired && <p className="cart-account-note">
                  {customer ? 'La commande apparaîtra dans Mon compte.' :
                    'Votre compte sera créé à la confirmation pour retrouver vos commandes.'}
                </p>}
              </fieldset>
            </form>
          )}
        </div>

        {(count > 0 || notice || hasUnavailable) && (
          <footer className="cart-footer">
            {notice && (
              <p className="checkout-notice" role={notice.role ?? 'alert'}>
                {notice.role === 'status' ? <Check size={19} aria-hidden="true" /> : <CircleAlert size={19} aria-hidden="true" />}
                {notice.text}
              </p>
            )}
            {hasUnavailable && (
              <div className="checkout-notice">
                <CircleAlert size={19} aria-hidden="true" />
                <div>
                  <p role="alert">Certains articles ne sont plus disponibles.</p>
                  <button className="checkout-inline-button" type="button" onClick={removeUnavailable} disabled={busy}>
                    Retirer les articles indisponibles
                  </button>
                </div>
              </div>
            )}
            {count > 0 && (
              <>
                <div className="cart-total"><span>Total</span><strong>{money(total)}</strong></div>
                <button className="checkout-confirm action-button" type="submit" form="cart-order-form"
                  disabled={busy || !name.trim() || !phone.trim() || (loginRequired && !password) || hasUnavailable}>
                  {busy ? 'Envoi en cours…' : loginRequired ? 'Se connecter et confirmer' : orangeMoney ? 'Continuer vers le paiement' : 'Confirmer la commande'}
                  {busy ? <LoaderCircle className="checkout-spinner" size={18} aria-hidden="true" /> :
                    <ArrowRight size={18} aria-hidden="true" />}
                </button>
              </>
            )}
          </footer>
        )}
      </div>
    </dialog>
  );
}

function OrangeMoneyPayment({ order, onReported }) {
  const { referenceSubmitted, demo } = order.payment;
  const number = demo ? '+237 694 938 665' : order.payment.number;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');

  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(number.replace(/\s/g, ''));
      setCopyMessage('Numéro copié.');
    } catch {
      setCopyMessage('Sélectionnez le numéro affiché pour le copier.');
    }
  }

  async function report(event) {
    event.preventDefault();
    if (busy || !value.trim()) return;
    setBusy(true);
    setError('');
    try {
      const result = await api(`/api/orders/${order.token}/payment`, {
        method: 'PUT', body: { reference: value.trim() },
      });
      setValue('');
      onReported(result.order);
      setEditing(false);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="tracking-card orange-money-payment" aria-labelledby="orange-money-title">
      <h2 id="orange-money-title">Paiement Orange Money</h2>
      {referenceSubmitted ? (
        <p>Référence transmise. Validation en cours.</p>
      ) : (
        <>
          <p className="orange-money-amount">{demo ? 'Montant simulé' : 'Montant à envoyer'} <strong>{money(order.total)}</strong></p>
          <div className="orange-money-number">
            <strong>{number}</strong>
            <button className="action-button action-button--gold" type="button" onClick={copyNumber}>
              <Clipboard size={17} aria-hidden="true" /> Copier le numéro Orange Money
            </button>
          </div>
          <span className={copyMessage ? 'orange-money-copy' : 'sr-only'} role="status">{copyMessage}</span>
        </>
      )}
      {referenceSubmitted && !editing ? (
        <button className="action-button action-button--paper" type="button" onClick={() => setEditing(true)}>
          Corriger la référence
        </button>
      ) : (
        <form className="orange-money-reference" onSubmit={report}>
          <label htmlFor="orange-money-reference">Référence de transaction</label>
          <input id="orange-money-reference" value={value} onChange={(event) => setValue(event.target.value)}
             maxLength={80} autoComplete="off" required disabled={busy} />
          {error && <p className="checkout-notice" role="alert">{error}</p>}
          <button className="action-button" type="submit" disabled={busy || !value.trim()}>
            {busy ? 'Envoi en cours…' : 'Envoyer la référence'}
          </button>
        </form>
      )}
    </section>
  );
}

function TrackingProgress({ steps, currentStep, reducedMotion }) {
  const track = useRef(null);
  const ember = useRef(null);
  const previousStep = useRef(currentStep);

  useLayoutEffect(() => {
    const previous = previousStep.current;
    previousStep.current = currentStep;
    if (reducedMotion || previous === currentStep || previous < 0 || currentStep < 0 || !ember.current.animate) return;

    const markers = track.current.querySelectorAll('.tracking-step-icon');
    const origin = track.current.getBoundingClientRect();
    const size = ember.current.offsetWidth;
    function position(step) {
      const rect = step.getBoundingClientRect();
      return [rect.left - origin.left + (rect.width - size) / 2, rect.top - origin.top + (rect.height - size) / 2];
    }
    const [startX, startY] = position(markers[previous]);
    const [endX, endY] = position(markers[currentStep]);
    const animation = ember.current.animate([
      { transform: `translate(${startX}px, ${startY}px)`, opacity: 0 },
      { opacity: .8, offset: .23 },
      { opacity: .78, offset: .72 },
      { transform: `translate(${endX}px, ${endY}px)`, opacity: 0 },
    ], { duration: 485, easing: 'ease-in-out' });
    return () => animation.cancel();
  }, [currentStep, reducedMotion]);

  return (
    <div ref={track} className="tracking-motion">
      <ol className="tracking-progress" role="list" style={{ '--tracking-step-count': steps.length }}>
        {steps.map(({ id, label, short }, index) => (
          <li key={id} className={index === currentStep ? 'current' : index < currentStep ? 'done' : ''}
            aria-current={index === currentStep ? 'step' : undefined}>
            <span className="tracking-step-icon" aria-hidden="true">
              {index < currentStep || (index === currentStep && id === 'collected')
                ? <Check size={15} />
                : index === currentStep ? <Clock3 size={15} /> : <span />}
            </span>
            <span aria-hidden="true">{short}</span>
            <span className="sr-only">{label}</span>
          </li>
        ))}
      </ol>
      <span ref={ember} className="tracking-ember" aria-hidden="true" />
    </div>
  );
}

export function Tracking({ token, address, reducedMotion }) {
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
          setError('Commande introuvable. Vérifiez le lien de suivi.');
        } else {
          setError('Le suivi n’a pas pu s’afficher.');
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    fetchOrder();
    const timer = window.setInterval(() => {
      if (!document.hidden && !['collected', 'missing'].includes(lastStatus.current)) fetchOrder();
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

  const awaitingPayment = order?.status === 'received' && order.payment && !order.payment.confirmedAt;
  const steps = order?.payment ? paymentSteps : orderSteps;
  const currentStep = steps.findIndex(({ id }) => id === (awaitingPayment ? 'payment' : order?.status));
  const progressMessage = awaitingPayment ? 'La préparation commence uniquement après validation du paiement.'
    : order?.status === 'received' && order.payment ? 'Le paiement a été validé.' : trackingMessages[order?.status];

  function paymentReported(updatedOrder) {
    setOrder(updatedOrder);
    setReload((current) => current + 1);
  }

  return (
    <main id="contenu" className="layout tracking-page">
      <a className="tracking-back" href="/"><ArrowLeft size={17} aria-hidden="true" /> Retour au menu</a>
      {loading && <p className="tracking-feedback" role="status">Chargement de la commande…</p>}
      {!order && !loading && error && (
        <div className="tracking-card tracking-feedback">
          <p role="alert">{error}</p>
          <button className="action-button action-button--paper" type="button" onClick={() => setReload((current) => current + 1)}>Réessayer</button>
        </div>
      )}

      {order && (
        <>
          <header className="tracking-heading">
            <h1 className="page-title">Commande {order.number}</h1>
          </header>

          <section className="tracking-overview" aria-labelledby="tracking-status-title">
            <div className="tracking-card-heading">
              <h2 id="tracking-status-title">Suivi de commande</h2>
              <button className="checkout-icon-button" type="button" aria-label="Actualiser le suivi" title="Actualiser le suivi"
                onClick={() => setReload((current) => current + 1)}>
                <RefreshCw size={18} aria-hidden="true" />
              </button>
            </div>
            {error && <p className="checkout-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
            {order.status !== 'cancelled' && (
              <TrackingProgress key={token} steps={steps} currentStep={currentStep} reducedMotion={reducedMotion} />
            )}
            <div className="tracking-current" role="status">
              {order.status !== 'cancelled' && <strong>{steps[currentStep]?.label}</strong>}
              <p className={awaitingPayment || order.status === 'cancelled' ? 'tracking-payment-warning' : undefined}>{progressMessage}</p>
            </div>
          </section>

          <div className="tracking-columns">
            {awaitingPayment ? <OrangeMoneyPayment key={order.token} order={order} onReported={paymentReported} /> :
              order.status !== 'cancelled' && (
                <section className="tracking-card" aria-labelledby="tracking-pickup-title">
                  <h2 id="tracking-pickup-title">Retrait</h2>
                  <PickupDetails address={order.address || address} orangeMoney={Boolean(order.payment)}
                    confirmed={Boolean(order.payment?.confirmedAt)} />
                </section>
              )}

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
            <button className="action-button action-button--paper" type="button" onClick={copyLink}>
              <Clipboard size={17} aria-hidden="true" /> Copier le lien de suivi
            </button>
            <a className="action-button" href={order.inAccount ? '/mon-compte' : `/mon-compte#commande=${token}`}>
              {order.inAccount ? 'Mes commandes' : 'Enregistrer dans mon compte'}
            </a>
            <span role="status">{clipboardMessage}</span>
          </div>
        </>
      )}
    </main>
  );
}
