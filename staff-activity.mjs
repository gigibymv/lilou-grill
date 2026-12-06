import { ApiError, requiredText } from './api-shared.mjs'

const hour = 3_600_000
const day = 24 * hour
const periods = new Set(['1', '7', '30'])
const pageSize = 25

// Douala is UTC+01:00 throughout the year.
function reportingPeriod(value, now = Date.now()) {
  if (!periods.has(value)) throw new ApiError(400, 'Choisissez une période valide.')
  const days = Number(value)
  const localMidnight = Math.floor((now + hour) / day) * day
  const firstDay = localMidnight - (days - 1) * day
  return {
    days,
    from: new Date(firstDay - hour).toISOString(),
    until: new Date(localMidnight + day - hour).toISOString(),
    buckets: Array.from({ length: days === 1 ? 24 : days }, (_, index) => {
      const local = new Date(firstDay + index * (days === 1 ? hour : day))
      return local.toISOString().slice(0, days === 1 ? 13 : 10)
    }),
  }
}

async function overview(batch, period) {
  const { days, from, until, buckets } = reportingPeriod(period)
  const [queue, totals, trend, products] = await batch([
    [`
      SELECT
        COUNT(*) FILTER (WHERE status = 'received' AND orangeMoneyNumber IS NOT NULL
          AND paymentConfirmedAt IS NULL AND paymentReference IS NOT NULL) AS verify,
        COUNT(*) FILTER (WHERE status = 'received' AND orangeMoneyNumber IS NOT NULL
          AND paymentConfirmedAt IS NULL AND paymentReference IS NULL) AS awaiting,
        COUNT(*) FILTER (WHERE status = 'received'
          AND (orangeMoneyNumber IS NULL OR paymentConfirmedAt IS NOT NULL)) AS start,
        COUNT(*) FILTER (WHERE status = 'preparing') AS preparing,
        COUNT(*) FILTER (WHERE status = 'ready') AS ready
      FROM orders WHERE status IN ('received', 'preparing', 'ready')
    `],
    [`
      SELECT COUNT(*) FILTER (WHERE status != 'cancelled') AS orders,
        COUNT(*) FILTER (WHERE status = 'collected') AS collected,
        COALESCE(SUM(total) FILTER (WHERE status = 'collected'), 0) AS sales,
        COUNT(DISTINCT customerId) FILTER (WHERE status != 'cancelled') AS clients
      FROM orders WHERE createdAt >= ? AND createdAt < ?
    `, from, until],
    [`
      SELECT strftime(?, createdAt, '+1 hour') AS bucket, SUM(total) AS sales
      FROM orders WHERE createdAt >= ? AND createdAt < ? AND status = 'collected'
      GROUP BY bucket
    `, days === 1 ? '%Y-%m-%dT%H' : '%Y-%m-%d', from, until],
    [`
      WITH sold AS (
        SELECT json_extract(item.value, '$.id') AS productId,
          json_extract(item.value, '$.name') AS productName,
          json_extract(item.value, '$.quantity') AS portions,
          ROW_NUMBER() OVER (PARTITION BY json_extract(item.value, '$.id') ORDER BY o.id DESC) AS recency
        FROM orders AS o, json_each(o.items) AS item
        WHERE o.createdAt >= ? AND o.createdAt < ? AND o.status = 'collected'
      )
      SELECT productId AS id, MAX(productName) FILTER (WHERE recency = 1) AS name, SUM(portions) AS quantity
      FROM sold
      GROUP BY productId
      ORDER BY quantity DESC, name, id
      LIMIT 5
    `, from, until],
  ])
  const salesByBucket = new Map(trend.map(({ bucket, sales }) => [bucket, sales]))
  return {
    queue: queue[0],
    totals: totals[0],
    trend: buckets.map((bucket) => ({ bucket, sales: salesByBucket.get(bucket) ?? 0 })),
    products,
  }
}

const clientPhone = `substr(c.identifier, 1, 1) = '+' AND length(c.identifier) BETWEEN 2 AND 16
  AND substr(c.identifier, 2) NOT GLOB '*[^0-9]*'`

const clientStats = `
  c.id, c.name,
  CASE WHEN ${clientPhone} THEN c.identifier END AS phone,
  COUNT(*) FILTER (WHERE o.status != 'cancelled') AS orders,
  COUNT(*) FILTER (WHERE o.status = 'collected') AS collected,
  COALESCE(SUM(o.total) FILTER (WHERE o.status = 'collected'), 0) AS sales,
  MAX(o.createdAt) FILTER (WHERE o.status != 'cancelled') AS lastOrderAt
`

async function listClients(query, searchParams) {
  const search = (searchParams.get('q') ?? '').trim().slice(0, 100)
  const digits = /^[+\d\s().-]+$/.test(search) ? search.replace(/\D/g, '') : ''
  const page = Number(searchParams.get('page') ?? 1)
  if (!Number.isInteger(page) || page < 1 || page > 10000) throw new ApiError(400, 'Page invalide.')
  const clients = await query(`
    SELECT ${clientStats}
    FROM customers AS c LEFT JOIN orders AS o ON o.customerId = c.id
    WHERE ? = '' OR instr(lower(c.name), lower(?)) > 0
      OR (? != '' AND ${clientPhone} AND instr(c.identifier, ?) > 0)
    GROUP BY c.id
    ORDER BY lastOrderAt DESC, c.id DESC
    LIMIT ? OFFSET ?
  `, search, search, digits, digits, pageSize + 1, (page - 1) * pageSize)
  return { clients: clients.slice(0, pageSize), hasMore: clients.length > pageSize }
}

async function clientDetail(batch, id) {
  const [clients, orders, notes] = await batch([
    [`
      SELECT ${clientStats}
      FROM customers AS c LEFT JOIN orders AS o ON o.customerId = c.id
      WHERE c.id = ? GROUP BY c.id
    `, id],
    [`
      SELECT id, status, total, createdAt,
        (orangeMoneyNumber IS NOT NULL AND paymentConfirmedAt IS NULL) AS unpaid
      FROM orders WHERE customerId = ? ORDER BY id DESC LIMIT 15
    `, id],
    ['SELECT id, text, createdAt FROM customer_notes WHERE customerId = ? ORDER BY id DESC LIMIT 20', id],
  ])
  if (!clients.length) throw new ApiError(404, 'Client introuvable.')
  return { client: clients[0], orders, notes }
}

async function addNote(query, id, body) {
  const text = requiredText(body.text, 'La note', 500)
  const requestId = requiredText(body.requestId, 'La référence de la note', 36)
  const [note] = await query(`
    INSERT INTO customer_notes (customerId, requestId, text, createdAt)
    SELECT id, ?, ?, ? FROM customers WHERE id = ?
    ON CONFLICT(customerId, requestId) DO UPDATE SET requestId = excluded.requestId
    WHERE customer_notes.text = excluded.text
    RETURNING id, text, createdAt
  `, requestId, text, new Date().toISOString(), id)
  if (note) return note
  const [client] = await query('SELECT id FROM customers WHERE id = ?', id)
  if (!client) throw new ApiError(404, 'Client introuvable.')
  throw new ApiError(409, 'Cette référence est déjà utilisée pour une autre note.')
}

// Both runtimes call this only after authenticating an équipe session.
export async function staffActivity({ query, batch }, url, method, readBody) {
  const { pathname, searchParams } = url
  if (method === 'GET' && pathname === '/api/admin/overview') {
    return { status: 200, body: await overview(batch, searchParams.get('days') ?? '1') }
  }
  if (method === 'GET' && pathname === '/api/admin/clients') {
    return { status: 200, body: await listClients(query, searchParams) }
  }
  const route = /^\/api\/admin\/clients\/(\d{1,15})(\/notes)?$/.exec(pathname)
  if (method === 'GET' && route && !route[2]) {
    return { status: 200, body: await clientDetail(batch, Number(route[1])) }
  }
  if (method === 'POST' && route?.[2]) {
    return { status: 201, body: { note: await addNote(query, Number(route[1]), await readBody()) } }
  }
  return null
}
