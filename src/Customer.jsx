import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, LogOut, RefreshCw } from 'lucide-react';
import { api, money, orderStatus } from './shared.js';
import PhoneField, { normalizePhoneInput, phoneIsValid } from './PhoneField.jsx';
import './customer.css';

const dateFormatter = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const closedStatuses = new Set(['collected', 'cancelled']);

function orderToken(value) {
  const input = value.trim();
  if (/^[\w-]{32}$/.test(input)) return input;
  try {
    const { pathname } = new URL(input, window.location.origin);
    return pathname.match(/^\/suivi\/([\w-]{32})\/?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function AccountForm({ onAuthenticated, offeredOrder }) {
  const [registering, setRegistering] = useState(false);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [checkPhone, setCheckPhone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    // Only new accounts need a valid format; sign-in keeps accepting the number an older account was created with.
    if (registering && !phoneIsValid(phone)) {
      setCheckPhone(true);
      document.getElementById('customer-phone')?.focus();
      return;
    }
    const form = new FormData(event.currentTarget);
    const body = { ...Object.fromEntries(form), phone: normalizePhoneInput(phone) };
    setError('');
    setPhoneError('');
    setBusy(true);
    try {
      const { customer } = await api(registering ? '/api/customer/register' : '/api/customer/login', {
        method: 'POST', body,
      });
      onAuthenticated(customer);
    } catch (failure) {
      if (failure.data?.field === 'phone') setPhoneError(failure.message);
      else setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="customer-auth" aria-labelledby="customer-auth-title">
      <div className="customer-auth-intro">
        <h2 id="customer-auth-title">{registering ? 'Créer un compte' : 'Se connecter'}</h2>
        {offeredOrder && <p>{registering ? 'Créez un compte pour enregistrer cette commande.' :
          'Connectez-vous pour ajouter cette commande à votre compte.'}</p>}
      </div>
      <div className="customer-auth-fields">
        <form onSubmit={submit} onChange={error ? () => setError('') : undefined}>
          {registering && (
            <div className="customer-field">
              <label htmlFor="customer-name">Nom et prénom</label>
              <input id="customer-name" name="name" autoComplete="name" maxLength={100} required />
            </div>
          )}
          <div className="customer-field">
            <PhoneField id="customer-phone" value={phone} disabled={busy} validate={registering}
              showError={checkPhone} error={phoneError} onChange={(value) => {
                setPhone(value);
                setPhoneError('');
              }} />
          </div>
          <div className="customer-field">
            <label htmlFor="customer-password">Mot de passe</label>
            <input id="customer-password" key={registering ? 'new' : 'current'} type="password" name="password"
              autoComplete={registering ? 'new-password' : 'current-password'} maxLength={128}
              minLength={registering ? 8 : undefined} aria-describedby={registering ? 'customer-password-help' : undefined}
              required />
            {registering && <p id="customer-password-help" className="customer-hint">8 caractères minimum.</p>}
          </div>
          {error && <p className="customer-error" role="alert">{error}</p>}
          <button className="customer-primary action-button" disabled={busy} type="submit">
            {busy ? (registering ? 'Création du compte…' : 'Connexion…') : registering ? 'Créer mon compte' : 'Se connecter'}
            {!busy && <ArrowRight size={17} aria-hidden="true" />}
          </button>
        </form>
        <button className="customer-text-action" type="button" disabled={busy} onClick={() => {
          setRegistering(!registering);
          setError('');
          setPhoneError('');
          setCheckPhone(false);
        }}>{registering ? 'Me connecter' : 'Créer un compte'}</button>
      </div>
    </section>
  );
}

function SaveOrder({ initialToken, onSaved, onExpired }) {
  const [value, setValue] = useState(() => initialToken ? `${window.location.origin}/suivi/${initialToken}` : '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const token = orderToken(value);
    if (!token) {
      setFeedback({ error: true, text: 'Collez le lien de suivi reçu lors de la commande.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const { order } = await api('/api/customer/orders/claim', { method: 'POST', body: { token } });
      setValue('');
      setFeedback({ error: false, text: `Commande ${order.number} enregistrée.` });
      if (window.location.hash.startsWith('#commande=')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      onSaved(order);
    } catch (failure) {
      if (failure.status === 401) onExpired();
      else setFeedback({ error: true, text: failure.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="customer-save" aria-labelledby="customer-save-title">
      <h2 id="customer-save-title">Enregistrer une commande</h2>
      <p>Ajoutez une commande passée sans compte avec son lien de suivi.</p>
      <form onSubmit={submit}>
        <div className="customer-field">
          <label htmlFor="customer-order-link">Lien de suivi</label>
          <input id="customer-order-link" value={value} onChange={(event) => setValue(event.target.value)}
            autoComplete="off" spellCheck={false} maxLength={2048} required />
        </div>
        <button className="customer-primary action-button" disabled={busy} type="submit">
          {busy ? 'Enregistrement…' : 'Enregistrer la commande'}
        </button>
        {feedback && <p className={feedback.error ? 'customer-error' : 'customer-feedback'}
          role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      </form>
    </section>
  );
}

function AccountPassword({ onSaved, passwordField }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const password = new FormData(event.currentTarget).get('password');
    setBusy(true);
    setError('');
    try {
      const { customer } = await api('/api/customer/password', { method: 'POST', body: { password } });
      onSaved(customer);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="customer-save" aria-labelledby="customer-access-title">
      <h2 id="customer-access-title">Définir un mot de passe</h2>
      <p>Pour retrouver votre compte sur un autre appareil.</p>
      <form onSubmit={save}>
        <div className="customer-field">
          <label htmlFor="new-account-password">Mot de passe</label>
          <input ref={passwordField} id="new-account-password" type="password" name="password" autoComplete="new-password"
            minLength={8} maxLength={128} aria-describedby="new-account-password-help" required />
          <p id="new-account-password-help" className="customer-hint">8 caractères minimum.</p>
        </div>
        {error && <p role="alert" className="customer-error">{error}</p>}
        <button className="customer-primary action-button" disabled={busy} type="submit">
          {busy ? 'Enregistrement…' : 'Enregistrer le mot de passe'}
        </button>
      </form>
    </section>
  );
}

function CustomerOrder({ order }) {
  const itemLabel = order.items.map(({ quantity, name }) => `${quantity} × ${name}`).join(', ');
  return (
    <li className="customer-order">
      <div className="customer-order-main">
        <h3>Commande {order.number}</h3>
        <time dateTime={order.createdAt}>{dateFormatter.format(new Date(order.createdAt))}</time>
        <p>{itemLabel}</p>
        {order.status === 'received' && order.payment && !order.payment.confirmedAt && order.token && (
          <a className="customer-text-action" href={`/suivi/${order.token}`}>
            {order.payment.reference ? 'Voir le paiement' : 'Payer la commande'}
          </a>
        )}
      </div>
      <span className={`customer-status customer-status-${order.status}`}>{orderStatus(order)}</span>
      <strong className="customer-order-total">{money(order.total)}</strong>
    </li>
  );
}

function OrderHistory({ onExpired, initialToken, children }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(null);

  const refresh = useCallback(async (showLoading = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (showLoading) setRefreshing(true);
    try {
      const { orders: nextOrders } = await api('/api/customer/orders', { signal: controller.signal });
      if (controller.signal.aborted) return;
      setOrders(nextOrders);
      setError('');
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401) onExpired();
      else setError(failure.message);
    } finally {
      if (request.current === controller) setRefreshing(false);
    }
  }, [onExpired]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 15000);
    const whenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', whenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh]);

  function saved(order) {
    setOrders((current) => [order, ...(current || []).filter(({ id }) => id !== order.id)]
      .sort((a, b) => b.id - a.id));
    refresh();
  }

  const active = orders?.filter(({ status }) => !closedStatuses.has(status));
  const history = orders?.filter(({ status }) => closedStatuses.has(status));

  return (
    <div className={initialToken || children ? 'customer-layout' : undefined}>
      <section className="customer-history" aria-labelledby="customer-history-title">
        <header className="customer-history-head">
          <h2 id="customer-history-title">Mes commandes</h2>
          <button className="customer-refresh" type="button" onClick={() => refresh(true)} disabled={refreshing}
            aria-label="Actualiser mes commandes" title="Actualiser mes commandes">
            <RefreshCw size={19} aria-hidden="true" />
          </button>
        </header>
        {error && <p className="customer-error" role="alert">{error}</p>}
        {orders === null && !error && <p role="status">Chargement des commandes…</p>}
        {orders?.length === 0 && (
          <div className="customer-empty">
            <p>Aucune commande pour l’instant.</p>
            <a className="customer-primary action-button" href="/#menu">Voir le menu <ArrowRight size={17} aria-hidden="true" /></a>
          </div>
        )}
        {active?.length > 0 && (
          <div className="customer-order-group">
            <h3>En cours</h3>
            <ul>{active.map((order) => <CustomerOrder key={order.id} order={order} />)}</ul>
          </div>
        )}
        {history?.length > 0 && (
          <div className="customer-order-group">
            <h3>Historique</h3>
            <ul>{history.map((order) => <CustomerOrder key={order.id} order={order} />)}</ul>
          </div>
        )}
      </section>
      {(initialToken || children) && (
        <aside>
          {children}
          {initialToken && <SaveOrder initialToken={initialToken} onSaved={saved} onExpired={onExpired} />}
        </aside>
      )}
    </div>
  );
}

export default function Customer() {
  const [customer, setCustomer] = useState(undefined);
  const [sessionError, setSessionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const passwordField = useRef(null);
  const initialToken = orderToken(
    new URLSearchParams(window.location.hash.slice(1)).get('commande') ?? '',
  );

  useEffect(() => {
    // Link from the order tracking page: land on the password field of the active session.
    if (customer?.needsPassword && window.location.hash === '#mot-de-passe') passwordField.current?.focus();
  }, [customer?.needsPassword]);

  const loadSession = useCallback(async () => {
    setSessionError('');
    try {
      const { customer: currentCustomer } = await api('/api/customer/session');
      setCustomer(currentCustomer);
    } catch (error) {
      setSessionError(error.message);
    }
  }, []);

  useEffect(() => { loadSession(); }, [loadSession]);
  const expire = useCallback(() => setCustomer(null), []);

  function askSignOut() {
    // An account created at checkout has no password yet: signing out would lock the customer out of it.
    if (customer?.needsPassword) setConfirmingSignOut(true);
    else signOut();
  }

  function createPassword() {
    setConfirmingSignOut(false);
    passwordField.current?.focus();
  }

  async function signOut() {
    setSigningOut(true);
    setSessionError('');
    try {
      await api('/api/customer/logout', { method: 'POST', body: {} });
      setConfirmingSignOut(false);
      setCustomer(null);
    } catch (error) {
      setSessionError(error.message);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <main id="contenu" className="layout customer-page">
      <header className="customer-heading">
        <div>
          <h1 className="page-title">Mon compte</h1>
          {customer && <p>{customer.phone}</p>}
        </div>
        {customer && (
          <button className="customer-sign-out" type="button" onClick={askSignOut} disabled={signingOut}>
            <LogOut size={18} aria-hidden="true" /> {signingOut ? 'Déconnexion…' : 'Se déconnecter'}
          </button>
        )}
      </header>
      {customer && confirmingSignOut && (
        <div className="customer-signout-warning" role="alert">
          <p>Ce compte n’a pas encore de mot de passe. Si vous vous déconnectez, vous ne pourrez plus le rouvrir ni retrouver ses commandes depuis cet appareil.</p>
          <div>
            <button className="customer-primary action-button" type="button" onClick={createPassword}>Définir un mot de passe</button>
            <button className="customer-text-action" type="button" onClick={signOut} disabled={signingOut}>
              {signingOut ? 'Déconnexion…' : 'Me déconnecter quand même'}
            </button>
          </div>
        </div>
      )}
      {sessionError && (
        <div className="customer-session-error" role="alert">
          <p className="customer-error">{sessionError}</p>
          {customer === undefined && <button className="customer-text-action" onClick={loadSession}>Réessayer</button>}
        </div>
      )}
      {customer === undefined && !sessionError && <p role="status">Vérification de la session…</p>}
      {customer === null && <AccountForm onAuthenticated={setCustomer} offeredOrder={initialToken} />}
      {customer && (
        <OrderHistory onExpired={expire} initialToken={initialToken}>
          {customer.needsPassword && <AccountPassword onSaved={setCustomer} passwordField={passwordField} />}
        </OrderHistory>
      )}
    </main>
  );
}
