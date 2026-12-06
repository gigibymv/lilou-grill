import { Buffer } from 'node:buffer'
import { staffActivity } from '../staff-activity.mjs'
import {
  ApiError, customerPhone, customerProfile, formatOrder, formatProduct, formatStaffOrder,
  formatTrackingOrder, maxProductBodyBytes, orangeMoneyRecipient, productChanges, readPaymentReference,
  productFields, productPhotoHeaders, productPhotoRoute, productValues,
} from '../api-shared.mjs'
import { createOrder, claimOrder, confirmPayment, reportPayment, updateOrder } from './orders.mjs'
import {
  checkoutCookie, checkoutSession, customerAuth, customerLogout, customerSession,
  limitOrderCreation, setCustomerPassword, staffLogin, staffLogout, staffSession,
} from './sessions.mjs'

export { Auth } from './auth.mjs'

function json(status, payload, cookie) {
  return Response.json(payload, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      ...(cookie ? { 'Set-Cookie': cookie } : {}),
    },
  })
}

async function readJson(request, maxBytes = 65536) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    throw new ApiError(415, 'Le format de la requête est invalide.')
  }
  const reader = request.body?.getReader()
  if (!reader) throw new ApiError(400, 'La requête est illisible.')
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        throw new ApiError(413, 'La requête est trop volumineuse.')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new ApiError(400, 'La requête est illisible.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'Le contenu de la requête est invalide.')
  }
  return parsed
}

async function listProducts(database) {
  const { results } = await database.prepare(`SELECT ${productFields} FROM products ORDER BY rowid`).all()
  return results.map(formatProduct)
}

async function saveProduct(database, body, id) {
  if (!id) {
    const product = productChanges(body, crypto.randomUUID())
    await database.prepare(`INSERT INTO products (${productFields}, photo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(product.id, ...productValues(product), product.photo).run()
    return formatProduct(product)
  }
  const current = await database.prepare(`SELECT ${productFields} FROM products WHERE id = ?`).bind(id).first()
  if (!current) throw new ApiError(404, 'Produit introuvable.')
  const next = productChanges(body, id, formatProduct(current))
  const saved = await database.prepare(`
    UPDATE products SET name = ?, portion = ?, description = ?, image = ?, price = ?, promoPrice = ?, available = ?,
      category = ?, family = ?, subcategory = ?, categoryLabel = ?, photo = CASE WHEN image = ? THEN photo ELSE ? END
    WHERE id = ? AND name = ? AND portion = ? AND description = ? AND image = ?
      AND price = ? AND promoPrice IS ? AND available = ? AND category = ? AND family = ? AND subcategory = ? AND categoryLabel = ?
    RETURNING ${productFields}
  `).bind(...productValues(next), next.image, next.photo, id, ...productValues(current)).first()
  if (!saved) throw new ApiError(409, 'Le produit a changé. Actualisez le catalogue avant de le modifier.')
  return formatProduct(saved)
}

async function handleApi(request, env, url) {
  const { DB: database } = env
  const { pathname, origin } = url
  const { method } = request
  const address = env.PICKUP_ADDRESS?.trim() || ''
  const demo = env.DEMO !== 'false'
  const recipient = orangeMoneyRecipient(env.ORANGE_MONEY_NUMBER, demo)
  if (method !== 'GET' && method !== 'HEAD') {
    const requestOrigin = request.headers.get('Origin')
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (requestOrigin && requestOrigin !== origin)) {
      throw new ApiError(403, 'Cette requête est refusée.')
    }
  }
  if (method === 'GET' && pathname === '/api/catalog') {
    return json(200, { products: await listProducts(database), address, demo, orangeMoney: Boolean(recipient) })
  }
  const photoRoute = productPhotoRoute.exec(pathname)
  if (photoRoute && (method === 'GET' || method === 'HEAD')) {
    const result = await database.prepare('SELECT photo FROM products WHERE id = ? AND image = ?')
      .bind(photoRoute[1], pathname).first()
    if (!result?.photo) throw new ApiError(404, 'Photo introuvable.')
    const bytes = method === 'HEAD' ? null : Buffer.from(result.photo, 'base64')
    return new Response(bytes, { headers: productPhotoHeaders })
  }
  if (method === 'GET' && pathname === '/api/checkout/session') {
    if (request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new ApiError(403, 'Cette requête est refusée.')
    return json(200, { customer: customerProfile(await customerSession(database, request)) }, checkoutCookie(request))
  }
  if (method === 'POST' && (pathname === '/api/orders' || pathname === '/api/checkout')) {
    if (!demo && !address) throw new ApiError(503, 'L’adresse de retrait doit être configurée.')
    const body = await readJson(request)
    const profile = await customerSession(database, request)
    const checkout = pathname === '/api/checkout'
      ? { phone: customerPhone(body.phone), ...checkoutSession(request, profile) }
      : undefined
    await limitOrderCreation(database, env, request, body.requestId)
    const { status, order } = await createOrder(database, body, address, profile, listProducts, checkout, recipient)
    return json(status, { order })
  }
  const tracking = /^\/api\/orders\/([\w-]{32})$/.exec(pathname)
  if (method === 'GET' && tracking) {
    const order = await database.prepare('SELECT * FROM orders WHERE token = ?').bind(tracking[1]).first()
    if (!order) throw new ApiError(404, 'Commande introuvable.')
    return json(200, { order: formatTrackingOrder(order, address) })
  }
  const paymentRoute = /^\/api\/orders\/([\w-]{32})\/payment$/.exec(pathname)
  if (method === 'PUT' && paymentRoute) {
    const { reference } = await readJson(request)
    return json(200, { order: await reportPayment(database, paymentRoute[1], readPaymentReference(reference), address) })
  }
  if (pathname.startsWith('/api/customer/')) {
    if (method === 'POST' && ['/api/customer/register', '/api/customer/login'].includes(pathname)) {
      const registering = pathname.endsWith('/register')
      const { profile, cookie } = await customerAuth(database, request, env, await readJson(request), registering)
      return json(registering ? 201 : 200, { customer: profile }, cookie)
    }
    if (method === 'POST' && pathname === '/api/customer/logout') {
      return json(200, { customer: null }, await customerLogout(database, request))
    }
    const profile = await customerSession(database, request)
    if (method === 'GET' && pathname === '/api/customer/session') {
      return json(200, { customer: customerProfile(profile) })
    }
    if (!profile) throw new ApiError(401, 'Connectez-vous pour accéder à vos commandes.')
    if (method === 'POST' && pathname === '/api/customer/password') {
      return json(200, { customer: await setCustomerPassword(database, request, env, profile, await readJson(request)) })
    }
    if (method === 'GET' && pathname === '/api/customer/orders') {
      const { results } = await database.prepare('SELECT * FROM orders WHERE customerId = ? ORDER BY id DESC').bind(profile.id).all()
      return json(200, { orders: results.map((order) => formatOrder(order, address, true)) })
    }
    if (method === 'POST' && pathname === '/api/customer/orders/claim') {
      const { token } = await readJson(request)
      return json(200, { order: await claimOrder(database, token, profile.id, address) })
    }
  }
  if (pathname.startsWith('/api/admin/')) {
    if (method === 'POST' && pathname === '/api/admin/login') {
      return json(200, { authenticated: true }, await staffLogin(database, request, env, await readJson(request)))
    }
    if (method === 'POST' && pathname === '/api/admin/logout') {
      return json(200, { authenticated: false }, await staffLogout(database, request, env))
    }
    const authenticated = await staffSession(database, request, env)
    if (method === 'GET' && pathname === '/api/admin/session') return json(200, { authenticated })
    if (!authenticated) throw new ApiError(401, 'Connectez-vous pour accéder au tableau de bord.')
    const statement = (sql, ...values) => database.prepare(sql).bind(...values)
    const activity = await staffActivity({
      query: async (sql, ...values) => (await statement(sql, ...values).all()).results,
      batch: async (statements) => (await database.batch(statements.map(([sql, ...values]) => statement(sql, ...values))))
        .map(({ results }) => results),
    }, url, method, () => readJson(request))
    if (activity) return json(activity.status, activity.body)

    if (method === 'GET' && pathname === '/api/admin/orders') {
      const { results } = await database.prepare(`SELECT * FROM orders
        ORDER BY (status IN ('collected', 'cancelled')), id DESC`).all()
      return json(200, { orders: results.map((order) => formatStaffOrder(order, address)) })
    }
    const orderRoute = /^\/api\/admin\/orders\/(\d{1,15})$/.exec(pathname)
    if (['PATCH', 'PUT'].includes(method) && orderRoute) {
      const change = await readJson(request)
      return json(200, { order: await updateOrder(database, Number(orderRoute[1]), change, address) })
    }
    const orderPaymentRoute = /^\/api\/admin\/orders\/(\d{1,15})\/payment$/.exec(pathname)
    if (method === 'PUT' && orderPaymentRoute) {
      const { reference } = await readJson(request)
      return json(200, { order: await confirmPayment(database, Number(orderPaymentRoute[1]), readPaymentReference(reference), address) })
    }
    if (pathname === '/api/admin/products') {
      if (method === 'GET') return json(200, { products: await listProducts(database) })
      if (method === 'POST') return json(201, { product: await saveProduct(database, await readJson(request, maxProductBodyBytes)) })
    }
    const productRoute = /^\/api\/admin\/products\/([\w-]+)$/.exec(pathname)
    if (['PATCH', 'PUT'].includes(method) && productRoute) {
      return json(200, { product: await saveProduct(database, await readJson(request, maxProductBodyBytes), productRoute[1]) })
    }
  }
  throw new ApiError(404, 'Page introuvable.')
}

export default {
  async fetch(request, env) {
    try {
      return await handleApi(request, env, new URL(request.url))
    } catch (error) {
      if (error instanceof ApiError) return json(error.status, { error: error.message, ...error.details })
      console.error('API Lilou Grill', error instanceof Error ? error.name : 'UnknownError')
      return json(500, { error: 'Le service est momentanément indisponible.' })
    }
  },
}
