import { createHash, randomBytes } from 'node:crypto'
import { ApiError, checkoutAccountExists, formatOrder, formatStaffOrder, formatTrackingOrder, orderInput, transitions } from '../api-shared.mjs'

export async function createOrder(database, body, address, customer, listProducts, checkout = {}, orangeMoneyNumber = null) {
  const { name, requestId, lines } = orderInput({ ...body, name: body.name ?? customer?.name })
  const customerId = customer?.id ?? null
  const { phone = null, sessionHash, expires } = checkout
  const sorted = [...lines].sort((a, b) => a.id.localeCompare(b.id))
  const hash = createHash('sha256').update(JSON.stringify({ name, sorted, ...(phone && { phone }) })).digest('hex')
  const token = randomBytes(24).toString('base64url')
  const now = new Date().toISOString()

  // Price, availability, item snapshots and insertion are evaluated in one SQLite write.
  const insert = database.prepare(`
    WITH requested AS (
      SELECT key AS position, json_extract(value, '$.id') AS id,
        json_extract(value, '$.quantity') AS quantity, json_extract(value, '$.price') AS price
      FROM json_each(?)
    ),
    confirmed AS (
      SELECT requested.position, products.id, products.name, products.portion,
        requested.quantity, requested.price
      FROM requested JOIN products USING (id)
      WHERE products.available = 1 AND COALESCE(products.promoPrice, products.price) = requested.price
    )
    INSERT INTO orders (name, token, requestId, requestHash, status, total, items, createdAt, customerId, phone, orangeMoneyNumber)
    SELECT ?, ?, ?, ?, 'received', SUM(quantity * price),
      json_group_array(json_object('id', id, 'name', name, 'portion', portion,
        'quantity', quantity, 'price', price) ORDER BY position),
      ?, ?, ?, ?
    FROM confirmed
    WHERE ? IS NULL OR (
      NOT EXISTS (SELECT 1 FROM customers WHERE identifier = ?) AND
      NOT EXISTS (SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?)
    )
    HAVING COUNT(*) = ?
    ON CONFLICT(requestId) DO NOTHING RETURNING *
  `).bind(JSON.stringify(lines), name, token, requestId, hash, now, customerId, phone, orangeMoneyNumber,
    sessionHash ?? null, phone, sessionHash ?? null, Date.now(), lines.length)
  let order
  if (sessionHash) {
    const [created] = await database.batch([
      insert,
      database.prepare(`
        INSERT INTO customers (name, identifier, salt, passwordHash, hasPassword)
        SELECT name, phone, randomblob(16), randomblob(64), 0 FROM orders WHERE token = ?
      `).bind(token),
      database.prepare('UPDATE orders SET customerId = (SELECT id FROM customers WHERE identifier = ?) WHERE token = ?')
        .bind(phone, token),
      database.prepare(`
        INSERT INTO customer_sessions (tokenHash, customerId, expiresAt)
        SELECT ?, customerId, ? FROM orders WHERE token = ?
        ON CONFLICT(tokenHash) DO UPDATE SET customerId = excluded.customerId, expiresAt = excluded.expiresAt
      `).bind(sessionHash, expires, token),
    ])
    order = created.results[0]
  } else {
    order = await insert.first()
  }
  if (order) return { status: 201, order: formatOrder(order, address, true) }

  const existing = await database.prepare('SELECT * FROM orders WHERE requestId = ?').bind(requestId).first()
  if (existing) {
    const recovered = sessionHash && await database.prepare(
      'SELECT customerId FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?',
    ).bind(sessionHash, Date.now()).first()
    if (existing.requestHash !== hash || existing.customerId !== (recovered?.customerId ?? customerId)) {
      throw new ApiError(409, 'Cette référence correspond déjà à une autre demande.', { code: 'request_conflict' })
    }
    return { status: 200, order: formatOrder(existing, address, true) }
  }
  if (sessionHash && await database.prepare('SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?')
    .bind(sessionHash, Date.now()).first()) {
    throw new ApiError(409, 'Votre session a changé. Confirmez de nouveau.', { code: 'checkout_session' })
  }
  if (sessionHash && await database.prepare('SELECT 1 FROM customers WHERE identifier = ?').bind(phone).first()) {
    throw new ApiError(409, checkoutAccountExists, { code: 'checkout_account_exists' })
  }
  throw new ApiError(409, 'Les prix ou la disponibilité ont changé. Vérifiez votre panier avant de confirmer.', {
    code: 'catalog_changed', products: await listProducts(database),
  })
}

export async function claimOrder(database, token, customerId, address) {
  if (typeof token !== 'string' || !/^[\w-]{32}$/.test(token)) {
    throw new ApiError(400, 'Utilisez le lien privé de votre commande.')
  }
  const order = await database.prepare('UPDATE orders SET customerId = ? WHERE token = ? AND customerId IS NULL RETURNING *')
    .bind(customerId, token).first()
    ?? await database.prepare('SELECT * FROM orders WHERE token = ? AND customerId = ?').bind(token, customerId).first()
  if (!order) throw new ApiError(404, 'Commande introuvable.')
  return formatOrder(order, address, true)
}

export async function updateOrder(database, id, status, address) {
  const allowedFrom = Object.keys(transitions).filter((current) => transitions[current].includes(status))
  if (allowedFrom.length) {
    const slots = allowedFrom.map(() => '?').join(', ')
    const updated = await database.prepare(`UPDATE orders SET status = ?
      WHERE id = ? AND status IN (${slots})
        AND (? = 'cancelled' OR orangeMoneyNumber IS NULL OR paymentConfirmedAt IS NOT NULL)
      RETURNING *`).bind(status, id, ...allowedFrom, status).first()
    if (updated) return formatStaffOrder(updated, address)
  }
  const order = await database.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()
  if (!order) throw new ApiError(404, 'Commande introuvable.')
  if (order.status === status) return formatStaffOrder(order, address)
  if (status !== 'cancelled' && order.orangeMoneyNumber && !order.paymentConfirmedAt) {
    throw new ApiError(409, 'Validez le paiement Orange Money avant de lancer la préparation.')
  }
  throw new ApiError(409, 'Ce changement d’état est indisponible. Actualisez les commandes.')
}

export async function reportPayment(database, token, reference, address) {
  const order = await database.prepare(`UPDATE orders SET paymentReference = ?
    WHERE token = ? AND orangeMoneyNumber IS NOT NULL AND status = 'received' AND paymentConfirmedAt IS NULL
    RETURNING *`).bind(reference, token).first()
  if (order) return formatTrackingOrder(order, address)
  const existing = await database.prepare('SELECT 1 FROM orders WHERE token = ?').bind(token).first()
  if (!existing) throw new ApiError(404, 'Commande introuvable.')
  throw new ApiError(409, 'Cette commande ne peut plus recevoir de référence de paiement.')
}

export async function confirmPayment(database, id, reference, address) {
  const order = await database.prepare(`UPDATE orders SET paymentConfirmedAt = ?
    WHERE id = ? AND orangeMoneyNumber IS NOT NULL AND status = 'received'
      AND paymentReference = ? AND paymentConfirmedAt IS NULL
      AND NOT EXISTS (SELECT 1 FROM orders WHERE paymentReference = ? AND paymentConfirmedAt IS NOT NULL)
    RETURNING *`).bind(new Date().toISOString(), id, reference, reference).first()
  if (order) return formatStaffOrder(order, address)

  const existing = await database.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()
  if (!existing) throw new ApiError(404, 'Commande introuvable.')
  if (!existing.orangeMoneyNumber || existing.status === 'cancelled' || existing.paymentReference !== reference) {
    throw new ApiError(409, 'La référence de paiement n’est plus disponible. Actualisez la commande.')
  }
  if (existing.paymentConfirmedAt) return formatStaffOrder(existing, address)
  throw new ApiError(409, 'Ce transfert a déjà été validé pour une autre commande.')
}
