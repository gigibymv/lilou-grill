import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check, ClipboardList, Fish, ImageOff,
  LogOut, Pencil, Plus, RefreshCw, X,
} from 'lucide-react';
import { api, discount, money, orderStatus, portionText, statuses } from './shared.js';
import { productPhoto } from './product-photo.js';
import './admin.css';

const nextStatuses = {
  received: { status: 'preparing', label: 'Préparer' },
  preparing: { status: 'ready', label: 'Marquer prête' },
  ready: { status: 'collected', label: 'Marquer retirée' },
};

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short',
  timeStyle: 'short',
});

function Login({ checking, connectionError, onCheck, onLogin }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onLogin(password);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lg-admin-login" aria-labelledby="admin-title">
      <h1 className="page-title" id="admin-title">Espace équipe</h1>
      {checking ? <p role="status">Vérification de la session…</p> : (
        connectionError ? (
          <>
            <p role="alert">{connectionError}</p>
            <button className="lg-admin-primary action-button" type="button" onClick={onCheck}>Réessayer</button>
          </>
        ) : (
          <form onSubmit={submit}>
            <label htmlFor="admin-password">Mot de passe</label>
            <input id="admin-password" type="password" required autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} />
            {error && <p className="lg-admin-error" role="alert">{error}</p>}
            <button className="lg-admin-primary action-button" disabled={busy} type="submit">
              {busy ? 'Connexion…' : 'Se connecter'}
            </button>
          </form>
        )
      )}
    </section>
  );
}

function OrderCard({ order, onUpdate }) {
  const [confirmation, setConfirmation] = useState(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const returnButton = useRef(null);
  const referenceField = useRef(null);
  const confirmationTrigger = useRef(null);
  const card = useRef(null);
  const wasConfirming = useRef(false);
  const next = nextStatuses[order.status];
  const payment = order.payment;
  const refund = payment?.refund;
  const awaitingPayment = order.status === 'received' && payment && !payment.confirmedAt;

  const cancelled = order.status === 'cancelled';
  const action = confirmation && confirmation.version === order.statusVersion ? confirmation.action : null;
  const confirmations = {
    cancelled: {
      text: payment?.confirmedAt && !payment.demo
        ? 'Annuler cette commande payée ? Le remboursement restera à traiter dans Orange Money.'
        : 'Annuler cette commande ?',
      label: 'Confirmer l’annulation', danger: true,
    },
    collected: { text: 'Le client a bien retiré sa commande ? Cette étape est définitive.', label: 'Confirmer le retrait' },
    reactivate: { text: `Retour au statut « ${statuses[order.cancelledFrom ?? 'received']} ».`, label: 'Confirmer la réactivation' },
    'record-refund': {
      text: `Confirmez-vous avoir vérifié dans Orange Money le remboursement de ${money(order.total)} ? Il ne sera plus possible de réactiver cette commande.`,
      label: 'Confirmer le remboursement',
    },
    'staff-reference': { label: 'Valider avec cette référence' },
  };

  useLayoutEffect(() => {
    if (action === 'staff-reference') referenceField.current?.focus({ preventScroll: true });
    else if (action) returnButton.current?.focus({ preventScroll: true });
    else if (wasConfirming.current && confirmationTrigger.current) {
      card.current?.querySelector('[data-order-action="' + confirmationTrigger.current + '"]')
        ?.focus({ preventScroll: true });
    }
    wasConfirming.current = Boolean(action);
  }, [action]);

  async function update(status, input) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (await onUpdate(order, status, input)) setConfirmation(null);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function ask(action) {
    confirmationTrigger.current = action;
    if (action === 'staff-reference') setReference('');
    setConfirmation({ action, version: order.statusVersion });
  }

  return (
    <article ref={card} className="lg-admin-order">
      <header className="lg-admin-order-heading">
        <h3>Commande {order.number}</h3>
        <span className={`lg-admin-state lg-admin-state-${awaitingPayment ? 'payment' : order.status}`}>{orderStatus(order)}</span>
        <div>
          <p>{order.name}, {' '}
            <time dateTime={order.createdAt}>{dateFormatter.format(new Date(order.createdAt))}</time>
          </p>
          {order.phone && <a className="lg-admin-order-phone" href={`tel:${order.phone}`}>{order.phone}</a>}
        </div>
      </header>
      <ul className="lg-admin-order-items">
        {order.items.map((item) => (
          <li key={item.id}>
            <span><strong>{item.quantity} ×</strong> {item.name}
              <small>{portionText(item.portion)}</small>
            </span>
            <span>{money(item.quantity * item.price)}</span>
          </li>
        ))}
      </ul>
      <div className="lg-admin-order-total">
        <span>{payment ? payment.confirmedAt ? 'Payé par Orange Money' : 'Total Orange Money' : 'Total à payer sur place'}</span>
        <strong>{money(order.total)}</strong>
      </div>
      {payment?.reference && <p className="lg-admin-payment-info">Référence Orange Money <strong>{payment.reference}</strong>
        {payment.source === 'staff' && ' (saisie par l’équipe)'}</p>}
      {awaitingPayment && <p className="lg-admin-payment-info">{payment.reference
        ? payment.demo ? 'Référence de démonstration.' : 'Vérifiez le montant et la référence dans votre compte Orange Money. Si elle est erronée, saisissez celle que vous avez vérifiée.'
        : 'Le client n’a pas transmis de référence. Saisissez celle que vous avez vérifiée dans Orange Money.'}</p>}
      {refund && <p className="lg-admin-payment-info">{refund.status === 'recorded'
        ? `Remboursement consigné le ${dateFormatter.format(new Date(refund.recordedAt))}. Cette commande ne peut plus être réactivée.`
        : 'Remboursement à traiter : effectuez-le dans Orange Money, puis consignez-le ici.'}</p>}
      {(next || cancelled) && (!cancelled || refund?.status !== 'recorded') && (
        <div className="lg-admin-order-actions">
          {action === 'staff-reference' ? (
            <form className="lg-admin-reference-form" onSubmit={(event) => {
              event.preventDefault();
              if (reference.trim()) update('staff-reference', reference.trim());
            }}>
              <label htmlFor={`staff-reference-${order.id}`}>Référence vérifiée dans Orange Money</label>
              <input ref={referenceField} id={`staff-reference-${order.id}`} value={reference} maxLength={80}
                autoComplete="off" required disabled={busy} aria-describedby={`staff-reference-help-${order.id}`}
                onChange={(event) => setReference(event.target.value)} />
              <p id={`staff-reference-help-${order.id}`}>
                Elle remplace la référence du client et valide le paiement. Vérifiez le montant {money(order.total)} avant de continuer.
              </p>
              <div>
                <button className="lg-admin-secondary action-button action-button--paper" type="button"
                  disabled={busy} onClick={() => setConfirmation(null)}>Revenir</button>
                <button className="lg-admin-primary action-button" type="submit" disabled={busy || !reference.trim()}>
                  {busy ? 'Validation…' : confirmations['staff-reference'].label}
                </button>
              </div>
            </form>
          ) : action ? (
            <>
              <p>{action === 'reactivate' ? `Retour au statut «\u00a0${statuses[order.cancelledFrom ?? 'received']}\u00a0».` :
                confirmations[action].text}</p>
              <button ref={returnButton} className="lg-admin-secondary action-button action-button--paper" type="button"
                disabled={busy} onClick={() => setConfirmation(null)}>Revenir</button>
              <button className={confirmations[action].danger ? 'lg-admin-danger action-button action-button--danger' : 'lg-admin-primary action-button'}
                type="button" disabled={busy} onClick={() => update(action)}>
                {busy ? 'Mise à jour…' : confirmations[action].label}
              </button>
            </>
          ) : cancelled ? (
            <>
              {refund?.status === 'due' && (
                <button className="lg-admin-secondary action-button action-button--paper" type="button"
                  disabled={busy} data-order-action="record-refund" onClick={() => ask('record-refund')}>Consigner le remboursement</button>
              )}
              <button className="lg-admin-primary action-button" type="button"
                disabled={busy} data-order-action="reactivate" onClick={() => ask('reactivate')}>Réactiver la commande</button>
            </>
          ) : (
            <>
              <button className="lg-admin-secondary action-button action-button--paper" type="button"
                disabled={busy} data-order-action="cancelled" onClick={() => ask('cancelled')}>Annuler</button>
              {awaitingPayment ? (
                <>
                  <button className={payment.reference ? 'lg-admin-secondary action-button action-button--paper' : 'lg-admin-primary action-button'}
                    type="button" disabled={busy} data-order-action="staff-reference" onClick={() => ask('staff-reference')}>
                    {payment.reference ? 'Saisir une autre référence' : 'Saisir la référence vérifiée'}
                  </button>
                  {payment.reference && (
                    <button className="lg-admin-primary action-button" type="button" disabled={busy}
                      onClick={() => update('confirm-payment')}>
                      {busy ? 'Validation…' : 'Valider le paiement'}
                    </button>
                  )}
                </>
              ) : (
                <button className="lg-admin-primary action-button" type="button" disabled={busy}
                  data-order-action={next.status === 'collected' ? 'collected' : undefined}
                  onClick={() => next.status === 'collected' ? ask('collected') : update(next.status)}>
                  {busy ? 'Mise à jour…' : next.label}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </article>
  );
}

function Orders({ orders, onUpdate, onConfirmPayment, onRecordRefund }) {
  const [archive, setArchive] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const title = useRef(null);
  const visible = orders.filter((order) => archive ? !nextStatuses[order.status] : nextStatuses[order.status]);

  useEffect(() => {
    if (feedback?.focus) title.current?.focus();
  }, [feedback]);

  async function update(order, status, input) {
    setFeedback(null);
    const { id, statusVersion: expectedVersion } = order;
    try {
      const updated = status === 'confirm-payment'
        ? await onConfirmPayment(id, { reference: order.payment.reference, expectedVersion })
        : status === 'staff-reference'
          ? await onConfirmPayment(id, { reference: input, staffReference: true, expectedVersion })
          : status === 'record-refund'
            ? await onRecordRefund(id, { verified: true, expectedVersion })
            : await onUpdate(id, { status, expectedVersion });
      if (status === 'confirm-payment') {
        setFeedback({ text: `Paiement de la commande ${updated.number} validé.` });
      } else if (status === 'staff-reference') {
        setFeedback({ text: `Paiement de la commande ${updated.number} validé avec la référence ${updated.payment.reference} saisie par l’équipe.` });
      } else if (status === 'record-refund') {
        setFeedback({ text: `Remboursement de la commande ${updated.number} consigné.`, focus: true });
      } else if (status === 'collected') {
        setFeedback({ text: `Commande ${updated.number} retirée.`, focus: true });
      } else if (status === 'reactivate') {
        setArchive(false);
        setFeedback({ text: `Commande ${updated.number} réactivée. Statut «\u00a0${statuses[updated.status]}\u00a0».`, focus: true });
      } else if (status === 'cancelled') {
        setFeedback({ text: `Commande ${updated.number} annulée.`, focus: true });
      }
      return true;
    } catch (failure) {
      setFeedback({ text: failure.message, error: true });
      return false;
    }
  }

  return (
    <>
      <div className="lg-admin-section-heading">
        <h2 ref={title} tabIndex={-1}>{archive ? 'Historique' : 'Commandes actives'}</h2>
        <div className="lg-admin-toggle" aria-label="Afficher les commandes">
          <button type="button" aria-pressed={!archive} onClick={() => setArchive(false)}>Actives</button>
          <button type="button" aria-pressed={archive} onClick={() => setArchive(true)}>Historique</button>
        </div>
      </div>
      {feedback && <p className={feedback.error ? 'lg-admin-error' : 'lg-admin-feedback'}
        role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      {visible.length ? (
        <div className="lg-admin-order-grid">
          {visible.map((order) => <OrderCard key={order.id} order={order} onUpdate={update} />)}
        </div>
      ) : (
        <div className="lg-admin-empty">
          <ClipboardList size={27} aria-hidden="true" />
          <p>{archive ? 'Aucune commande terminée.' : 'Aucune commande en cours.'}</p>
        </div>
      )}
    </>
  );
}

const newProduct = { name: '', description: '', image: '', portion: '', price: '', promoPrice: '', available: true, category: 'main' };

function ProductForm({ product, onClose, onSave }) {
  const [values, setValues] = useState(product || newProduct);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const nameField = useRef(null);
  const photoField = useRef(null);

  useEffect(() => { nameField.current?.focus(); }, []);
  useEffect(() => {
    const url = photo ? URL.createObjectURL(photo) : '';
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo]);

  function change(event) {
    const { name, type, checked, value } = event.target;
    if (name === 'image' && photo) clearUpload();
    setValues((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
  }

  function clearUpload() {
    setPhoto(null);
    photoField.current.value = '';
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const { name, description, image, portion, price, promoPrice, available, category } = values;
    if (promoPrice !== '' && promoPrice != null && Number(promoPrice) >= Number(price)) {
      setError('Le prix promotionnel doit être inférieur au prix habituel.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const encoded = photo ? await productPhoto(photo) : null;
      await onSave(product?.id, {
        name: name.trim(),
        description: description.trim(),
        image: image.trim(),
        portion: portion.trim(),
        price: Number(price),
        promoPrice: promoPrice === '' || promoPrice == null ? null : Number(promoPrice),
        available,
        category,
        ...(encoded ? { photo: encoded } : {}),
      });
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  return (
    <form className="lg-admin-product-form" onSubmit={submit} aria-labelledby="lg-product-form-title">
      <div className="lg-admin-section-heading">
        <h3 id="lg-product-form-title">{product ? 'Modifier le produit' : 'Nouveau produit'}</h3>
        <button className="lg-admin-icon-button" type="button" onClick={onClose} disabled={busy}
          aria-label="Fermer le formulaire"><X size={20} aria-hidden="true" /></button>
      </div>
      <div className="lg-admin-fields">
        <label>Nom du produit
          <input ref={nameField} name="name" value={values.name} onChange={change} required maxLength={100} />
        </label>
        <label>Portion
          <input name="portion" value={values.portion} onChange={change} required maxLength={100} placeholder="Ex. 1 portion, 350 g" />
        </label>
        <label className="lg-admin-field-wide">Catégorie
          <select name="category" value={values.category || 'main'} onChange={change}>
            <option value="main">Plat</option>
            <option value="side">Accompagnement</option>
          </select>
        </label>
        <label className="lg-admin-field-wide">Description
          <textarea name="description" value={values.description} onChange={change} maxLength={400} rows={3} />
        </label>
        <div className="lg-admin-photo lg-admin-field-wide">
          <label className="lg-admin-photo-picker">
            <span>Photo du produit</span>
            <input ref={photoField} className="sr-only" type="file" name="photo" accept="image/*" disabled={busy}
              onChange={(event) => {
                setPhoto(event.currentTarget.files[0] ?? null);
                setError('');
              }} />
            <span className="lg-admin-secondary action-button action-button--paper" aria-hidden="true">
              {photo || values.image ? 'Choisir une autre photo' : 'Choisir une photo'}
            </span>
          </label>
          {(preview || values.image) && (
            <div className="lg-admin-photo-preview">
              <ProductImage key={preview || values.image} src={preview || values.image} />
              <button className="lg-admin-secondary action-button action-button--paper" type="button" disabled={busy} onClick={() => {
                clearUpload();
                setValues((current) => ({ ...current, image: '' }));
              }}>Retirer la photo</button>
            </div>
          )}
          <details>
            <summary>Utiliser un lien</summary>
            <label>Adresse de la photo
              <input name="image" value={values.image} onChange={change} disabled={busy}
                maxLength={2000} placeholder="https://…" />
            </label>
          </details>
        </div>
        <label>Prix habituel (F CFA)
          <input name="price" type="number" value={values.price} onChange={change} required min={1} max={10000000} step={1} />
        </label>
        <label>Prix promotionnel (F CFA)
          <input name="promoPrice" type="number" value={values.promoPrice ?? ''} onChange={change} min={1} max={10000000} step={1} />
        </label>
        <label className="lg-admin-checkbox lg-admin-field-wide">
          <input name="available" type="checkbox" checked={values.available} onChange={change} />
          Disponible à la commande
        </label>
      </div>
      {error && <p className="lg-admin-error" role="alert">{error}</p>}
      <div className="lg-admin-form-actions">
        <button className="lg-admin-secondary action-button action-button--paper" type="button" onClick={onClose} disabled={busy}>Annuler</button>
        <button className="lg-admin-primary action-button" type="submit" disabled={busy}>
          <Check size={17} aria-hidden="true" /> {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </form>
  );
}

function ProductImage({ src }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="lg-admin-product-image">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : <ImageOff size={20} aria-hidden="true" />}
    </span>
  );
}

function Products({ products, onSave }) {
  const [editor, setEditor] = useState(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (editor === null && trigger.current) {
      trigger.current.focus();
      trigger.current = null;
    }
  }, [editor]);

  function startEditing(event, product) {
    trigger.current = event.currentTarget;
    setEditor(product);
  }

  return (
    <>
      <div className="lg-admin-section-heading">
        <h2>Catalogue</h2>
        <button className="lg-admin-primary action-button" type="button" disabled={editor !== null}
          onClick={(event) => startEditing(event, {})}>
          <Plus size={17} aria-hidden="true" /> Ajouter un produit
        </button>
      </div>
      {editor && <ProductForm key={editor.id ?? 'new'} product={editor.id ? editor : null}
        onClose={() => setEditor(null)} onSave={onSave} />}
      {products.length ? (
        <ul className="lg-admin-products">
          {products.map((product) => (
            <li key={product.id} className="lg-admin-product">
              <ProductImage key={product.image} src={product.image} />
              <span className="lg-admin-product-name">
                <strong>{product.name}</strong>
                <small>{product.category === 'side' ? 'Accompagnement, ' : ''}{portionText(product.portion)}</small>
              </span>
              <span className={`lg-admin-state lg-admin-state-${product.available ? 'ready' : 'cancelled'}`}>
                {product.available ? 'Disponible' : 'Indisponible'}
              </span>
              <span className="lg-admin-product-price">
                <strong>{money(product.promoPrice ?? product.price)}</strong>
                {product.promoPrice != null && <small><s>{money(product.price)}</s> ({discount(product)})</small>}
              </span>
              <button className="lg-admin-icon-button" type="button" onClick={(event) => startEditing(event, product)}
                disabled={editor !== null} aria-label={`Modifier ${product.name}`}>
                <Pencil size={17} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="lg-admin-empty"><Fish size={27} aria-hidden="true" /><p>Aucun produit dans le catalogue.</p></div>
      )}
    </>
  );
}

export default function Admin() {
  const [session, setSession] = useState('checking');
  const [tab, setTab] = useState('orders');
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  const checkSession = useCallback(async () => {
    setSession('checking');
    setError('');
    try {
      const data = await api('/api/admin/session');
      setSession(data.authenticated ? 'active' : 'signed-out');
    } catch (failure) {
      setError(failure.message);
      setSession('failed');
    }
  }, []);

  useEffect(() => { checkSession(); }, [checkSession]);

  useEffect(() => {
    if (session !== 'active') return;
    let closed = false;
    let pending = false;
    const controller = new AbortController();
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const data = await api(`/api/admin/${tab}`, { signal: controller.signal });
        if (!closed) {
          setRecords({ tab, items: data[tab] });
          setError('');
        }
      } catch (failure) {
        if (closed) return;
        if (failure.status === 401) {
          setSession('signed-out');
          setRecords(null);
        } else {
          setError(failure.message);
        }
      } finally {
        pending = false;
      }
    }

    load();
    const timer = tab === 'orders' ? setInterval(load, 15000) : undefined;
    return () => {
      closed = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [session, tab, revision]);

  async function login(password) {
    await api('/api/admin/login', { method: 'POST', body: { password } });
    setError('');
    setActionError('');
    setSession('active');
  }

  async function logout() {
    setActionError('');
    setLoggingOut(true);
    try {
      await api('/api/admin/logout', { method: 'POST' });
      setRecords(null);
      setSession('signed-out');
    } catch (failure) {
      setActionError(failure.message);
    } finally {
      setLoggingOut(false);
    }
  }

  async function update(path, method, body, responseKey) {
    try {
      const data = await api(path, { method, body });
      const item = data[responseKey];
      setRecords((current) => {
        if (current?.tab !== tab) return current;
        const items = current.items.some((record) => record.id === item.id)
          ? current.items.map((record) => record.id === item.id ? item : record)
          : [...current.items, item];
        return { tab, items };
      });
      setRevision((current) => current + 1);
      return item;
    } catch (failure) {
      if (failure.status === 401) {
        setSession('signed-out');
        setRecords(null);
      }
      if (failure.status === 409) setRevision((current) => current + 1);
      throw failure;
    }
  }

  function switchTab(target) {
    if (target === tab) return;
    setError('');
    setTab(target);
  }

  const visible = records?.tab === tab ? records.items : null;

  return (
    <main id="contenu" className="layout lg-admin">
      {session !== 'active' ? (
        <Login checking={session === 'checking'} connectionError={session === 'failed' ? error : ''}
          onCheck={checkSession} onLogin={login} />
      ) : (
        <>
          <header className="lg-admin-heading">
            <h1 className="page-title">Espace équipe</h1>
            <button className="lg-admin-secondary action-button action-button--paper" type="button" onClick={logout} disabled={loggingOut}>
              <LogOut size={17} aria-hidden="true" /> Se déconnecter
            </button>
          </header>
          {actionError && <p className="lg-admin-error" role="alert">{actionError}</p>}
          <div className="lg-admin-navigation">
            <nav aria-label="Tableau de bord">
              <button type="button" aria-current={tab === 'orders' ? 'page' : undefined} onClick={() => switchTab('orders')}>
                <ClipboardList size={18} aria-hidden="true" /> Commandes
              </button>
              <button type="button" aria-current={tab === 'products' ? 'page' : undefined} onClick={() => switchTab('products')}>
                <Fish size={18} aria-hidden="true" /> Catalogue
              </button>
            </nav>
            <button className="lg-admin-icon-button" type="button" aria-label="Actualiser" title="Actualiser"
              onClick={() => setRevision((current) => current + 1)}>
              <RefreshCw size={18} aria-hidden="true" />
            </button>
          </div>
          {error && <p className="lg-admin-error" role="alert">{error}</p>}
          {!visible && !error && <p role="status">Chargement…</p>}
          {visible && (tab === 'orders' ? (
            <Orders orders={visible}
              onUpdate={(id, change) => update(`/api/admin/orders/${id}`, 'PATCH', change, 'order')}
              onConfirmPayment={(id, confirmation) => update(`/api/admin/orders/${id}/payment`, 'PUT', confirmation, 'order')}
              onRecordRefund={(id, change) => update(`/api/admin/orders/${id}/refund`, 'PUT', change, 'order')} />
          ) : (
            <Products products={visible} onSave={(id, product) => (
              update(id ? `/api/admin/products/${id}` : '/api/admin/products', id ? 'PATCH' : 'POST', product, 'product')
            )} />
          ))}
        </>
      )}
    </main>
  );
}
