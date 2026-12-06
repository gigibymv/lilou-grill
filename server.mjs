import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { staffActivity } from './staff-activity.mjs'
import { fileURLToPath } from 'node:url'
import { demoProducts, demoSides, legacyDemoProductsSnapshot } from './seed.mjs'
import {
  ApiError, customerPhone, customerProfile, formatOrder, formatProduct, formatStaffOrder, formatTrackingOrder, hashPassword,
  checkoutAccountExists, invalidCustomerLogin, newCustomerPassword, orangeMoneyRecipient, orderInput, orderStatusUpdate,
  readPaymentReference, requiredText,
  unchangedStaffOrder, maxProductBodyBytes,
  productChanges, productFields, productPhotoHeaders, productPhotoRoute, productValues,
} from './api-shared.mjs'

const workspace = dirname(fileURLToPath(import.meta.url))
const sessionLength = 8 * 60 * 60 * 1000
const customerSessionLength = 30 * 24 * 60 * 60 * 1000
const staffCookie = { name: 'lilou_session', path: '/api/admin' }
const customerCookie = { name: 'lilou_customer', path: '/api' }
const loginWindow = 15 * 60 * 1000
const dummySalt = randomBytes(16)
const dummyHash = randomBytes(64)
const contentSecurityPolicy = "default-src 'self'; img-src 'self' https: http: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'"
const contentTypes = {
  '.avif': 'image/avif',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}

function digest(value) {
  return createHash('sha256').update(value).digest()
}

function send(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}

async function readJson(request, maxBytes = 65536) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new ApiError(415, 'Le format de la requête est invalide.')
  }

  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) {
      request.resume()
      throw new ApiError(413, 'La requête est trop volumineuse.')
    }
    chunks.push(chunk)
  }

  let value
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError(400, 'La requête est illisible.')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'Le contenu de la requête est invalide.')
  }
  return value
}

function seedDemoCatalog(database) {
  const existing = new Map(products(database).map((product) => [product.id, product]))
  const nextIds = new Set(demoProducts.map((product) => product.id))
  const retired = legacyDemoProductsSnapshot.filter((old) => {
    const current = existing.get(old.id)
    return current && !nextIds.has(old.id) && Object.entries(old).every(([key, value]) => current[key] === value)
  })
  const remove = database.prepare('DELETE FROM products WHERE id = ?')
  for (const product of retired) remove.run(product.id)
  const seeds = existing.size && !retired.length ? demoSides : demoProducts
  for (const product of seeds) {
    if (!existing.has(product.id)) insertProduct(database, product)
  }
}

function openDatabase(filename, demo) {
  if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true })
  const database = new DatabaseSync(filename)
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      portion TEXT NOT NULL,
      description TEXT NOT NULL,
      image TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price > 0),
      promoPrice INTEGER CHECK (promoPrice > 0 AND promoPrice < price),
      available INTEGER NOT NULL CHECK (available IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      requestId TEXT NOT NULL UNIQUE,
      requestHash TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('received', 'preparing', 'ready', 'collected', 'cancelled')),
      total INTEGER NOT NULL,
      items TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      tokenHash TEXT PRIMARY KEY,
      expiresAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      identifier TEXT NOT NULL UNIQUE,
      salt BLOB NOT NULL,
      passwordHash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customer_sessions (
      tokenHash TEXT PRIMARY KEY,
      customerId INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      expiresAt INTEGER NOT NULL
    );
  `)
  transaction(database, () => {
    const columns = database.prepare('PRAGMA table_info(orders)').all()
    if (!columns.some(({ name }) => name === 'customerId')) {
      database.exec('ALTER TABLE orders ADD COLUMN customerId INTEGER REFERENCES customers(id)')
    }
    if (!columns.some(({ name }) => name === 'phone')) {
      database.exec('ALTER TABLE orders ADD COLUMN phone TEXT')
    }
    if (!columns.some(({ name }) => name === 'cancelledFrom')) {
      database.exec("ALTER TABLE orders ADD COLUMN cancelledFrom TEXT CHECK (cancelledFrom IN ('received', 'preparing', 'ready'))")
    }
    if (!columns.some(({ name }) => name === 'statusVersion')) {
      database.exec('ALTER TABLE orders ADD COLUMN statusVersion INTEGER NOT NULL DEFAULT 0')
    }
    const customerColumns = database.prepare('PRAGMA table_info(customers)').all()
    if (customerColumns.some(({ name }) => name === 'email')) {
      database.exec('ALTER TABLE customers RENAME COLUMN email TO identifier')
    }
    if (!customerColumns.some(({ name }) => name === 'hasPassword')) {
      database.exec('ALTER TABLE customers ADD COLUMN hasPassword INTEGER NOT NULL DEFAULT 1 CHECK (hasPassword IN (0, 1))')
    }
    const productColumns = database.prepare('PRAGMA table_info(products)').all()
    if (!productColumns.some(({ name }) => name === 'category')) {
      database.exec("ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT 'main' CHECK (category IN ('main', 'side'))")
    }
    if (!productColumns.some(({ name }) => name === 'photo')) {
      database.exec('ALTER TABLE products ADD COLUMN photo TEXT')
    }
    if (!productColumns.some(({ name }) => name === 'family')) {
      database.exec(readFileSync(resolve(workspace, 'cloudflare/migrations/0007_product_families.sql'), 'utf8'))
    }
    if (!productColumns.some(({ name }) => name === 'categoryLabel')) {
      database.exec(readFileSync(resolve(workspace, 'cloudflare/migrations/0008_product_category_labels.sql'), 'utf8'))
    }
    for (const column of ['orangeMoneyNumber', 'paymentReference', 'paymentConfirmedAt']) {
      if (!columns.some(({ name }) => name === column)) database.exec(`ALTER TABLE orders ADD COLUMN ${column} TEXT`)
    }
    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS confirmed_payment_reference
      ON orders (paymentReference) WHERE paymentConfirmedAt IS NOT NULL
    `)
    database.exec('CREATE INDEX IF NOT EXISTS order_customer_history ON orders (customerId, id DESC)')
    database.exec(`
      CREATE INDEX IF NOT EXISTS orders_created_at ON orders (createdAt);

      CREATE TABLE IF NOT EXISTS customer_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customerId INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        requestId TEXT NOT NULL,
        text TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        UNIQUE (customerId, requestId)
      );

      CREATE INDEX IF NOT EXISTS customer_note_history ON customer_notes (customerId, id DESC);
    `)
    if (demo) seedDemoCatalog(database)
  })
  return database
}

function transaction(database, action, mode = 'IMMEDIATE') {
  database.exec(`BEGIN ${mode}`)
  try {
    const result = action()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

function insertProduct(database, product) {
  database.prepare(`
    INSERT INTO products (${productFields}, photo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(product.id, ...productValues(product), product.photo ?? null)
}

function products(database) {
  return database.prepare(`SELECT ${productFields} FROM products ORDER BY rowid`).all().map(formatProduct)
}

function createOrder(database, body, address, customer, checkout = {}, orangeMoneyNumber) {
  const { name, requestId, lines } = orderInput({ ...body, name: body.name ?? customer?.name })
  const { phone = null, sessionHash } = checkout
  const sorted = [...lines].sort((a, b) => a.id.localeCompare(b.id))
  const requestHash = digest(JSON.stringify({ name, sorted, ...(phone && { phone }) })).toString('hex')
  return transaction(database, () => {
    const currentSession = sessionHash && database.prepare(
      'SELECT customerId FROM customer_sessions WHERE tokenHash = ? AND expiresAt > ?',
    ).get(sessionHash, Date.now())
    let customerId = customer?.id ?? currentSession?.customerId ?? null
    const existing = database.prepare('SELECT * FROM orders WHERE requestId = ?').get(requestId)
    if (existing) {
      if (existing.requestHash !== requestHash || existing.customerId !== customerId) {
        throw new ApiError(409, 'Cette référence correspond déjà à une autre demande.', { code: 'request_conflict' })
      }
      return { order: formatOrder(existing, address, true), status: 200 }
    }

    if (sessionHash && !customerId && database.prepare('SELECT 1 FROM customers WHERE identifier = ?').get(phone)) {
      throw new ApiError(409, checkoutAccountExists, { code: 'checkout_account_exists' })
    }
    const getProduct = database.prepare('SELECT name, portion, price, promoPrice, available FROM products WHERE id = ?')
    const snapshots = lines.map(({ id, quantity, price }) => {
      const product = getProduct.get(id)
      if (!product?.available || (product.promoPrice ?? product.price) !== price) {
        throw new ApiError(409, 'Les prix ou la disponibilité ont changé. Vérifiez votre panier avant de confirmer.', {
          code: 'catalog_changed',
          products: products(database),
        })
      }
      return { id, name: product.name, portion: product.portion, quantity, price }
    })
    const total = snapshots.reduce((sum, line) => sum + line.price * line.quantity, 0)
    const token = randomBytes(24).toString('base64url')
    const items = JSON.stringify(snapshots)
    const createdAt = new Date().toISOString()
    if (sessionHash && !customerId) {
      const nextCustomer = database.prepare(`
        INSERT INTO customers (name, identifier, salt, passwordHash, hasPassword)
        VALUES (?, ?, randomblob(16), randomblob(64), 0) RETURNING id
      `).get(name, phone)
      customerId = nextCustomer.id
      database.prepare(`
        INSERT INTO customer_sessions (tokenHash, customerId, expiresAt) VALUES (?, ?, ?)
        ON CONFLICT(tokenHash) DO UPDATE SET customerId = excluded.customerId, expiresAt = excluded.expiresAt
      `).run(sessionHash, customerId, Date.now() + customerSessionLength)
    }
    const result = database.prepare(`
      INSERT INTO orders (name, token, requestId, requestHash, status, total, items, createdAt, customerId, phone, orangeMoneyNumber)
      VALUES (?, ?, ?, ?, 'received', ?, ?, ?, ?, ?, ?)
    `).run(name, token, requestId, requestHash, total, items, createdAt, customerId, phone, orangeMoneyNumber)
    const row = { id: result.lastInsertRowid, name, token, status: 'received', total, items, createdAt, orangeMoneyNumber }
    return { order: formatOrder(row, address, true), status: 201 }
  })
}

function claimOrder(database, token, customerId, address) {
  if (typeof token !== 'string' || !/^[\w-]{32}$/.test(token)) {
    throw new ApiError(400, 'Utilisez le lien privé de votre commande.')
  }
  return transaction(database, () => {
    const row = database.prepare('SELECT * FROM orders WHERE token = ?').get(token)
    if (!row || (row.customerId !== null && row.customerId !== customerId)) {
      throw new ApiError(404, 'Commande introuvable.')
    }
    if (row.customerId === null) {
      database.prepare('UPDATE orders SET customerId = ? WHERE id = ?').run(customerId, row.id)
    }
    return formatOrder(row, address, true)
  })
}

function updateOrder(database, id, change, address) {
  const update = orderStatusUpdate(id, change)
  return transaction(database, () => {
    const updated = update && database.prepare(update.sql).get(...update.bindings)
    if (updated) return formatStaffOrder(updated, address)
    const row = database.prepare('SELECT * FROM orders WHERE id = ?').get(id)
    return unchangedStaffOrder(row, change, address)
  })
}

function reportPayment(database, token, reference, address) {
  return transaction(database, () => {
    const row = database.prepare('SELECT * FROM orders WHERE token = ?').get(token)
    if (!row) throw new ApiError(404, 'Commande introuvable.')
    if (!row.orangeMoneyNumber || row.status !== 'received' || row.paymentConfirmedAt) {
      throw new ApiError(409, 'Cette commande ne peut plus recevoir de référence de paiement.')
    }
    database.prepare('UPDATE orders SET paymentReference = ? WHERE id = ?').run(reference, row.id)
    return formatTrackingOrder({ ...row, paymentReference: reference }, address)
  })
}

function confirmPayment(database, id, reference, address) {
  return transaction(database, () => {
    const row = database.prepare('SELECT * FROM orders WHERE id = ?').get(id)
    if (!row) throw new ApiError(404, 'Commande introuvable.')
    if (!row.orangeMoneyNumber || row.status === 'cancelled' || row.paymentReference !== reference) {
      throw new ApiError(409, 'La référence de paiement n’est plus disponible. Actualisez la commande.')
    }
    if (row.paymentConfirmedAt) return formatStaffOrder(row, address)
    if (row.status !== 'received') {
      throw new ApiError(409, 'La référence de paiement n’est plus disponible. Actualisez la commande.')
    }
    const used = database.prepare(`
      SELECT 1 FROM orders WHERE paymentReference = ? AND paymentConfirmedAt IS NOT NULL
    `).get(reference)
    if (used) throw new ApiError(409, 'Ce transfert a déjà été validé pour une autre commande.')
    const paymentConfirmedAt = new Date().toISOString()
    const updated = database.prepare(`UPDATE orders SET paymentConfirmedAt = ?, statusVersion = statusVersion + 1
      WHERE id = ? RETURNING *`).get(paymentConfirmedAt, id)
    return formatStaffOrder(updated, address)
  })
}

function cookieValue(request, { name }) {
  const cookie = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
  const token = cookie?.slice(name.length + 1)
  return typeof token === 'string' && /^[\w-]{43}$/.test(token) ? token : null
}

function setSessionCookie(request, response, { name, path }, value, maxAge, secureCookie) {
  const secure = secureCookie || request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https'
  const options = `Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`
  response.setHeader('Set-Cookie', `${name}=${value}; ${options}`)
}

function customerSessionHash(request) {
  const token = cookieValue(request, customerCookie)
  return token ? digest(token).toString('hex') : null
}

function authenticatedCustomer(database, request) {
  const hash = customerSessionHash(request)
  if (!hash) return null
  return database.prepare(`
    SELECT customers.id, customers.name, customers.identifier, customers.hasPassword
    FROM customers JOIN customer_sessions ON customer_sessions.customerId = customers.id
    WHERE customer_sessions.tokenHash = ? AND customer_sessions.expiresAt > ?
      AND instr(customers.identifier, '@') = 0
  `).get(hash, Date.now()) ?? null
}

function serveFile(response, method, pathname, dist) {
  if (method !== 'GET' && method !== 'HEAD') return false
  const decoded = decodeURIComponent(pathname)
  if (decoded.startsWith('//') || decoded.includes('\0') || decoded.split('/').includes('..')) return false
  let file = resolve(dist, `.${decoded}`)
  const pathWithinDist = relative(dist, file)
  if (pathWithinDist === '..' || pathWithinDist.startsWith(`..${sep}`)) return false
  let stat = statSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile() && !extname(decoded)) {
    file = resolve(dist, 'index.html')
    stat = statSync(file, { throwIfNoEntry: false })
  }
  if (!stat?.isFile()) return false
  if (extname(file) === '.html') {
    response.setHeader('Content-Security-Policy', contentSecurityPolicy)
    if (/^\/equipe\/?$/.test(decoded) || decoded.startsWith('/suivi/')) {
      response.setHeader('X-Robots-Tag', 'noindex')
    }
  }
  response.writeHead(200, {
    'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': pathWithinDist.startsWith(`assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (method === 'HEAD') response.end()
  else createReadStream(file).on('error', () => response.destroy()).pipe(response)
  return true
}

export function createApp({
  dbPath = process.env.DB_PATH || resolve(workspace, 'data/lilou.sqlite'),
  demo = process.env.DEMO !== 'false',
  address = process.env.PICKUP_ADDRESS?.trim() || '',
  password = process.env.ADMIN_PASSWORD,
  dist = resolve(workspace, 'dist'),
  secureCookie = process.env.SECURE_COOKIE === 'true',
  orangeMoneyNumber = process.env.ORANGE_MONEY_NUMBER,
} = {}) {
  const recipient = orangeMoneyRecipient(orangeMoneyNumber, demo)
  if (!demo && (!address || typeof password !== 'string' || password.length < 12)) {
    throw new Error('Hors démonstration, renseignez PICKUP_ADDRESS et un ADMIN_PASSWORD de 12 caractères minimum.')
  }
  const database = openDatabase(dbPath, demo)
  const passwordHash = digest(password || 'LilouDemo2026!')
  const attempts = new Map()
  const customerAttempts = new Map()

  function sessionHash(request) {
    const token = cookieValue(request, staffCookie)
    return token ? hashSessionToken(token) : null
  }

  function hashSessionToken(token) {
    return createHash('sha256').update(passwordHash).update(token).digest('hex')
  }

  function authenticated(request) {
    const hash = sessionHash(request)
    return hash !== null && Boolean(database.prepare(`
      SELECT 1 FROM sessions WHERE tokenHash = ? AND expiresAt > ?
    `).get(hash, Date.now()))
  }

  async function login(request, response) {
    const { password } = await readJson(request)
    const now = Date.now()
    for (const [key, attempt] of attempts) {
      if (attempt.until <= now) attempts.delete(key)
    }
    const address = request.socket.remoteAddress ?? 'local'
    const attempt = attempts.get(address) ?? { count: 0, until: now + loginWindow }
    if (attempt.count >= 10) throw new ApiError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
    if (typeof password !== 'string' || !timingSafeEqual(digest(password), passwordHash)) {
      attempt.count += 1
      attempts.set(address, attempt)
      throw new ApiError(401, 'Mot de passe incorrect.')
    }

    attempts.delete(address)
    const token = randomBytes(32).toString('base64url')
    const previous = sessionHash(request)
    transaction(database, () => {
      database.prepare('DELETE FROM sessions WHERE expiresAt <= ? OR tokenHash = ?').run(now, previous)
      database.prepare('INSERT INTO sessions (tokenHash, expiresAt) VALUES (?, ?)')
        .run(hashSessionToken(token), now + sessionLength)
    })
    setSessionCookie(request, response, staffCookie, token, sessionLength / 1000, secureCookie)
    send(response, 200, { authenticated: true })
  }

  function startCustomerSession(request, customerId) {
    const now = Date.now()
    const token = randomBytes(32).toString('base64url')
    const previous = customerSessionHash(request)
    database.prepare('DELETE FROM customer_sessions WHERE expiresAt <= ? OR tokenHash = ?').run(now, previous)
    database.prepare('INSERT INTO customer_sessions (tokenHash, customerId, expiresAt) VALUES (?, ?, ?)')
      .run(digest(token).toString('hex'), customerId, now + customerSessionLength)
    return token
  }

  function limitCustomerAction(request, scope, limit) {
    const now = Date.now()
    for (const [key, attempt] of customerAttempts) {
      if (attempt.until <= now) customerAttempts.delete(key)
    }
    const key = `${scope}:${request.socket.remoteAddress ?? 'local'}`
    const attempt = customerAttempts.get(key) ?? { count: 0, until: now + loginWindow }
    if (attempt.count >= limit) {
      throw new ApiError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
    }
    attempt.count += 1
    customerAttempts.set(key, attempt)
  }

  async function customerAuth(request, response, registering) {
    const body = await readJson(request)
    const identifier = customerPhone(body.phone ?? body.identifier)
    const name = registering ? requiredText(body.name, 'Le nom complet', 100) : null
    const { password } = body
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      if (!registering) throw new ApiError(401, invalidCustomerLogin)
      throw new ApiError(400, 'Le mot de passe doit contenir de 8 à 128 caractères.')
    }
    limitCustomerAction(request, registering ? 'register' : 'login', registering ? 20 : 60)

    let customer
    let token
    if (registering) {
      const salt = randomBytes(16)
      const hash = await hashPassword(password, salt)
      transaction(database, () => {
        customer = database.prepare(`
          INSERT INTO customers (name, identifier, salt, passwordHash) VALUES (?, ?, ?, ?)
          ON CONFLICT(identifier) DO NOTHING RETURNING id, name, identifier
        `).get(name, identifier, salt, hash)
        if (!customer) throw new ApiError(409, 'Un compte utilise déjà ce numéro de téléphone.')
        token = startCustomerSession(request, customer.id)
      })
    } else {
      customer = database.prepare('SELECT * FROM customers WHERE identifier = ?').get(identifier)
      const hash = await hashPassword(password, customer?.salt ?? dummySalt)
      if (!timingSafeEqual(hash, customer?.passwordHash ?? dummyHash) || !customer?.hasPassword) {
        throw new ApiError(401, invalidCustomerLogin)
      }
      token = transaction(database, () => startCustomerSession(request, customer.id))
    }
    setSessionCookie(request, response, customerCookie, token, customerSessionLength / 1000, secureCookie)
    return send(response, registering ? 201 : 200, { customer: customerProfile(customer) })
  }

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('X-Frame-Options', 'SAMEORIGIN')
    try {
      const url = new URL(request.url, 'http://localhost')
      const { pathname } = url
      const { method } = request
      if (!pathname.startsWith('/api/')) {
        if (!serveFile(response, method, pathname, resolve(dist))) throw new ApiError(404, 'Page introuvable.')
        return
      }
      if (method !== 'GET' && request.headers['sec-fetch-site'] === 'cross-site') {
        throw new ApiError(403, 'Cette requête est refusée.')
      }
      if (method === 'GET' && pathname === '/api/catalog') {
        return send(response, 200, { products: products(database), address, demo, orangeMoney: Boolean(recipient) })
      }
      const photoRoute = productPhotoRoute.exec(pathname)
      if (photoRoute && (method === 'GET' || method === 'HEAD')) {
        const row = database.prepare('SELECT photo FROM products WHERE id = ? AND image = ?').get(photoRoute[1], pathname)
        if (!row?.photo) throw new ApiError(404, 'Photo introuvable.')
        response.writeHead(200, productPhotoHeaders)
        return response.end(method === 'HEAD' ? undefined : Buffer.from(row.photo, 'base64'))
      }
      if (method === 'GET' && pathname === '/api/checkout/session') {
        if (request.headers['sec-fetch-site'] === 'cross-site') throw new ApiError(403, 'Cette requête est refusée.')
        if (!cookieValue(request, customerCookie)) {
          setSessionCookie(request, response, customerCookie, randomBytes(32).toString('base64url'),
            customerSessionLength / 1000, secureCookie)
        }
        return send(response, 200, { customer: customerProfile(authenticatedCustomer(database, request)) })
      }
      if (method === 'POST' && (pathname === '/api/orders' || pathname === '/api/checkout')) {
        const body = await readJson(request)
        const customer = authenticatedCustomer(database, request)
        let checkout
        if (pathname === '/api/checkout') {
          checkout = { phone: customerPhone(body.phone) }
          if (!customer) {
            checkout.sessionHash = customerSessionHash(request)
            if (!checkout.sessionHash) {
              throw new ApiError(409, 'Rouvrez le panier pour confirmer la commande.', { code: 'checkout_session' })
            }
          }
        }
        try {
          limitCustomerAction(request, 'checkout', 20)
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 429 || typeof body.requestId !== 'string' || body.requestId.length > 100 ||
            !database.prepare('SELECT 1 FROM orders WHERE requestId = ?').get(body.requestId)) throw error
        }
        const { order, status } = createOrder(database, body, address, customer, checkout, recipient)
        return send(response, status, { order })
      }
      const tracking = /^\/api\/orders\/([\w-]{32})$/.exec(pathname)
      if (method === 'GET' && tracking) {
        const row = database.prepare('SELECT * FROM orders WHERE token = ?').get(tracking[1])
        if (!row) throw new ApiError(404, 'Commande introuvable.')
        return send(response, 200, { order: formatTrackingOrder(row, address) })
      }
      const paymentRoute = /^\/api\/orders\/([\w-]{32})\/payment$/.exec(pathname)
      if (method === 'PUT' && paymentRoute) {
        const { reference } = await readJson(request)
        const order = reportPayment(database, paymentRoute[1], readPaymentReference(reference), address)
        return send(response, 200, { order })
      }
      if (pathname.startsWith('/api/customer/')) {
        if (method === 'POST' && pathname === '/api/customer/register') {
          return await customerAuth(request, response, true)
        }
        if (method === 'POST' && pathname === '/api/customer/login') {
          return await customerAuth(request, response, false)
        }
        if (method === 'POST' && pathname === '/api/customer/logout') {
          const hash = customerSessionHash(request)
          if (hash) database.prepare('DELETE FROM customer_sessions WHERE tokenHash = ?').run(hash)
          setSessionCookie(request, response, customerCookie, '', 0, secureCookie)
          return send(response, 200, { customer: null })
        }
        const customer = authenticatedCustomer(database, request)
        if (method === 'GET' && pathname === '/api/customer/session') {
          return send(response, 200, { customer: customerProfile(customer) })
        }
        if (!customer) throw new ApiError(401, 'Connectez-vous pour accéder à vos commandes.')
        if (method === 'POST' && pathname === '/api/customer/password') {
          if (customer.hasPassword) throw new ApiError(409, 'Un mot de passe est déjà défini.')
          const body = await readJson(request)
          const password = newCustomerPassword(body.password)
          limitCustomerAction(request, 'register', 20)
          const salt = randomBytes(16)
          const hash = await hashPassword(password, salt)
          const updated = database.prepare(`
            UPDATE customers SET salt = ?, passwordHash = ?, hasPassword = 1
            WHERE id = ? AND hasPassword = 0 AND EXISTS (
              SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND customerId = customers.id AND expiresAt > ?
            ) RETURNING id, name, identifier, hasPassword
          `).get(salt, hash, customer.id, customerSessionHash(request), Date.now())
          if (!updated) throw new ApiError(409, 'Impossible de définir le mot de passe. Actualisez votre compte.')
          return send(response, 200, { customer: customerProfile(updated) })
        }
        if (method === 'GET' && pathname === '/api/customer/orders') {
          const rows = database.prepare('SELECT * FROM orders WHERE customerId = ? ORDER BY id DESC').all(customer.id)
          return send(response, 200, { orders: rows.map((row) => formatOrder(row, address, true)) })
        }
        if (method === 'POST' && pathname === '/api/customer/orders/claim') {
          const { token } = await readJson(request)
          return send(response, 200, { order: claimOrder(database, token, customer.id, address) })
        }
      }
      if (pathname.startsWith('/api/admin/')) {
        if (method === 'POST' && pathname === '/api/admin/login') return await login(request, response)
        if (method === 'POST' && pathname === '/api/admin/logout') {
          const hash = sessionHash(request)
          if (hash) database.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(hash)
          setSessionCookie(request, response, staffCookie, '', 0, secureCookie)
          return send(response, 200, { authenticated: false })
        }
        if (method === 'GET' && pathname === '/api/admin/session') {
          return send(response, 200, { authenticated: authenticated(request) })
        }
        if (!authenticated(request)) throw new ApiError(401, 'Connectez-vous pour accéder au tableau de bord.')

        const query = (sql, ...values) => database.prepare(sql).all(...values)
        const activity = await staffActivity({
          query,
          batch: (statements) => transaction(database, () => statements.map(([sql, ...values]) => query(sql, ...values)), 'DEFERRED'),
        }, url, method, () => readJson(request))
        if (activity) return send(response, activity.status, activity.body)

        if (method === 'GET' && pathname === '/api/admin/orders') {
          const rows = database.prepare(`
            SELECT * FROM orders ORDER BY (status IN ('collected', 'cancelled')), id DESC
          `).all()
          return send(response, 200, { orders: rows.map((row) => formatStaffOrder(row, address)) })
        }
        const orderRoute = /^\/api\/admin\/orders\/(\d{1,15})$/.exec(pathname)
        if (['PATCH', 'PUT'].includes(method) && orderRoute) {
          const change = await readJson(request)
          const order = updateOrder(database, Number(orderRoute[1]), change, address)
          return send(response, 200, { order })
        }
        const orderPaymentRoute = /^\/api\/admin\/orders\/(\d{1,15})\/payment$/.exec(pathname)
        if (method === 'PUT' && orderPaymentRoute) {
          const { reference } = await readJson(request)
          const order = confirmPayment(database, Number(orderPaymentRoute[1]), readPaymentReference(reference), address)
          return send(response, 200, { order })
        }
        if (pathname === '/api/admin/products') {
          if (method === 'GET') return send(response, 200, { products: products(database) })
          if (method === 'POST') {
            const product = productChanges(await readJson(request, maxProductBodyBytes), randomUUID())
            insertProduct(database, product)
            return send(response, 201, { product: formatProduct(product) })
          }
        }
        const productRoute = /^\/api\/admin\/products\/([\w-]+)$/.exec(pathname)
        if (['PATCH', 'PUT'].includes(method) && productRoute) {
          const id = productRoute[1]
          const patch = await readJson(request, maxProductBodyBytes)
          const product = transaction(database, () => {
            const row = database.prepare(`SELECT ${productFields} FROM products WHERE id = ?`).get(id)
            if (!row) throw new ApiError(404, 'Produit introuvable.')
            const next = productChanges(patch, id, formatProduct(row))
            database.prepare(`
              UPDATE products SET name = ?, portion = ?, description = ?, image = ?,
              price = ?, promoPrice = ?, available = ?, category = ?, family = ?, subcategory = ?, categoryLabel = ?,
              photo = CASE WHEN image = ? THEN photo ELSE ? END WHERE id = ?
            `).run(...productValues(next), next.image, next.photo, id)
            return formatProduct(next)
          })
          return send(response, 200, { product })
        }
      }
      throw new ApiError(404, 'Page introuvable.')
    } catch (error) {
      if (error instanceof ApiError) return send(response, error.status, { error: error.message, ...error.details })
      if (error instanceof URIError) return send(response, 400, { error: 'Adresse invalide.' })
      console.error('API Lilou Grill', error instanceof Error ? error.name : 'UnknownError')
      if (!response.headersSent) send(response, 500, { error: 'Le service est momentanément indisponible.' })
      else response.destroy()
    }
  })
  server.on('close', () => database.close())
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const localHosts = new Set(['127.0.0.1', '::1', 'localhost'])
  const configuredPassword = process.env.ADMIN_PASSWORD?.trim()
  const host = process.env.HOST || (configuredPassword ? '0.0.0.0' : '127.0.0.1')
  if (!localHosts.has(host) && !configuredPassword) {
    throw new Error('Renseignez ADMIN_PASSWORD avant d’exposer le serveur hors de cet appareil.')
  }
  const port = Number(process.env.PORT || 3000)
  const server = createApp()
  server.listen(port, host, () => console.log(`Lilou Grill · http://${host}:${server.address().port}`))
}
