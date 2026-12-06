import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Check, CircleAlert, Clipboard, Clock3,
  KeyRound, LoaderCircle, MapPin, Minus, Plus, RefreshCw, ShoppingBag, Wallet, X,
} from 'lucide-react';
import { api, effectivePrice, maxQuantity, money, portionText, portions, statuses } from './shared.js';
import PickupContact from './PickupContact.jsx';
import PhoneField, { normalizePhoneInput } from './PhoneField.jsx';
import './checkout.css';

const submissionKey = 'lilou-checkout-submission';
const progress = ['received', 'preparing', 'ready', 'collected'];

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
  opener, fallbackFocus, orderedFocus, catalogStatus, onRetryCatalog, onCatalogChange, onOrdered, address, orangeMoney }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const passwordField = useRef(null);
  const choiceField = useRef(null);
  const pendingFocus = useRef(null);
  const submitting = useRef(false);
  const attempt = useRef(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [accountExists, setAccountExists] = useState(false);
  const [accountChoice, setAccountChoice] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [customer, setCustomer] = useState(undefined);
  const { rows, availableRows, count, total } = summary;
  const loginRequired = accountExists && accountChoice === 'login';
  const guestChosen = accountExists && accountChoice === 'guest';
  // Without a usable catalog the selection is kept as is: nothing can be priced, cleaned up or confirmed yet.
  const catalogReady = catalogStatus === 'ready';
  const selected = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
  const waitingForCatalog = !catalogReady && selected > 0;
  const hasUnavailable = catalogReady && summary.hasUnavailable;
  const dishes = rows.filter(({ product }) => product.category !== 'side');
  const sides = products.filter((product) => product.category === 'side' && (cart[product.id] || (count > 0 && product.available)));

  function resetAccountChoice() {
    setAccountExists(false);
    setAccountChoice('');
    setPassword('');
  }

  useEffect(() => {
    const element = dialog.current;
    if (open && !element.open) element.showModal();
    if (!open && element.open) {
      element.close();
      if (orderedFocus.current) {
        // After an order the tracking page puts the focus on its title once it is ready.
        orderedFocus.current = false;
      } else if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
      else fallbackFocus.current?.focus();
    }
  }, [open, opener, fallbackFocus, orderedFocus]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api('/api/checkout/session', { signal: controller.signal }).then(({ customer: current }) => {
      if (controller.signal.aborted) return;
      setCustomer(current);
      if (current) {
        setName((value) => value || current.name);
        setPhone((value) => value || current.phone);
        resetAccountChoice();
      }
    }).catch(() => {
      if (!controller.signal.aborted) setCustomer(undefined);
    });
    return () => controller.abort();
  }, [open]);
  useEffect(() => {
    if (loginRequired) passwordField.current?.focus();
  }, [loginRequired]);
  useEffect(() => {
    // Fields are disabled while the request runs, so the requested focus moves once it has finished.
    if (busy || !pendingFocus.current) return;
    const target = pendingFocus.current === 'choice' ? choiceField.current : document.getElementById('pickup-phone');
    pendingFocus.current = null;
    target?.focus();
  }, [busy]);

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
    if (submitting.current || !catalogReady || !count || !name.trim() || !phone.trim() || hasUnavailable ||
        (accountExists && !accountChoice)) return;

    const payload = {
      name: name.trim(),
      phone: normalizePhoneInput(phone),
      ...(guestChosen ? { guest: true } : {}),
      items: availableRows.map(({ product, quantity }) => ({
        id: product.id,
        quantity,
        price: effectivePrice(product),
      })).sort((first, second) => first.id.localeCompare(second.id)),
    };
    submitting.current = true;
    setBusy(true);
    setNotice(null);
    setPhoneError('');
    try {
      if (loginRequired) {
        const { customer: signedIn } = await api('/api/customer/login', { method: 'POST', body: { phone: payload.phone, password } });
        setCustomer(signedIn);
        resetAccountChoice();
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
      resetAccountChoice();
      onOrdered(order);
    } catch (error) {
      const changedProducts = error.data?.products;
      if (error.data?.code === 'catalog_changed' && Array.isArray(changedProducts)) {
        const availableIds = new Set(changedProducts.filter((product) => product.available).map((product) => product.id));
        onCatalogChange(changedProducts);
        setCart((current) => Object.fromEntries(Object.entries(current).filter(([id]) => availableIds.has(id))));
        setNotice({ text: 'Le menu a changé. Vérifiez les articles et les prix avant de confirmer.' });
      } else if (error.data?.code === 'checkout_account_exists') {
        setAccountExists(true);
        setAccountChoice('');
        pendingFocus.current = 'choice';
      } else if (error.data?.code === 'invalid_phone') {
        setPhoneError(error.message);
        pendingFocus.current = 'phone';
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
            <p>{portions(waitingForCatalog ? selected : count)}</p>
          </div>
          <button ref={closeButton} className="checkout-icon-button" type="button" onClick={close} disabled={busy} aria-label="Fermer le panier" autoFocus>
            <X size={22} aria-hidden="true" />
          </button>
        </header>

        <div className="cart-scroll">
          <span className="sr-only" role="status">{open && announcement}</span>

          {dishes.length > 0 && (
            <section className="cart-section" aria-labelledby="cart-dishes-title">
              <h3 className="cart-section-title" id="cart-dishes-title">Plats</h3>
              <ul className="cart-items">
                {dishes.map(({ product, quantity }) => (
                  <li key={product.id} className={product.image ? 'cart-item' : 'cart-item cart-item-no-photo'}>
                    {product.image && (
                      <div className="cart-item-photo">
                        <img src={product.image} alt="" referrerPolicy="no-referrer" />
                      </div>
                    )}
                    <div className="cart-item-info">
                      <strong>{product.name}</strong>
                      <span>{product.available ? portionText(product.portion) : 'Indisponible'}</span>
                      <div className="cart-quantity" role="group" aria-label={`Quantité de ${product.name}`}>
                        <button type="button" onClick={(event) => subtract(product, quantity, event)} disabled={busy} aria-label={`Retirer une portion de ${product.name}`}>
                          <Minus size={15} aria-hidden="true" />
                        </button>
                        <span key={quantity} className={animatedId === product.id ? 'cart-value-change' : undefined}>{quantity}</span>
                        <button type="button" onClick={(event) => onQuantity(product.id, 1, event)} disabled={busy || !product.available}
                          aria-disabled={quantity >= maxQuantity || undefined} aria-label={`Ajouter une portion de ${product.name}`}>
                          <Plus size={15} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                    <strong className="cart-line-total">{money(effectivePrice(product) * quantity)}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {waitingForCatalog && (
            <div className="cart-catalog-state">
              {catalogStatus === 'error' ? (
                <>
                  <p className="checkout-notice" role="alert">
                    <CircleAlert size={19} aria-hidden="true" />
                    Le menu n’a pas pu s’afficher. Vos articles restent dans le panier.
                  </p>
                  <button className="action-button action-button--paper" type="button" onClick={onRetryCatalog}>
                    <RefreshCw size={17} aria-hidden="true" /> Réessayer
                  </button>
                </>
              ) : (
                <p className="checkout-notice checkout-notice--success" role="status">
                  <LoaderCircle className="checkout-spinner" size={19} aria-hidden="true" />
                  Chargement du menu… Vos articles restent dans le panier.
                </p>
              )}
            </div>
          )}

          {!waitingForCatalog && rows.length === 0 && (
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
                {dishes.length > 0 && <span>Facultatif</span>}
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
                <PhoneField id="pickup-phone" value={phone} disabled={busy} error={phoneError}
                  validate={!accountExists} onChange={(value) => {
                    setPhone(value);
                    setPhoneError('');
                    if (accountExists) {
                      resetAccountChoice();
                      setNotice(null);
                    }
                  }} />
                {accountExists && (
                  <fieldset className="cart-account-choice">
                    <legend>Ce numéro est déjà associé à un compte</legend>
                    <label className="cart-choice">
                      <input ref={choiceField} type="radio" name="account-choice" value="login" disabled={busy}
                        checked={accountChoice === 'login'} onChange={() => setAccountChoice('login')} />
                      Me connecter à mon compte
                    </label>
                    <label className="cart-choice">
                      <input type="radio" name="account-choice" value="guest" disabled={busy}
                        checked={accountChoice === 'guest'} onChange={() => setAccountChoice('guest')} />
                      Commander en invité
                    </label>
                    {guestChosen && (
                      <p className="cart-account-note">
                        Gardez le lien de suivi pour retrouver cette commande passée en invité.
                      </p>
                    )}
                  </fieldset>
                )}
                {loginRequired && (
                  <>
                    <label htmlFor="pickup-account-password">Mot de passe</label>
                    <input ref={passwordField} id="pickup-account-password" type="password" autoComplete="current-password"
                      required maxLength={128} value={password} disabled={busy}
                      onChange={(event) => setPassword(event.target.value)} />
                  </>
                )}
                {!accountExists && <p className="cart-account-note">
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
                  disabled={busy || !name.trim() || !phone.trim() || (accountExists && !accountChoice) ||
                    (loginRequired && !password) || hasUnavailable}>
                  {busy ? 'Envoi en cours…' : loginRequired ? 'Se connecter et confirmer'
                    : accountExists && !accountChoice ? 'Choisissez une option'
                    : guestChosen ? (orangeMoney ? 'Continuer en invité vers le paiement' : 'Confirmer en invité')
                    : orangeMoney ? 'Continuer vers le paiement' : 'Confirmer la commande'}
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
  const { number, reference, demo } = order.payment;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(reference ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [sent, setSent] = useState('');
  const referenceField = useRef(null);
  const editButton = useRef(null);

  useEffect(() => {
    if (editing) referenceField.current?.focus();
  }, [editing]);
  useEffect(() => {
    // The submit button disappears once the reference is sent: keep the focus on the next control.
    if (sent) editButton.current?.focus();
  }, [sent]);

  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(number.replaceAll(' ', '').replace('+237', ''));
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
      onReported(result.order);
      setEditing(false);
      setSent(`Référence ${result.order.payment.reference} transmise. Lilou Grill la vérifie avant de lancer la préparation.`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="tracking-card orange-money-payment" aria-labelledby="orange-money-title">
      <h2 id="orange-money-title">Paiement Orange Money</h2>
      <div role="status">
        {sent && <p className="checkout-notice checkout-notice--success"><Check size={19} aria-hidden="true" />{sent}</p>}
      </div>
      {reference ? (
        <p>Référence transmise. Lilou Grill vérifie votre paiement avant de lancer la préparation.</p>
      ) : (
        <>
          {demo
            ? <p><strong>Montant de la démo {money(order.total)}</strong>. N’effectuez aucun transfert.</p>
            : <p>Envoyez <strong>{money(order.total)}</strong> à ce numéro depuis Orange Money.</p>}
          <div className="orange-money-number">
            <strong>{number}</strong>
            <button className="action-button action-button--gold" type="button" onClick={copyNumber}>
              <Clipboard size={17} aria-hidden="true" /> Copier le numéro
            </button>
          </div>
          <span className={copyMessage ? 'orange-money-copy' : 'sr-only'} role="status">{copyMessage}</span>
        </>
      )}
      {reference && !editing ? (
        <button ref={editButton} className="action-button action-button--paper" type="button"
          onClick={() => { setValue(reference); setSent(''); setEditing(true); }}>
          Corriger la référence
        </button>
      ) : (
        <form className="orange-money-reference" onSubmit={report}>
          <label htmlFor="orange-money-reference">Référence de transaction</label>
          <input ref={referenceField} id="orange-money-reference" value={value} onChange={(event) => setValue(event.target.value)}
            maxLength={80} autoComplete="off" required disabled={busy} aria-describedby="orange-money-reference-help" />
          <p id="orange-money-reference-help">{demo ? 'Saisissez une référence fictive.' :
            'Elle figure dans votre SMS de confirmation Orange Money.'}</p>
          {error && <p className="checkout-notice" role="alert">{error}</p>}
          <button className="action-button" type="submit" disabled={busy || !value.trim()}>
            {busy ? 'Envoi en cours…' : 'Envoyer la référence'}
          </button>
        </form>
      )}
    </section>
  );
}

function TrackingProgress({ currentStep, reducedMotion }) {
  const track = useRef(null);
  const ember = useRef(null);
  const previousStep = useRef(currentStep);

  useLayoutEffect(() => {
    const previous = previousStep.current;
    previousStep.current = currentStep;
    if (reducedMotion || previous === currentStep || previous < 0 || currentStep < 0 || !ember.current.animate) return;

    const steps = track.current.querySelectorAll('.tracking-step-icon');
    const origin = track.current.getBoundingClientRect();
    const size = ember.current.offsetWidth;
    function position(step) {
      const rect = step.getBoundingClientRect();
      return [rect.left - origin.left + (rect.width - size) / 2, rect.top - origin.top + (rect.height - size) / 2];
    }
    const [startX, startY] = position(steps[previous]);
    const [endX, endY] = position(steps[currentStep]);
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
      <ol className="tracking-progress">
        {progress.map((step, index) => (
          <li key={step} className={index === currentStep ? 'current' : index < currentStep ? 'done' : ''}
            aria-current={index === currentStep ? 'step' : undefined}>
            <span className="tracking-step-icon" aria-hidden="true">
              {index < currentStep || (index === currentStep && step === 'collected')
                ? <Check size={15} />
                : index === currentStep ? <Clock3 size={15} /> : <span />}
            </span>
            <span>{statuses[step]}</span>
          </li>
        ))}
      </ol>
      <span ref={ember} className="tracking-ember" aria-hidden="true" />
    </div>
  );
}

const dateFormatter = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export function Tracking({ token, address, reducedMotion, trackingFocus }) {
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [clipboardMessage, setClipboardMessage] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const lastStatus = useRef(null);
  const title = useRef(null);
  const inAccount = Boolean(order?.inAccount);

  useEffect(() => {
    // Right after an order, the title is where a keyboard or screen reader user should land.
    if (order && trackingFocus?.current) {
      trackingFocus.current = false;
      title.current?.focus({ preventScroll: true });
    }
  }, [order, trackingFocus]);

  useEffect(() => {
    if (!inAccount) {
      setNeedsPassword(false);
      return;
    }
    const controller = new AbortController();
    api('/api/customer/session', { signal: controller.signal })
      .then(({ customer }) => setNeedsPassword(Boolean(customer?.needsPassword)))
      .catch(() => {});
    return () => controller.abort();
  }, [inAccount, token]);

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
  const currentStep = order && !awaitingPayment ? progress.indexOf(order.status) : -1;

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
            <h1 ref={title} className="page-title" tabIndex={-1}>Commande {order.number}</h1>
            <p aria-live="polite">{awaitingPayment
              ? 'Nous lançons la préparation après validation du paiement.'
              : trackingMessages[order.status]}</p>
          </header>

          {awaitingPayment && <OrangeMoneyPayment key={order.token} order={order} onReported={paymentReported} />}

          <div className="tracking-columns">
            <section className="tracking-card" aria-labelledby="tracking-status-title">
              <div className="tracking-card-heading">
                <h2 id="tracking-status-title">Suivi de commande</h2>
                <button className="checkout-icon-button" type="button" aria-label="Actualiser le suivi" title="Actualiser le suivi"
                  onClick={() => setReload((current) => current + 1)}>
                  <RefreshCw size={18} aria-hidden="true" />
                </button>
              </div>
              {error && <p className="checkout-notice" role="alert"><CircleAlert size={18} aria-hidden="true" />{error}</p>}
              {order.status === 'cancelled' ? (
                <>
                  <p className="tracking-cancelled" role="status"><X size={17} aria-hidden="true" /> Annulée</p>
                  {order.payment?.refund && (
                    <p className="tracking-refund" role="status">
                      {order.payment.refund.status === 'recorded'
                        ? `Lilou Grill a consigné le remboursement de votre paiement Orange Money le ${dateFormatter.format(new Date(order.payment.refund.recordedAt))}.`
                        : `Remboursement à traiter : Lilou Grill doit encore rembourser votre paiement Orange Money. Gardez votre référence ${order.payment.reference}.`}
                    </p>
                  )}
                </>
              ) : (
                <TrackingProgress key={token} currentStep={currentStep} reducedMotion={reducedMotion} />
              )}
              {order.status !== 'cancelled' && !awaitingPayment && <PickupDetails address={order.address || address}
                orangeMoney={Boolean(order.payment)} confirmed={Boolean(order.payment?.confirmedAt)} />}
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
            <button className="action-button action-button--paper" type="button" onClick={copyLink}>
              <Clipboard size={17} aria-hidden="true" /> Copier le lien de suivi
            </button>
            <a className="action-button" href={order.inAccount ? '/mon-compte' : `/mon-compte#commande=${token}`}>
              {order.inAccount ? 'Mes commandes' : 'Enregistrer dans mon compte'}
            </a>
            <span role="status">{clipboardMessage}</span>
          </div>
          {needsPassword && (
            <p className="tracking-password">
              <KeyRound size={17} aria-hidden="true" />
              <span>Votre compte n’a pas encore de mot de passe. <a href="/mon-compte#mot-de-passe">Définir un mot de passe</a> pour retrouver vos commandes sur un autre appareil.</span>
            </p>
          )}
        </>
      )}
    </main>
  );
}
