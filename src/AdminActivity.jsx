import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, CalendarDays, ChartNoAxesColumn, ChefHat, CircleDollarSign,
  ClipboardList, Clock3, PackageCheck, Phone, Search, UsersRound, X,
} from 'lucide-react';
import { api, money, portions, statuses } from './shared.js';
import './admin-activity.css';

const count = new Intl.NumberFormat('fr-CM');
const date = new Intl.DateTimeFormat('fr-CM', { dateStyle: 'medium', timeZone: 'Africa/Douala' });
const dateTime = new Intl.DateTimeFormat('fr-CM', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Douala',
});
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export const serviceSteps = [
  { id: 'verify', label: 'Paiements à valider', icon: CircleDollarSign },
  { id: 'start', label: 'À préparer', icon: ClipboardList },
  { id: 'preparing', label: 'En préparation', icon: ChefHat },
  { id: 'ready', label: 'Prêtes au retrait', icon: PackageCheck },
  { id: 'awaiting', label: 'Références attendues', icon: Clock3 },
];

function useStaffResource(path, revision, onExpired, refreshMs) {
  const [response, setResponse] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const data = await api(path, { signal: controller.signal });
        if (!controller.signal.aborted) setResponse({ path, data });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.status === 401) onExpired();
        else setResponse((current) => ({ path, error: error.message, data: current?.path === path ? current.data : null }));
      } finally {
        pending = false;
      }
    }
    load();
    const timer = refreshMs ? setInterval(load, refreshMs) : undefined;
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [path, revision, onExpired, refreshMs]);

  return response?.path === path ? response : {};
}

function ResourceMessage({ data, error }) {
  if (error) return <p className="lg-admin-error" role="alert">{error}</p>;
  if (!data) return <p className="lg-activity-loading" role="status">Chargement…</p>;
  return null;
}

const periods = [{ value: '1', label: 'Aujourd’hui' }, { value: '7', label: '7 jours' }, { value: '30', label: '30 jours' }];

function bucketLabel(bucket) {
  if (bucket.length === 13) return `${Number(bucket.slice(-2))} h`;
  return shortDate.format(new Date(`${bucket}T12:00:00Z`));
}

function SalesChart({ trend }) {
  const peak = Math.max(...trend.map(({ sales }) => sales));
  if (!peak) return <p className="lg-activity-chart-empty">Aucune vente de commande retirée sur cette période.</p>;
  const axisStep = Math.ceil(peak / 2000) * 1000;
  const scale = axisStep * 2;
  const tickIndices = [0, Math.floor((trend.length - 1) / 3), Math.floor((trend.length - 1) * 2 / 3), trend.length - 1];

  return (
    <>
      <div className="lg-activity-chart" aria-hidden="true">
        <div className="lg-activity-axis">
          {[scale, axisStep, 0].map((tick) => <span key={tick}>{count.format(tick)}</span>)}
        </div>
        <div className="lg-activity-plot">
          <div className="lg-activity-bars">
            {trend.map(({ bucket, sales }) => (
              <div key={bucket} className="lg-activity-bar-slot" title={`${bucketLabel(bucket)} · ${money(sales)}`}>
                <span className="lg-activity-bar" style={{ height: sales ? `${sales / scale * 100}%` : 0 }} />
              </div>
            ))}
          </div>
          <div className="lg-activity-ticks">
            {tickIndices.map((index) => <span key={index}>{bucketLabel(trend[index].bucket)}</span>)}
          </div>
        </div>
      </div>
      <details className="lg-activity-chart-data">
        <summary>Voir les montants du graphique</summary>
        <dl>{trend.map(({ bucket, sales }) => (
          <div key={bucket}><dt>{bucketLabel(bucket)}</dt><dd>{money(sales)}</dd></div>
        ))}</dl>
      </details>
    </>
  );
}

export function Overview({ period, onPeriod, revision, onExpired, onOrders }) {
  const { data, error } = useStaffResource(`/api/admin/overview?days=${period}`, revision, onExpired, 15000);
  const totals = data?.totals;

  return (
    <div className="lg-activity">
      <section aria-labelledby="service-title" className="lg-activity-service">
        <div className="lg-activity-service-heading">
          <h2 id="service-title">Service en cours</h2>
          <button className="lg-activity-service-link" type="button" onClick={() => onOrders('active')}>
            Toutes les commandes <ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
        <ul className="lg-activity-service-steps">
          {serviceSteps.map(({ id, label, icon: Icon }) => (
            <li key={id}>
              <button type="button" className="lg-activity-service-step" onClick={() => onOrders(id)}
                data-attention={(id === 'verify' || id === 'start') && data?.queue[id] > 0 || undefined}>
                <Icon size={18} aria-hidden="true" />
                <span>{label}</span>
                <strong>{data ? count.format(data.queue[id]) : '–'}</strong>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="lg-activity-sales" aria-labelledby="sales-title">
        <div className="lg-admin-section-heading lg-activity-sales-heading">
          <h2 id="sales-title">Ventes en ligne</h2>
          <div className="lg-activity-period" role="group" aria-label="Période des ventes">
            {periods.map(({ value, label }) => <button key={value} type="button" aria-pressed={period === value}
              onClick={() => onPeriod(value)}>{label}</button>)}
          </div>
        </div>
        <ResourceMessage data={data} error={error} />
        <dl className="lg-activity-metrics">
          <div className="lg-activity-metric-main">
            <dt>Ventes des commandes retirées</dt><dd>{totals ? money(totals.sales) : '–'}</dd>
          </div>
          <div><dt>Commandes reçues</dt><dd>{totals ? count.format(totals.orders) : '–'}</dd></div>
          <div><dt>Panier moyen au retrait</dt><dd>{totals?.collected ? money(Math.round(totals.sales / totals.collected)) : '–'}</dd></div>
          <div><dt>Clients identifiés</dt><dd>{totals ? count.format(totals.clients) : '–'}</dd></div>
        </dl>
        <p className="lg-activity-qualification">Période basée sur la date de commande, heure de Douala. Les commandes annulées sont exclues.</p>
        {data && (
          <div className="lg-activity-report">
            <section aria-labelledby="trend-title">
              <h3 id="trend-title"><ChartNoAxesColumn size={19} aria-hidden="true" /> Évolution des ventes <small>F CFA</small></h3>
              <SalesChart trend={data.trend} />
            </section>
            <section aria-labelledby="top-products-title">
              <h3 id="top-products-title">Produits les plus vendus</h3>
              {data.products.length ? <ol className="lg-activity-top-products">
                {data.products.map(({ id, name, quantity }) => (
                  <li key={id}>
                    <div><span>{name}</span><strong>{portions(quantity)}</strong></div>
                    <span className="lg-activity-product-track" aria-hidden="true">
                      <span style={{ width: `${quantity / data.products[0].quantity * 100}%` }} />
                    </span>
                  </li>
                ))}
              </ol> : <p className="lg-activity-chart-empty">Les produits apparaissent après le premier retrait de la période.</p>}
            </section>
          </div>
        )}
      </section>
    </div>
  );
}

function dateLabel(value, clock = false) {
  return value ? (clock ? dateTime : date).format(new Date(value)) : '–';
}

function ClientDetail({ id, revision, onExpired, onClose }) {
  const dialog = useRef(null);
  const lastAttempt = useRef(null);
  const [draft, setDraft] = useState('');
  const [notes, setNotes] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noteError, setNoteError] = useState('');
  const { data, error } = useStaffResource(`/api/admin/clients/${id}`, revision, onExpired);

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);

  async function saveNote(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    if (lastAttempt.current?.text !== text) {
      lastAttempt.current = { text, requestId: crypto.randomUUID() };
    }
    setBusy(true);
    setNoteError('');
    setNotice('');
    try {
      const { note } = await api(`/api/admin/clients/${id}/notes`, { method: 'POST', body: lastAttempt.current });
      setNotes((current) => [note, ...current]);
      setDraft('');
      setNotice('Note ajoutée.');
      lastAttempt.current = null;
    } catch (failure) {
      if (failure.status === 401) onExpired();
      else setNoteError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const recentNotes = [...new Map([...(data?.notes ?? []), ...notes].map((note) => [note.id, note])).values()]
    .sort((a, b) => b.id - a.id).slice(0, 20);

  return (
    <dialog ref={dialog} className="lg-client-dialog" aria-labelledby="lg-client-name" onClose={onClose}>
      <header className="lg-client-dialog-header">
        <h2 id="lg-client-name">{data?.client.name ?? 'Fiche client'}</h2>
        <form method="dialog"><button className="lg-admin-icon-button" type="submit" aria-label="Fermer la fiche">
          <X size={22} aria-hidden="true" />
        </button></form>
      </header>
      <ResourceMessage data={data} error={error} />
      {data && (
        <div className="lg-client-dialog-content">
          {data.client.phone && <a className="lg-client-phone" href={`tel:${data.client.phone}`}>
            <Phone size={17} aria-hidden="true" /> {data.client.phone}
          </a>}
          <dl className="lg-client-stats">
            <div><dt>Commandes retirées</dt><dd>{count.format(data.client.collected)}</dd></div>
            <div><dt>Total des retraits</dt><dd>{money(data.client.sales)}</dd></div>
            <div><dt>Dernière commande</dt><dd>{dateLabel(data.client.lastOrderAt)}</dd></div>
          </dl>
          <section aria-labelledby="lg-client-orders">
            <h3 id="lg-client-orders">Dernières commandes</h3>
            {data.orders.length ? <ul className="lg-client-orders">
              {data.orders.map((order) => <li key={order.id}>
                <span><strong>LG-{String(order.id).padStart(4, '0')}</strong><time dateTime={order.createdAt}>{dateLabel(order.createdAt)}</time></span>
                <span><strong>{money(order.total)}</strong><small>{order.status === 'received' && order.unpaid ? 'Paiement attendu' : statuses[order.status]}</small></span>
              </li>)}
            </ul> : <p className="lg-activity-qualification">Aucune commande rattachée à ce client.</p>}
          </section>
          <section aria-labelledby="lg-client-notes">
            <h3 id="lg-client-notes">Notes d’équipe</h3>
            <form className="lg-client-note-form" onSubmit={saveNote}>
              <label className="sr-only" htmlFor="lg-client-note">Nouvelle note d’équipe</label>
              <textarea id="lg-client-note" placeholder="Ajouter une note de suivi…" rows={3} maxLength={500}
                value={draft} onChange={(event) => setDraft(event.target.value)} required disabled={busy} />
              <button className="lg-admin-primary action-button" type="submit" disabled={busy || !draft.trim()}>
                {busy ? 'Enregistrement…' : 'Ajouter la note'}
              </button>
            </form>
            {noteError && <p className="lg-admin-error" role="alert">{noteError}</p>}
            <p className="sr-only" role="status">{notice}</p>
            <ul className="lg-client-notes">{recentNotes.map((note) => (
              <li key={note.id}><time dateTime={note.createdAt}>{dateLabel(note.createdAt, true)}</time><p>{note.text}</p></li>
            ))}</ul>
          </section>
        </div>
      )}
    </dialog>
  );
}

export function Clients({ revision, onExpired }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const params = new URLSearchParams({ page, q: search });
  const { data, error } = useStaffResource(`/api/admin/clients?${params}`, revision, onExpired);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      setSearch(draft.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [draft]);

  return (
    <section className="lg-clients" aria-labelledby="clients-title">
      <div className="lg-admin-section-heading">
        <h2 id="clients-title">Clients</h2>
        <div className="lg-client-search">
          <Search size={18} aria-hidden="true" />
          <label className="sr-only" htmlFor="lg-client-search">Rechercher par nom ou téléphone</label>
          <input id="lg-client-search" type="search" placeholder="Nom ou téléphone"
            maxLength={100} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </div>
      </div>
      <ResourceMessage data={data} error={error} />
      {data?.clients.length ? (
        <ul className="lg-client-list">
          {data.clients.map((client) => (
            <li key={client.id}>
              <button type="button" aria-label={`Ouvrir la fiche de ${client.name}${client.phone ? `, ${client.phone}` : ''}`}
                onClick={() => setSelected(client.id)}>
                <span className="lg-client-person">
                  <span className="lg-client-avatar" aria-hidden="true">{client.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>
                  <span><strong>{client.name}</strong>{client.phone && <small>{client.phone}</small>}</span>
                </span>
                <span className="lg-client-last-order">
                  <small><CalendarDays size={13} aria-hidden="true" /> Dernière commande</small>
                  <span>{dateLabel(client.lastOrderAt)}</span>
                </span>
                <span className="lg-client-spend">
                  <strong>{money(client.sales)}</strong>
                  <small>{count.format(client.collected)} {client.collected === 1 ? 'retrait' : 'retraits'}</small>
                </span>
                <ArrowRight size={19} className="lg-client-row-arrow" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : data && <div className="lg-admin-empty"><UsersRound size={26} aria-hidden="true" />
        <p>{search ? 'Aucun client trouvé.' : 'Aucun compte client pour le moment.'}</p></div>}
      {(page > 1 || data?.hasMore) && (
        <div className="lg-client-pagination" aria-label="Pages de clients">
          <button className="lg-admin-secondary action-button action-button--paper" type="button" disabled={page === 1}
            onClick={() => setPage(page - 1)}>Précédente</button>
          <span>Page {page}</span>
          <button className="lg-admin-secondary action-button action-button--paper" type="button" disabled={!data?.hasMore}
            onClick={() => setPage(page + 1)}>Suivante</button>
        </div>
      )}
      {selected !== null && <ClientDetail key={selected} id={selected} revision={revision}
        onExpired={onExpired} onClose={() => setSelected(null)} />}
    </section>
  );
}
