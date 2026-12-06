import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check, ClipboardList, Fish, ImageOff, LayoutDashboard,
  LogOut, Pencil, Plus, RefreshCw, UsersRound, X,
} from 'lucide-react';
import { api, catalogLabelKey, discount, money, orderStatus, portionText, statuses, uniqueCatalogLabels } from './shared.js';
import CatalogPicker from './CatalogPicker.jsx';
import { productPhoto } from './product-photo.js';
import './admin.css';
import { Clients, Overview, serviceSteps } from './AdminActivity.jsx';

const nextStatuses = {
  received: { status: 'preparing', label: 'Préparer' },
  preparing: { status: 'ready', label: 'Marquer prête' },
  ready: { status: 'collected', label: 'Confirmer le retrait' },
};

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Africa/Douala',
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
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const returnButton = useRef(null);
  const confirmationTrigger = useRef(null);
  const wasConfirming = useRef(false);
  const next = nextStatuses[order.status];
  const payment = order.payment;
  const awaitingPayment = order.status === 'received' && payment && !payment.confirmedAt;

  const cancelled = order.status === 'cancelled';
  const action = confirmation && confirmation.version === order.statusVersion ? confirmation.action : null;

  useLayoutEffect(() => {
    if (action) returnButton.current?.focus({ preventScroll: true });
    else if (wasConfirming.current) confirmationTrigger.current?.focus({ preventScroll: true });
    wasConfirming.current = Boolean(action);
  }, [action]);

  async function update(status) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      if (await onUpdate(order, status)) setConfirmation(null);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  function ask(action) {
    setConfirmation({ action, version: order.statusVersion });
  }

  return (
    <article className="lg-admin-order" aria-labelledby={`team-order-${order.id}`}>
      <header className="lg-admin-order-heading">
        <h3 id={`team-order-${order.id}`}>Commande {order.number}</h3>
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
      {payment?.reference && <p className="lg-admin-payment-info">Référence Orange Money <strong>{payment.reference}</strong></p>}
      {awaitingPayment && <p className="lg-admin-payment-info">{payment.reference
        ? payment.demo ? 'Référence de démonstration.' : 'Vérifiez le montant et la référence dans votre compte Orange Money.'
        : 'Le client doit transmettre la référence du transfert.'}</p>}
      {(next || cancelled) && (
        <div className="lg-admin-order-actions">
          {action ? (
            <>
              <p>{cancelled ? `Retour au statut «\u00a0${statuses[order.cancelledFrom ?? 'received']}\u00a0».` :
                payment?.confirmedAt && !payment.demo
                  ? 'Annuler cette commande payée ? Le remboursement se fait dans Orange Money.'
                  : 'Annuler cette commande ?'}</p>
              <button ref={returnButton} className="lg-admin-secondary action-button action-button--paper" type="button"
                disabled={busy} onClick={() => setConfirmation(null)}>Revenir</button>
              <button className={cancelled ? 'lg-admin-primary action-button' : 'lg-admin-danger action-button action-button--danger'}
                type="button" disabled={busy} onClick={() => update(action)}>
                {busy ? 'Mise à jour…' : cancelled ? 'Confirmer la réactivation' : 'Confirmer l’annulation'}
              </button>
            </>
          ) : cancelled ? (
            <button ref={confirmationTrigger} className="lg-admin-primary action-button" type="button"
              disabled={busy} onClick={() => ask('reactivate')}>Réactiver la commande</button>
          ) : (
            <>
              <button ref={confirmationTrigger} className="lg-admin-secondary action-button action-button--paper" type="button"
                disabled={busy} onClick={() => ask('cancelled')}>Annuler</button>
              {awaitingPayment ? (
                <button className="lg-admin-primary action-button" type="button" disabled={busy || !payment.reference}
                  onClick={() => update('confirm-payment')}>
                  {busy ? 'Validation…' : 'Valider le paiement'}
                </button>
              ) : (
                <button className="lg-admin-primary action-button" type="button" disabled={busy} onClick={() => update(next.status)}>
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

function orderLane(order) {
  if (order.status !== 'received') return order.status;
  if (!order.payment || order.payment.confirmedAt) return 'start';
  return order.payment.reference ? 'verify' : 'awaiting';
}

function Orders({ orders, filter, onFilter, onUpdate, onConfirmPayment }) {
  const [feedback, setFeedback] = useState(null);
  const title = useRef(null);
  const archive = filter === 'archive';
  const lane = serviceSteps.find(({ id }) => id === filter);
  const visible = orders.filter((order) => {
    if (archive) return !nextStatuses[order.status];
    return filter === 'active' ? Boolean(nextStatuses[order.status]) : orderLane(order) === filter;
  });

  useEffect(() => {
    if (feedback?.focus) title.current?.focus();
  }, [feedback]);

  async function update(order, status) {
    setFeedback(null);
    try {
      const updated = status === 'confirm-payment'
        ? await onConfirmPayment(order.id, order.payment.reference)
        : await onUpdate(order.id, { status, expectedVersion: order.statusVersion });
      if (status === 'confirm-payment') {
        setFeedback({ text: `Paiement de la commande ${updated.number} validé.` });
      } else if (status === 'reactivate') {
        onFilter('active');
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
        <h2 ref={title} tabIndex={-1}>{archive ? 'Historique' : lane?.label ?? 'Commandes actives'}</h2>
      </div>
      <div className="lg-admin-toggle lg-admin-order-filters" role="group" aria-label="Afficher les commandes">
        {[{ id: 'active', label: 'Toutes les actives' }, ...serviceSteps, { id: 'archive', label: 'Historique' }]
          .map(({ id, label }) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => onFilter(id)}>{label}</button>)}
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
          <p>{archive ? 'Aucune commande terminée.' : filter === 'active' ? 'Aucune commande en cours.' : 'Aucune commande à cette étape.'}</p>
        </div>
      )}
    </>
  );
}

const newProduct = {
  name: '', description: '', image: '', portion: '', price: '', promoPrice: '', available: true,
  category: 'main', categoryLabel: '', family: '', subcategory: '',
};

const defaultCategories = { main: 'Plat', side: 'Accompagnement' };

function productCategoryLabel(product) {
  return product.categoryLabel || defaultCategories[product.category || 'main'];
}

function ProductForm({ product, products, onClose, onSave }) {
  const [values, setValues] = useState(product || newProduct);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const formTitle = useRef(null);
  const nameField = useRef(null);
  const photoField = useRef(null);
  const selectedCategory = productCategoryLabel(values);
  const categories = uniqueCatalogLabels([...Object.values(defaultCategories), ...products.map(productCategoryLabel)]);
  const inCategory = products.filter((item) =>
    catalogLabelKey(productCategoryLabel(item)) === catalogLabelKey(selectedCategory));
  const families = uniqueCatalogLabels(inCategory.map((item) => item.family));
  const subcategories = uniqueCatalogLabels(inCategory.filter((item) =>
    catalogLabelKey(item.family) === catalogLabelKey(values.family)).map((item) => item.subcategory));

  useLayoutEffect(() => {
    if (product) {
      formTitle.current?.focus({ preventScroll: true });
      nameField.current?.scrollIntoView({ block: 'nearest' });
    } else {
      nameField.current?.focus();
    }
  }, [product]);
  useEffect(() => {
    const url = photo ? URL.createObjectURL(photo) : '';
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo]);

  function change(event) {
    const { name, type, checked, value } = event.target;
    setValues((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
  }

  function chooseCategory(label) {
    if (label === selectedCategory) return;
    const category = label === defaultCategories.side ? 'side' : 'main';
    const categoryLabel = label === defaultCategories[category] ? '' : label;
    setValues((current) => ({ ...current, category, categoryLabel, family: '', subcategory: '' }));
  }

  function chooseFamily(family) {
    if (family === values.family) return;
    setValues((current) => ({ ...current, family, subcategory: '' }));
  }

  function clearUpload() {
    setPhoto(null);
    photoField.current.value = '';
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const { name, description, image, portion, price, promoPrice, available, category, categoryLabel, family, subcategory } = values;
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
        categoryLabel,
        family: family?.trim(),
        subcategory: subcategory?.trim(),
        ...(encoded ? { photo: encoded } : {}),
      });
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }

  const Heading = product ? 'h4' : 'h3';
  return (
    <form className="lg-admin-product-form" onSubmit={submit} aria-labelledby="lg-product-form-title">
      <div className="lg-admin-section-heading">
        <Heading ref={formTitle} id="lg-product-form-title" tabIndex={product ? -1 : undefined}>
          {product ? 'Modifier le produit' : 'Nouveau produit'}
        </Heading>
        <button className="lg-admin-icon-button" type="button" onClick={onClose} disabled={busy}
          aria-label="Fermer le formulaire"><X size={20} aria-hidden="true" /></button>
      </div>
      <div className="lg-admin-fields">
        <label>Nom du produit
          <input ref={nameField} name="name" value={values.name} onChange={change} required maxLength={100} />
        </label>
        <label>Portion (facultatif)
          <input name="portion" value={values.portion} onChange={change} maxLength={100} placeholder="Ex. 1 portion, 350 g" />
        </label>
        <CatalogPicker label="Catégorie" value={selectedCategory} options={categories}
          onSelect={chooseCategory} disabled={busy} fullWidth />
        <CatalogPicker label="Famille" value={values.family || ''} options={families} emptyLabel="Sans famille"
          onSelect={chooseFamily} disabled={busy} />
        <CatalogPicker label="Sous-catégorie" value={values.subcategory || ''} options={subcategories}
          emptyLabel={values.family ? 'Sans sous-catégorie' : 'Choisir une famille'} disabled={busy || !values.family}
          describedBy="lg-admin-variant-help"
          onSelect={(subcategory) => setValues((current) => ({ ...current, subcategory }))} />
        <p className="lg-admin-field-wide lg-admin-variant-help" id="lg-admin-variant-help">
          Pour proposer plusieurs prix, ajoutez un produit par prix dans la même famille et sous-catégorie.
        </p>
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
        </div>
        <label>Prix habituel (XOF)
          <input name="price" type="number" value={values.price} onChange={change} required min={1} max={10000000} step={1} />
        </label>
        <label>Prix promotionnel (XOF)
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
  const groups = new Map([
    ['plat', { title: 'Plats', products: [] }],
    ['accompagnement', { title: 'Accompagnements', products: [] }],
    ['boissons', { title: 'Boissons', products: [] }],
  ]);
  for (const product of products) {
    const title = productCategoryLabel(product);
    const key = catalogLabelKey(title);
    if (!groups.has(key)) groups.set(key, { title, products: [] });
    groups.get(key).products.push(product);
  }

  useLayoutEffect(() => {
    if (editor !== null || !trigger.current) return;
    const { button, rowTop } = trigger.current;
    trigger.current = null;
    const currentButton = button.id ? document.getElementById(button.id) : button;
    if (!currentButton?.isConnected) return;

    currentButton.focus({ preventScroll: true });
    const row = currentButton.closest('.lg-admin-product');
    if (row && rowTop !== undefined) {
      const { top, height } = row.getBoundingClientRect();
      const visibleTop = Math.max(0, Math.min(rowTop, window.innerHeight - height));
      window.scrollBy({ top: top - visibleTop, behavior: 'instant' });
    } else {
      currentButton.scrollIntoView({ block: 'nearest' });
    }
  }, [editor]);

  function startEditing(event, product) {
    const button = event.currentTarget;
    trigger.current = { button, rowTop: button.closest('.lg-admin-product')?.getBoundingClientRect().top };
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
      {editor && !editor.id && <ProductForm products={products}
        onClose={() => setEditor(null)} onSave={onSave} />}
      {products.length ? (
        <div className="lg-admin-product-groups">
          {[...groups].filter(([, group]) => group.products.length > 0).map(([key, group]) => (
            <section className="lg-admin-product-group" key={key} aria-label={group.title}>
              <h3>{group.title}</h3>
              <ul className="lg-admin-products">
                {group.products.map((product) => (
                  <li key={product.id} className="lg-admin-product">
                    <span className="lg-admin-product-name">
                      <strong>{product.name}</strong>
                      <small>{[product.categoryLabel || (product.category === 'side' && 'Accompagnement'), product.family, product.subcategory,
                        portionText(product.portion)].filter(Boolean).join(' · ')}</small>
                    </span>
                    <span className={`lg-admin-state lg-admin-state-${product.available ? 'ready' : 'cancelled'}`}>
                      {product.available ? 'Disponible' : 'Indisponible'}
                    </span>
                    <span className="lg-admin-product-price">
                      <strong>{money(product.promoPrice ?? product.price)}</strong>
                      {product.promoPrice != null && <small><s>{money(product.price)}</s> ({discount(product)})</small>}
                    </span>
                    <button className="lg-admin-icon-button" id={`lg-admin-edit-${product.id}`} type="button"
                      onClick={(event) => startEditing(event, product)} disabled={editor !== null} aria-label={[`Modifier ${product.name}`,
                        product.subcategory && portionText(product.portion),
                        product.subcategory && `à ${money(product.price)}`].filter(Boolean).join(', ')}>
                      <Pencil size={17} aria-hidden="true" />
                    </button>
                    {editor?.id === product.id && <ProductForm product={editor} products={products}
                      onClose={() => setEditor(null)} onSave={onSave} />}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="lg-admin-empty"><Fish size={27} aria-hidden="true" /><p>Aucun produit dans le catalogue.</p></div>
      )}
    </>
  );
}

export default function Admin() {
  const [session, setSession] = useState('checking');
  const [tab, setTab] = useState('overview');
  const [period, setPeriod] = useState('1');
  const [orderFilter, setOrderFilter] = useState('active');
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  const expire = useCallback(() => {
    setRecords(null);
    setSession('signed-out');
    setTab('overview');
    setPeriod('1');
    setOrderFilter('active');
    setError('');
  }, []);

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
    if (session !== 'active' || (tab !== 'orders' && tab !== 'products')) return;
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
          expire();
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
  }, [session, tab, revision, expire]);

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
      expire();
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
        expire();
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

  function openOrders(filter) {
    setOrderFilter(filter);
    switchTab('orders');
  }

  const visible = records?.tab === tab ? records.items : null;
  const usesRecords = tab === 'orders' || tab === 'products';

  return (
    <main id="contenu" className="layout lg-admin">
      {session !== 'active' ? (
        <Login checking={session === 'checking'} connectionError={session === 'failed' ? error : ''}
          onCheck={checkSession} onLogin={login} />
      ) : (
        <>
          <header className="lg-admin-heading">
            <h1 className="page-title">Espace équipe</h1>
            <div className="lg-admin-heading-actions">
              <button className="lg-admin-icon-button" type="button" aria-label="Actualiser" title="Actualiser"
                onClick={() => setRevision((current) => current + 1)}>
                <RefreshCw size={18} aria-hidden="true" />
              </button>
              <button className="lg-admin-secondary action-button action-button--paper lg-admin-logout" type="button"
                onClick={logout} disabled={loggingOut} aria-label="Se déconnecter" title="Se déconnecter">
                <LogOut size={17} aria-hidden="true" /> <span>Se déconnecter</span>
              </button>
            </div>
          </header>
          {actionError && <p className="lg-admin-error" role="alert">{actionError}</p>}
          <div className="lg-admin-navigation">
            <nav aria-label="Sections de l’espace équipe">
              {[
                { id: 'overview', icon: LayoutDashboard, label: 'Vue d’ensemble' },
                { id: 'orders', icon: ClipboardList, label: 'Commandes' },
                { id: 'clients', icon: UsersRound, label: 'Clients' },
                { id: 'products', icon: Fish, label: 'Catalogue' },
              ].map(({ id, icon: Icon, label }) => <button key={id} type="button"
                aria-current={tab === id ? 'page' : undefined} onClick={() => id === 'orders' ? openOrders('active') : switchTab(id)}>
                <Icon size={18} aria-hidden="true" /> {label}
              </button>)}
            </nav>
          </div>
          {tab === 'overview' && <Overview period={period} onPeriod={setPeriod} revision={revision}
            onExpired={expire} onOrders={openOrders} />}
          {tab === 'clients' && <Clients revision={revision} onExpired={expire} />}
          {error && <p className="lg-admin-error" role="alert">{error}</p>}
          {usesRecords && !visible && !error && <p role="status">Chargement…</p>}
          {visible && (tab === 'orders' ? (
            <Orders orders={visible} filter={orderFilter} onFilter={setOrderFilter}
              onUpdate={(id, change) => update(`/api/admin/orders/${id}`, 'PATCH', change, 'order')}
              onConfirmPayment={(id, reference) => update(`/api/admin/orders/${id}/payment`, 'PUT', { reference }, 'order')} />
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
