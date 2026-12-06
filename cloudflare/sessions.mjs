import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { ApiError, customerPhone, customerProfile, invalidCustomerLogin, newCustomerPassword, requiredText } from '../api-shared.mjs'

const staff = { name: 'lilou_session', path: '/api/admin', age: 8 * 60 * 60 }
const customer = { name: 'lilou_customer', path: '/api', age: 30 * 24 * 60 * 60 }
const dummySalt = new Uint8Array(16)
const dummyHash = new Uint8Array(64)
const digest = (value) => createHash('sha256').update(value).digest()

function cookieValue(request, { name }) {
  const value = request.headers.get('Cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1)
  return typeof value === 'string' && /^[\w-]{43}$/.test(value) ? value : null
}

function cookieHeader(request, cookie, value = '') {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${cookie.name}=${value}; Path=${cookie.path}; HttpOnly; SameSite=Strict; Max-Age=${value ? cookie.age : 0}${secure}`
}

function staffHash(request, env) {
  const token = cookieValue(request, staff)
  return token && env.ADMIN_PASSWORD
    ? createHash('sha256').update(digest(env.ADMIN_PASSWORD)).update(token).digest('hex')
    : null
}

function customerHash(request) {
  const token = cookieValue(request, customer)
  return token ? digest(token).toString('hex') : null
}

async function rateLimit(env, request, scope, limit) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
  const key = digest(ip).toString('hex')
  const object = env.AUTH.getByName(key)
  if (!await object.admit(scope, limit)) {
    throw new ApiError(429, 'Trop de tentatives. Réessayez dans quelques minutes.')
  }
  return object
}

export async function staffSession(database, request, env) {
  const hash = staffHash(request, env)
  return Boolean(hash && await database.prepare('SELECT 1 FROM sessions WHERE tokenHash = ? AND expiresAt > ?')
    .bind(hash, Date.now()).first())
}

export async function staffLogin(database, request, env, { password }) {
  const minLength = env.DEMO === 'true' ? 6 : 12
  if (typeof env.ADMIN_PASSWORD !== 'string' || env.ADMIN_PASSWORD.length < minLength) {
    throw new ApiError(503, 'L’accès équipe doit être configuré.')
  }
  await rateLimit(env, request, 'staff', 10)
  const expected = digest(env.ADMIN_PASSWORD)
  if (typeof password !== 'string' || !timingSafeEqual(digest(password), expected)) {
    throw new ApiError(401, 'Mot de passe incorrect.')
  }
  const token = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(expected).update(token).digest('hex')
  const now = Date.now()
  await database.batch([
    database.prepare('DELETE FROM sessions WHERE expiresAt <= ? OR tokenHash = ?').bind(now, staffHash(request, env)),
    database.prepare('INSERT INTO sessions (tokenHash, expiresAt) VALUES (?, ?)').bind(tokenHash, now + staff.age * 1000),
  ])
  return cookieHeader(request, staff, token)
}

export async function staffLogout(database, request, env) {
  const hash = staffHash(request, env)
  if (hash) await database.prepare('DELETE FROM sessions WHERE tokenHash = ?').bind(hash).run()
  return cookieHeader(request, staff)
}

export async function customerSession(database, request) {
  const hash = customerHash(request)
  if (!hash) return null
  return database.prepare(`
    SELECT customers.id, customers.name, customers.identifier, customers.hasPassword
    FROM customers JOIN customer_sessions ON customer_sessions.customerId = customers.id
    WHERE customer_sessions.tokenHash = ? AND customer_sessions.expiresAt > ?
      AND instr(customers.identifier, '@') = 0
  `).bind(hash, Date.now()).first()
}

export function checkoutCookie(request) {
  if (cookieValue(request, customer)) return undefined
  return cookieHeader(request, customer, randomBytes(32).toString('base64url'))
}

export function checkoutSession(request, profile) {
  if (profile) return {}
  const sessionHash = customerHash(request)
  if (!sessionHash) throw new ApiError(409, 'Rouvrez le panier pour confirmer la commande.', { code: 'checkout_session' })
  return { sessionHash, expires: Date.now() + customer.age * 1000 }
}

export async function limitOrderCreation(database, env, request, requestId) {
  try {
    await rateLimit(env, request, 'checkout', 20)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 429 || typeof requestId !== 'string' || requestId.length > 100 ||
      !await database.prepare('SELECT 1 FROM orders WHERE requestId = ?').bind(requestId).first()) throw error
  }
}

export async function setCustomerPassword(database, request, env, profile, body) {
  if (profile.hasPassword) throw new ApiError(409, 'Un mot de passe est déjà défini.')
  const password = newCustomerPassword(body.password)
  const auth = await rateLimit(env, request, 'set-password', 10)
  const salt = Uint8Array.from(randomBytes(16))
  const hash = await auth.hash(password, salt)
  const updated = await database.prepare(`
    UPDATE customers SET salt = ?, passwordHash = ?, hasPassword = 1
    WHERE id = ? AND hasPassword = 0 AND EXISTS (
      SELECT 1 FROM customer_sessions WHERE tokenHash = ? AND customerId = customers.id AND expiresAt > ?
    ) RETURNING id, name, identifier, hasPassword
  `).bind(salt.buffer, hash.buffer, profile.id, customerHash(request), Date.now()).first()
  if (!updated) throw new ApiError(409, 'Impossible de définir le mot de passe. Actualisez votre compte.')
  return customerProfile(updated)
}

export async function customerLogout(database, request) {
  const hash = customerHash(request)
  if (hash) await database.prepare('DELETE FROM customer_sessions WHERE tokenHash = ?').bind(hash).run()
  return cookieHeader(request, customer)
}

export async function customerAuth(database, request, env, body, registering) {
  const identifier = customerPhone(body.phone ?? body.identifier)
  const name = registering ? requiredText(body.name, 'Le nom complet', 100) : null
  const { password } = body
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    if (!registering) throw new ApiError(401, invalidCustomerLogin)
    throw new ApiError(400, 'Le mot de passe doit contenir de 8 à 128 caractères.')
  }
  const auth = await rateLimit(env, request, registering ? 'register' : 'login', registering ? 20 : 60)
  const now = Date.now()
  const previous = customerHash(request)
  const token = randomBytes(32).toString('base64url')
  const tokenHash = digest(token).toString('hex')
  const expires = now + customer.age * 1000

  let profile
  if (registering) {
    const salt = Uint8Array.from(randomBytes(16))
    const hash = await auth.hash(password, salt)
    const results = await database.batch([
      database.prepare(`INSERT INTO customers (name, identifier, salt, passwordHash) VALUES (?, ?, ?, ?)
        ON CONFLICT(identifier) DO NOTHING RETURNING id, name, identifier`).bind(name, identifier, salt.buffer, hash.buffer),
      database.prepare(`DELETE FROM customer_sessions WHERE (expiresAt <= ? OR tokenHash = ?)
        AND EXISTS (SELECT 1 FROM customers WHERE identifier = ? AND salt = ?)`).bind(now, previous, identifier, salt.buffer),
      database.prepare(`INSERT INTO customer_sessions (tokenHash, customerId, expiresAt)
        SELECT ?, id, ? FROM customers WHERE identifier = ? AND salt = ?`).bind(tokenHash, expires, identifier, salt.buffer),
    ])
    profile = results[0].results[0]
    if (!profile) throw new ApiError(409, 'Un compte utilise déjà ce numéro de téléphone.')
  } else {
    profile = await database.prepare('SELECT * FROM customers WHERE identifier = ?').bind(identifier).first()
    const salt = profile ? Uint8Array.from(profile.salt) : dummySalt
    const hash = await auth.hash(password, salt)
    const expected = profile ? Buffer.from(profile.passwordHash) : dummyHash
    if (!timingSafeEqual(hash, expected) || !profile?.hasPassword) {
      throw new ApiError(401, invalidCustomerLogin)
    }
    await database.batch([
      database.prepare('DELETE FROM customer_sessions WHERE expiresAt <= ? OR tokenHash = ?').bind(now, previous),
      database.prepare('INSERT INTO customer_sessions (tokenHash, customerId, expiresAt) VALUES (?, ?, ?)')
        .bind(tokenHash, profile.id, expires),
    ])
  }
  return { profile: customerProfile(profile), cookie: cookieHeader(request, customer, token) }
}
