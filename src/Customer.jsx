import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ClipboardList, LogOut, RefreshCw } from 'lucide-react';
import { api, money, statuses } from './shared.js';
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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form);
    setError('');
    setBusy(true);
    try {
      const { customer } = await api(registering ? '/api/customer/register' : '/api/customer/login', {
        method: 'POST', body,
      });
      onAuthenticated(customer);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="customer-auth" aria-labelledby="customer-auth-title">
      <h2 id="customer-auth-title">{registering ? 'Créer un compte' : 'Se connecter'}</h2>
      {offeredOrder && <p>Connectez-vous ou créez un compte pour y enregistrer cette commande.</p>}
      <form onSubmit={submit}>
        {registering && (
          <div className="customer-field">
            <label htmlFor="customer-name">Prénom</label>
            <input id="customer-name" name="name" autoComplete="given-name" maxLength={60} required />
          </div>
        )}
        <div className="customer-field">
          <label htmlFor="customer-email">Adresse e-mail</label>
          <input id="customer-email" type="email" name="email" autoComplete="email" maxLength={254} required />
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
        <button className="customer-primary" disabled={busy} type="submit">
          {busy ? 'Veuillez patienter…' : registering ? 'Créer mon compte' : 'Se connecter'}
        </button>
      </form>
      <div className="customer-auth-alternative">
        <span>{registering ? 'Vous avez déjà un compte ?' : 'Première commande ?'}</span>
        <button className="customer-text-action" type="button" disabled={busy} onClick={() => {
          setRegistering(!registering);
          setError('');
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
      <ClipboardList size={28} aria-hidden="true" />
      <h2 id="customer-save-title">Enregistrer une commande</h2>
      <p>Vous avez commandé sans compte ? Ajoutez son lien de suivi pour la retrouver ici.</p>
      <form onSubmit={submit}>
        <div className="customer-field">
          <label htmlFor="customer-order-link">Lien de suivi</label>
          <input id="customer-order-link" value={value} onChange={(event) => setValue(event.target.value)}
            placeholder="Collez votre lien" autoComplete="off" spellCheck={false} maxLength={2048} required />
        </div>
        <button className="customer-primary" disabled={busy} type="submit">
          {busy ? 'Enregistrement…' : 'Enregistrer la commande'}
        </button>
        {feedback && <p className={feedback.error ? 'customer-error' : 'customer-feedback'}
          role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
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
      </div>
      <span className={`customer-status customer-status-${order.status}`}>{statuses[order.status]}</span>
      <strong className="customer-order-total">{money(order.total)}</strong>
      <a className="customer-track-link" href={`/suivi/${order.token}`}
        aria-label={`Suivre la commande ${order.number}`}>
        Suivre <ArrowUpRight size={16} aria-hidden="true" />
      </a>
    </li>
  );
}

function OrderHistory({ onExpired, initialToken }) {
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
    <div className="customer-layout">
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
            <p>Vos prochaines commandes apparaîtront ici.</p>
            <a className="customer-primary" href="/#menu">Voir le menu</a>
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
      <SaveOrder initialToken={initialToken} onSaved={saved} onExpired={onExpired} />
    </div>
  );
}

export default function Customer() {
  const [customer, setCustomer] = useState(undefined);
  const [sessionError, setSessionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const initialToken = orderToken(
    new URLSearchParams(window.location.hash.slice(1)).get('commande') ?? '',
  );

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

  async function signOut() {
    setSigningOut(true);
    setSessionError('');
    try {
      await api('/api/customer/logout', { method: 'POST', body: {} });
      setCustomer(null);
    } catch (error) {
      setSessionError(error.message);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <main id="contenu" className="layout customer-page">
      <header className="customer-banner">
        <div>
          <h1>Mon espace</h1>
          <p>{customer ? `Bonjour ${customer.name}. Retrouvez vos commandes et suivez leur préparation.`
            : 'Retrouvez vos commandes et suivez leur préparation.'}</p>
        </div>
        {customer && (
          <button className="customer-sign-out" type="button" onClick={signOut} disabled={signingOut}>
            <LogOut size={18} aria-hidden="true" /> {signingOut ? 'Déconnexion…' : 'Se déconnecter'}
          </button>
        )}
      </header>
      {sessionError && (
        <div className="customer-session-error" role="alert">
          <p className="customer-error">{sessionError}</p>
          {customer === undefined && <button className="customer-text-action" onClick={loadSession}>Réessayer</button>}
        </div>
      )}
      {customer === undefined && !sessionError && <p role="status">Vérification de la session…</p>}
      {customer === null && <AccountForm onAuthenticated={setCustomer} offeredOrder={initialToken} />}
      {customer && <OrderHistory onExpired={expire} initialToken={initialToken} />}
    </main>
  );
}
