import { createHash, randomBytes } from 'node:crypto'
import {
  ApiError, checkoutAccountExists, formatOrder, formatStaffOrder, formatTrackingOrder, orderInput, orderStatusUpdate,
  paymentConfirmationUpdate, refundUpdate, unchangedPayment, unchangedRefund, unchangedStaffOrder,
} from '../api-shared.mjs'

export async function createOrder(database, body, address, customer, listProducts, checkout = {}, orangeMoneyNumber = null) {
  const { name, requestId, lines } = orderInput({ ...body, name: body.name ?? customer?.name })
  const customerId = customer?.id ?? null
  const { phone = null, sessionHash, expires, guest = false } = checkout
  // A guest attempt keeps customerId NULL but stays tied to the anonymous session hash that started it.
  const accountHash = guest ? null : sessionHash
  const guestOwner = guest ? sessionHash ?? null : null
  const sorted = [...lines].sort((a, b) => a.id.localeCompare(b.id))
  const hash = createHash('sha256').update(JSON.stringify({ name, sorted, ...(phone && { phone }), ...(guest && { guest }) })).digest('hex')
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
    INSERT INTO orders (name, token, requestId, requestHash, status, total, items, createdAt, customerId, phone, orangeMoneyNumber,
      guestSessionHash)
    SELECT ?, ?, ?, ?, 'received', SUM(quantity * price),
      json_group_array(json_object('id', id, 'name', name, 'portion', portion,
        'quantity', quantity, 'price', price) ORDER BY position),
      ?, ?, ?, ?, ?
    FROM confirmed
    WHERE ? IS NULL OR (
      NOT EXISTS (SELECT 1 FROM customers WHERE identifier = ?) AND
      NOT EXISTS (SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?)
    )
    HAVING COUNT(*) = ?
    ON CONFLICT(requestId) DO NOTHING RETURNING *
  `).bind(JSON.stringify(lines), name, token, requestId, hash, now, customerId, phone, orangeMoneyNumber, guestOwner,
    accountHash ?? null, phone, accountHash ?? null, Date.now(), lines.length)
  let order
  if (accountHash) {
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
      `).bind(accountHash, expires, token),
    ])
    order = created.results[0]
  } else {
    order = await insert.first()
  }
  if (order) return { status: 201, order: formatOrder(order, address, true) }

  const existing = await database.prepare('SELECT * FROM orders WHERE requestId = ?').bind(requestId).first()
  if (existing) {
    const recovered = accountHash && await database.prepare(
      'SELECT customerId FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?',
    ).bind(accountHash, Date.now()).first()
    if (existing.requestHash !== hash || existing.customerId !== (recovered?.customerId ?? customerId) ||
        (existing.guestSessionHash ?? null) !== guestOwner) {
      throw new ApiError(409, 'Cette référence correspond déjà à une autre demande.', { code: 'request_conflict' })
    }
    return { status: 200, order: formatOrder(existing, address, true) }
  }
  if (accountHash && await database.prepare('SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?')
    .bind(accountHash, Date.now()).first()) {
    throw new ApiError(409, 'Votre session a changé. Confirmez de nouveau.', { code: 'checkout_session' })
  }
  if (accountHash && await database.prepare('SELECT 1 FROM customers WHERE identifier = ?').bind(phone).first()) {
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

export async function updateOrder(database, id, change, address) {
  const update = orderStatusUpdate(id, change)
  if (update) {
    const updated = await database.prepare(update.sql).bind(...update.bindings).first()
    if (updated) return formatStaffOrder(updated, address)
  }
  const order = await database.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()
  return unchangedStaffOrder(order, change, address)
}

export async function reportPayment(database, token, reference, address) {
  const order = await database.prepare(`UPDATE orders
    SET statusVersion = statusVersion + CASE WHEN paymentReference IS NOT ? THEN 1 ELSE 0 END,
      paymentReference = ?
    WHERE token = ? AND orangeMoneyNumber IS NOT NULL AND status = 'received' AND paymentConfirmedAt IS NULL
    RETURNING *`).bind(reference, reference, token).first()
  if (order) return formatTrackingOrder(order, address)
  const existing = await database.prepare('SELECT 1 FROM orders WHERE token = ?').bind(token).first()
  if (!existing) throw new ApiError(404, 'Commande introuvable.')
  throw new ApiError(409, 'Cette commande ne peut plus recevoir de référence de paiement.')
}

export async function confirmPayment(database, id, confirmation, address) {
  const update = paymentConfirmationUpdate(id, confirmation)
  const order = await database.prepare(update.sql).bind(...update.bindings).first()
  if (order) return formatStaffOrder(order, address)
  const existing = await database.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()
  return unchangedPayment(existing, confirmation, address)
}

export async function recordRefund(database, id, change, address) {
  const update = refundUpdate(id, change)
  const order = await database.prepare(update.sql).bind(...update.bindings).first()
  if (order) return formatStaffOrder(order, address)
  const existing = await database.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()
  return unchangedRefund(existing, change, address)
}
