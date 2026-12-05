import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { createReadStream, mkdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { demoProducts, legacyDemoProductsSnapshot } from './seed.mjs'

const workspace = dirname(fileURLToPath(import.meta.url))
const sessionLength = 8 * 60 * 60 * 1000
const customerSessionLength = 30 * 24 * 60 * 60 * 1000
const staffCookie = { name: 'lilou_session', path: '/api/admin' }
const customerCookie = { name: 'lilou_customer', path: '/api' }
const loginWindow = 15 * 60 * 1000
const derivePassword = promisify(scrypt)
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummySalt = randomBytes(16)
const dummyHash = randomBytes(64)
const transitions = {
  received: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['collected', 'cancelled'],
  collected: [],
  cancelled: [],
}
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

class ApiError extends Error {
  constructor(status, message, details = {}) {
    super(message)
    this.status = status
    this.details = details
  }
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

async function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new ApiError(415, 'Le format de la requête est invalide.')
  }

  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 65536) {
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

function requiredText(value, label, maximum) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maximum) {
    throw new ApiError(400, `${label} doit contenir entre 1 et ${maximum} caractères.`)
  }
  return value.trim()
}

function validPrice(value) {
  return Number.isInteger(value) && value > 0 && value <= 10000000
}

function validImage(value) {
  if (/^\/[\w./%+-]+$/.test(value) && !value.startsWith('//')) return true
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

function productInput(body) {
  const { price, promoPrice = null, available } = body
  const name = requiredText(body.name, 'Le nom', 100)
  const portion = requiredText(body.portion, 'La portion', 100)
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (description.length > 400) throw new ApiError(400, 'La description est trop longue.')
  const image = requiredText(body.image, 'L’adresse de la photo', 2000)
  if (!validImage(image)) throw new ApiError(400, 'Utilisez une adresse de photo valide.')
  if (!validPrice(price)) throw new ApiError(400, 'Le prix doit être un montant entier positif en F CFA.')
  if (promoPrice !== null && (!validPrice(promoPrice) || promoPrice >= price)) {
    throw new ApiError(400, 'Le prix promotionnel doit être inférieur au prix habituel.')
  }
  if (typeof available !== 'boolean') throw new ApiError(400, 'Indiquez la disponibilité du produit.')
  return { name, portion, description, image, price, promoPrice, available }
}

function formatProduct(row) {
  const { id, name, portion, description, image, price, promoPrice, available } = row
  return {
    id,
    name,
    portion,
    description,
    image,
    price,
    promoPrice,
    available: Boolean(available),
    discount: promoPrice === null ? 0 : Math.round((price - promoPrice) * 100 / price),
  }
}

function formatOrder(row, address, withToken = false) {
  const { id, name, status, total, items, createdAt, token } = row
  const number = `LG-${String(id).padStart(4, '0')}`
  return {
    id,
    number,
    name,
    status,
    total,
    items: JSON.parse(items),
    createdAt,
    address,
    ...(withToken ? { token } : {}),
  }
}

function seedDemoCatalog(database) {
  const existing = new Map(products(database).map((product) => [product.id, product]))
  const nextIds = new Set(demoProducts.map((product) => product.id))
  const retired = legacyDemoProductsSnapshot.filter((old) => {
    const current = existing.get(old.id)
    return current && !nextIds.has(old.id) && Object.entries(old).every(([key, value]) => current[key] === value)
  })
  if (existing.size && !retired.length) return

  const remove = database.prepare('DELETE FROM products WHERE id = ?')
  for (const product of retired) remove.run(product.id)
  for (const product of demoProducts) {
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
      email TEXT NOT NULL UNIQUE,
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
    database.exec('CREATE INDEX IF NOT EXISTS order_customer_history ON orders (customerId, id DESC)')
    if (demo) seedDemoCatalog(database)
  })
  return database
}

function transaction(database, action) {
  database.exec('BEGIN IMMEDIATE')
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
  const { id, name, portion, description, image, price, promoPrice, available } = product
  database.prepare(`
    INSERT INTO products (id, name, portion, description, image, price, promoPrice, available)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, portion, description, image, price, promoPrice, Number(available))
}

function products(database) {
  return database.prepare('SELECT * FROM products ORDER BY rowid').all().map(formatProduct)
}

function orderInput(body) {
  const { name, requestId, items } = body
  if (typeof requestId !== 'string' || !/^[\w-]{16,100}$/.test(requestId)) {
    throw new ApiError(400, 'La référence de la demande est invalide.')
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw new ApiError(400, 'Ajoutez de 1 à 50 produits différents à votre panier.')
  }

  const seen = new Set()
  const lines = items.map((item) => {
    const { id, quantity, price } = item ?? {}
    if (typeof id !== 'string' || id.length > 100 || seen.has(id) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 20 || !validPrice(price)) {
      throw new ApiError(400, 'Vérifiez les produits et les quantités du panier.')
    }
    seen.add(id)
    return { id, quantity, price }
  })
  return { name: requiredText(name, 'Le prénom', 60), requestId, lines }
}

function createOrder(database, body, address, customer) {
  const { name, requestId, lines } = orderInput({ ...body, name: body.name ?? customer?.name })
  const customerId = customer?.id ?? null
  const sorted = [...lines].sort((a, b) => a.id.localeCompare(b.id))
  const requestHash = digest(JSON.stringify({ name, sorted })).toString('hex')
  return transaction(database, () => {
    const existing = database.prepare('SELECT * FROM orders WHERE requestId = ?').get(requestId)
    if (existing) {
      if (existing.requestHash !== requestHash || existing.customerId !== customerId) {
        throw new ApiError(409, 'Cette référence correspond déjà à une autre demande.', { code: 'request_conflict' })
      }
      return { order: formatOrder(existing, address, true), status: 200 }
    }

    const getProduct = database.prepare('SELECT * FROM products WHERE id = ?')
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
    const result = database.prepare(`
      INSERT INTO orders (name, token, requestId, requestHash, status, total, items, createdAt, customerId)
      VALUES (?, ?, ?, ?, 'received', ?, ?, ?, ?)
    `).run(name, token, requestId, requestHash, total, items, createdAt, customerId)
    const row = { id: result.lastInsertRowid, name, token, status: 'received', total, items, createdAt }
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

function updateOrder(database, id, status, address) {
  return transaction(database, () => {
    const row = database.prepare('SELECT * FROM orders WHERE id = ?').get(id)
    if (!row) throw new ApiError(404, 'Commande introuvable.')
    if (row.status !== status) {
      if (!transitions[row.status].includes(status)) {
        throw new ApiError(409, 'Ce changement d’état est indisponible. Actualisez les commandes.')
      }
      database.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id)
    }
    return formatOrder({ ...row, status }, address)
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

function customerEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, 'Saisissez une adresse e-mail valide.')
  }
  return email
}

function customerProfile(customer) {
  if (!customer) return null
  const { name, email } = customer
  return { name, email }
}

function customerSessionHash(request) {
  const token = cookieValue(request, customerCookie)
  return token ? digest(token).toString('hex') : null
}

function authenticatedCustomer(database, request) {
  const hash = customerSessionHash(request)
  if (!hash) return null
  return database.prepare(`
    SELECT customers.id, customers.name, customers.email
    FROM customers JOIN customer_sessions ON customer_sessions.customerId = customers.id
    WHERE customer_sessions.tokenHash = ? AND customer_sessions.expiresAt > ?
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
} = {}) {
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

  function limitCustomerAuth(request, registering) {
    const now = Date.now()
    for (const [key, attempt] of customerAttempts) {
      if (attempt.until <= now) customerAttempts.delete(key)
    }
    const key = `${registering ? 'register' : 'login'}:${request.socket.remoteAddress ?? 'local'}`
    const attempt = customerAttempts.get(key) ?? { count: 0, until: now + loginWindow }
    if (attempt.count >= (registering ? 20 : 60)) {
      throw new ApiError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
    }
    attempt.count += 1
    customerAttempts.set(key, attempt)
  }

  async function customerAuth(request, response, registering) {
    const body = await readJson(request)
    const email = customerEmail(body.email)
    const name = registering ? requiredText(body.name, 'Le prénom', 60) : null
    const { password } = body
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      if (!registering) throw new ApiError(401, 'Adresse e-mail ou mot de passe incorrect.')
      throw new ApiError(400, 'Le mot de passe doit contenir de 8 à 128 caractères.')
    }
    limitCustomerAuth(request, registering)

    let customer
    let token
    if (registering) {
      const salt = randomBytes(16)
      const hash = await derivePassword(password, salt, 64, scryptOptions)
      transaction(database, () => {
        customer = database.prepare(`
          INSERT INTO customers (name, email, salt, passwordHash) VALUES (?, ?, ?, ?)
          ON CONFLICT(email) DO NOTHING RETURNING id, name, email
        `).get(name, email, salt, hash)
        if (!customer) throw new ApiError(409, 'Un compte utilise déjà cette adresse e-mail.')
        token = startCustomerSession(request, customer.id)
      })
    } else {
      customer = database.prepare('SELECT * FROM customers WHERE email = ?').get(email)
      const hash = await derivePassword(password, customer?.salt ?? dummySalt, 64, scryptOptions)
      if (!timingSafeEqual(hash, customer?.passwordHash ?? dummyHash) || !customer) {
        throw new ApiError(401, 'Adresse e-mail ou mot de passe incorrect.')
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
      const { pathname } = new URL(request.url, 'http://localhost')
      const { method } = request
      if (!pathname.startsWith('/api/')) {
        if (!serveFile(response, method, pathname, resolve(dist))) throw new ApiError(404, 'Page introuvable.')
        return
      }
      if (method !== 'GET' && request.headers['sec-fetch-site'] === 'cross-site') {
        throw new ApiError(403, 'Cette requête est refusée.')
      }
      if (method === 'GET' && pathname === '/api/catalog') {
        return send(response, 200, { products: products(database), address, demo })
      }
      if (method === 'POST' && pathname === '/api/orders') {
        const body = await readJson(request)
        const { order, status } = createOrder(database, body, address, authenticatedCustomer(database, request))
        return send(response, status, { order })
      }
      const tracking = /^\/api\/orders\/([\w-]{32})$/.exec(pathname)
      if (method === 'GET' && tracking) {
        const row = database.prepare('SELECT * FROM orders WHERE token = ?').get(tracking[1])
        if (!row) throw new ApiError(404, 'Commande introuvable.')
        return send(response, 200, { order: formatOrder(row, address, true) })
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

        if (method === 'GET' && pathname === '/api/admin/orders') {
          const rows = database.prepare(`
            SELECT * FROM orders ORDER BY (status IN ('collected', 'cancelled')), id DESC
          `).all()
          return send(response, 200, { orders: rows.map((row) => formatOrder(row, address)) })
        }
        const orderRoute = /^\/api\/admin\/orders\/(\d{1,15})$/.exec(pathname)
        if (['PATCH', 'PUT'].includes(method) && orderRoute) {
          const { status } = await readJson(request)
          const order = updateOrder(database, Number(orderRoute[1]), status, address)
          return send(response, 200, { order })
        }
        if (pathname === '/api/admin/products') {
          if (method === 'GET') return send(response, 200, { products: products(database) })
          if (method === 'POST') {
            const data = productInput(await readJson(request))
            const product = { ...data, id: randomUUID() }
            insertProduct(database, product)
            return send(response, 201, { product: formatProduct(product) })
          }
        }
        const productRoute = /^\/api\/admin\/products\/([\w-]+)$/.exec(pathname)
        if (['PATCH', 'PUT'].includes(method) && productRoute) {
          const id = productRoute[1]
          const patch = await readJson(request)
          const product = transaction(database, () => {
            const row = database.prepare('SELECT * FROM products WHERE id = ?').get(id)
            if (!row) throw new ApiError(404, 'Produit introuvable.')
            const next = productInput({ ...formatProduct(row), ...patch })
            const { name, portion, description, image, price, promoPrice, available } = next
            database.prepare(`
              UPDATE products SET name = ?, portion = ?, description = ?, image = ?,
              price = ?, promoPrice = ?, available = ? WHERE id = ?
            `).run(name, portion, description, image, price, promoPrice, Number(available), id)
            return formatProduct({ ...next, id })
          })
          return send(response, 200, { product })
        }
      }
      throw new ApiError(404, 'Page introuvable.')
    } catch (error) {
      if (error instanceof ApiError) return send(response, error.status, { error: error.message, ...error.details })
      if (error instanceof URIError) return send(response, 400, { error: 'Adresse invalide.' })
      console.error(error)
      if (!response.headersSent) send(response, 500, { error: 'Le service est momentanément indisponible.' })
      else response.destroy()
    }
  })
  server.on('close', () => database.close())
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '0.0.0.0'
  const port = Number(process.env.PORT || 3000)
  const server = createApp()
  server.listen(port, host, () => console.log(`Lilou Grill · http://${host}:${server.address().port}`))
}
