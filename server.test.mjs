import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { hashPassword } from './api-shared.mjs'
import { createApp } from './server.mjs'
import { demoProducts, legacyDemoProductsSnapshot } from './seed.mjs'

const password = 'test-password-2026'
const address = '12, rue du Marché'

async function start(options = {}) {
  const server = createApp({ dbPath: ':memory:', demo: true, password, address, orangeMoneyNumber: null, ...options })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    async request(path, { body, method = 'GET', cookie } = {}) {
      const headers = {}
      if (body) headers['Content-Type'] = 'application/json'
      if (cookie) headers.Cookie = cookie
      const response = await fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) })
      return { status: response.status, body: await response.json(), cookie: response.headers.get('set-cookie') }
    },
    stop: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  }
}

async function signIn(app) {
  const login = await app.request('/api/admin/login', { method: 'POST', body: { password } })
  assert.equal(login.status, 200)
  assert.match(login.cookie, /HttpOnly; SameSite=Strict/)
  return login.cookie.split(';')[0]
}

function checkout(first = {}) {
  return { name: 'Awa', requestId: randomUUID(), items: [{ id: 'maquereau-braise', quantity: 2, price: 3800, ...first }] }
}

test('checkout protects against duplicate requests, price changes and unavailable products', async (t) => {
  const app = await start()
  t.after(app.stop)
  const catalog = await app.request('/api/catalog')
  assert.equal(catalog.body.address, address)
  assert.equal(catalog.body.demo, true)
  const maquereau = catalog.body.products.find((product) => product.id === 'maquereau-braise')
  assert.equal(maquereau.discount, 16)
  const stale = await app.request('/api/orders', { method: 'POST', body: checkout({ price: 4500 }) })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'catalog_changed')
  assert.equal(stale.body.products.find((product) => product.id === maquereau.id).promoPrice, 3800)
  const staffCookie = await signIn(app)
  await app.request('/api/admin/products/carpe-braise', { method: 'PATCH', cookie: staffCookie, body: { available: false } })
  const unavailable = await app.request('/api/orders', { method: 'POST', body: checkout({ id: 'carpe-braise', price: 6000 }) })
  assert.equal(unavailable.status, 409)
  assert.equal(unavailable.body.products.find((product) => product.id === 'carpe-braise').available, false)

  const badQuantity = await app.request('/api/orders', { method: 'POST', body: checkout({ quantity: 21 }) })
  assert.equal(badQuantity.status, 400)
  const body = checkout()
  const submit = () => app.request('/api/orders', { method: 'POST', body })
  const simultaneous = await Promise.all([submit(), submit()])
  assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [200, 201])
  assert.deepEqual(simultaneous[0].body, simultaneous[1].body)
  const order = simultaneous[0].body.order
  assert.equal(order.total, 7600)
  assert.equal(order.number, 'LG-0001')
  assert.equal(order.status, 'received')
  const conflict = await app.request('/api/orders', { method: 'POST', body: { ...body, name: 'Binta' } })
  assert.equal(conflict.status, 409)
  assert.equal(conflict.body.code, 'request_conflict')
})

test('team can manage a persistent order and edit the catalog without repricing orders', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lilou-test-'))
  const dbPath = join(directory, 'orders.sqlite')
  t.after(() => rm(directory, { recursive: true, force: true }))
  const app = await start({ dbPath })
  try {
    const forbidden = await app.request('/api/admin/orders')
    assert.equal(forbidden.status, 401)
    const badLogin = await app.request('/api/admin/login', { method: 'POST', body: { password: 'bad' } })
    assert.equal(badLogin.status, 401)
    const cookie = await signIn(app)
    assert.equal((await app.request('/api/admin/session', { cookie })).body.authenticated, true)
    const created = await app.request('/api/orders', { method: 'POST', body: checkout() })
    assert.equal(created.status, 201)
    const { id, token } = created.body.order
    const transition = (status) => app.request(`/api/admin/orders/${id}`, { method: 'PATCH', cookie, body: { status } })
    assert.equal((await transition('ready')).status, 409)
    for (const status of ['preparing', 'ready', 'collected']) {
      assert.equal((await transition(status)).body.order.status, status)
      const tracking = await app.request(`/api/orders/${token}`)
      assert.equal(tracking.body.order.status, status)
    }
    assert.equal((await transition('cancelled')).status, 409)
    assert.equal((await app.request(`/api/orders/${'x'.repeat(32)}`)).status, 404)

    const product = await app.request('/api/admin/products/maquereau-braise', {
      method: 'PATCH', cookie, body: { promoPrice: 3200, available: false },
    })
    assert.equal(product.body.product.promoPrice, 3200)
    const add = await app.request('/api/admin/products', {
      method: 'POST', cookie, body: {
        name: 'Sardines', portion: '3 pièces', description: '', image: '/images/maquereau-braise.webp',
        price: 4000, promoPrice: null, available: true,
      },
    })
    assert.equal(add.status, 201)
    const orders = await app.request('/api/admin/orders', { cookie })
    assert.equal(orders.body.orders[0].token, undefined)
    assert.equal(orders.body.orders[0].total, 7600)
    assert.equal(orders.body.orders[0].items[0].price, 3800)
    const other = await app.request('/api/orders', { method: 'POST', body: checkout({ id: add.body.product.id, price: 4000 }) })
    const cancel = await app.request(`/api/admin/orders/${other.body.order.id}`, { method: 'PATCH', cookie, body: { status: 'cancelled' } })
    assert.equal(cancel.body.order.status, 'cancelled')
    const logout = await app.request('/api/admin/logout', { method: 'POST', cookie })
    assert.equal(logout.body.authenticated, false)
    assert.equal((await app.request('/api/admin/orders', { cookie })).status, 401)
  } finally {
    await app.stop()
  }

  const resumed = await start({ dbPath })
  try {
    const cookie = await signIn(resumed)
    const orders = await resumed.request('/api/admin/orders', { cookie })
    assert.equal(orders.body.orders.length, 2)
    assert.equal(orders.body.orders.find((order) => order.status === 'collected').total, 7600)
    const catalog = await resumed.request('/api/catalog')
    assert.equal(catalog.body.products.find((product) => product.id === 'maquereau-braise').available, false)
  } finally {
    await resumed.stop()
  }
})

test('only staff can confirm a matching Orange Money transfer before preparation', async (t) => {
  const orangeMoneyNumber = '+237 6 00 00 00 00'
  const app = await start({ orangeMoneyNumber })
  t.after(app.stop)
  const cookie = await signIn(app)
  assert.equal((await app.request('/api/catalog')).body.orangeMoney, true)
  const created = await app.request('/api/orders', { method: 'POST', body: { ...checkout(), payment: null } })
  assert.equal(created.status, 201)
  const { id, token, payment } = created.body.order
  assert.deepEqual(payment, { number: '+237 000 000 000', reference: null, confirmedAt: null, demo: true })
  const update = (status) => app.request(`/api/admin/orders/${id}`, { method: 'PATCH', cookie, body: { status } })
  const report = (target, reference) => app.request(`/api/orders/${target}/payment`, { method: 'PUT', body: { reference } })
  const confirm = (target, reference, staff = cookie) => app.request(`/api/admin/orders/${target}/payment`, {
    method: 'PUT', cookie: staff, body: { reference },
  })
  assert.equal((await update('preparing')).status, 409)
  assert.equal((await update('ready')).status, 409)
  assert.equal((await update('collected')).status, 409)
  assert.equal((await report('x'.repeat(32), 'MP123')).status, 404)
  assert.equal((await report(token, 'référence invalide')).status, 400)
  assert.equal((await confirm(id, 'MP123', null)).status, 401)
  assert.equal((await confirm(id, 'MP123')).status, 409)
  assert.equal((await report(token, 'mp123')).body.order.payment.reference, 'MP123')
  assert.equal((await report(token, 'MP124')).status, 200)
  assert.equal((await confirm(id, 'MP123')).status, 409)
  assert.equal((await update('preparing')).status, 409)
  const verified = await confirm(id, 'MP124')
  assert.ok(verified.body.order.payment.confirmedAt)
  assert.equal((await confirm(id, 'MP124')).body.order.payment.confirmedAt, verified.body.order.payment.confirmedAt)
  assert.equal((await report(token, 'MP125')).status, 409)
  assert.equal((await update('preparing')).body.order.status, 'preparing')
  const tracked = await app.request(`/api/orders/${token}`)
  assert.equal(tracked.body.order.payment.confirmedAt, verified.body.order.payment.confirmedAt)

  const second = (await app.request('/api/orders', { method: 'POST', body: checkout() })).body.order
  assert.equal((await report(second.token, 'mp124')).status, 200)
  assert.match((await confirm(second.id, 'MP124')).body.error, /déjà été validé/)
})

const customerPassword = 'ma-phrase-pour-lilou'

test('only staff can reactivate a cancelled order and a stale update cannot change it', async (t) => {
  const app = await start()
  t.after(app.stop)
  const cookie = await signIn(app)
  const secondStaff = await signIn(app)
  const created = (await app.request('/api/orders', { method: 'POST', body: checkout() })).body.order
  const path = `/api/admin/orders/${created.id}`
  const update = (status, expectedVersion, session = cookie) => app.request(path, {
    method: 'PATCH', cookie: session, body: { status, expectedVersion },
  })
  const tracking = () => app.request(`/api/orders/${created.token}`)
  let version = 0
  assert.equal((await update('reactivate', version)).status, 409)
  assert.equal((await update('reactivate')).status, 400)
  for (const original of ['received', 'preparing', 'ready']) {
    if (original !== 'received') {
      const advance = await update(original, version)
      assert.equal(advance.status, 200)
      version = advance.body.order.statusVersion
    }
    const cancel = await update('cancelled', version)
    assert.equal(cancel.status, 200)
    assert.equal(cancel.body.order.cancelledFrom, original)
    version = cancel.body.order.statusVersion
    assert.equal((await tracking()).body.order.status, 'cancelled')
    assert.equal((await update('reactivate', version, '')).status, 401)
    const [first, second] = await Promise.all([
      update('reactivate', version), update('reactivate', version, secondStaff),
    ])
    assert.deepEqual([first.status, second.status].sort(), [200, 409])
    const restored = [first, second].find(({ status }) => status === 200).body.order
    assert.equal(restored.status, original)
    assert.equal(restored.statusVersion, version + 1)
    assert.equal(restored.cancelledFrom, undefined)
    assert.equal(restored.id, created.id)
    assert.equal(restored.total, created.total)
    assert.deepEqual(restored.items, created.items)
    assert.equal((await update('cancelled', version - 1, secondStaff)).body.code, 'order_status_changed')
    version = restored.statusVersion
    const publicOrder = (await tracking()).body.order
    assert.equal(publicOrder.status, original)
    assert.equal(publicOrder.statusVersion, undefined)
    assert.equal(publicOrder.cancelledFrom, undefined)
  }
  assert.equal((await update('collected', version)).status, 200)
  assert.equal((await update('reactivate', version + 1)).status, 409)
})

test('checkout creates one private account with the first order and prepares a reusable login', async (t) => {
  const app = await start()
  t.after(app.stop)
  const startBrowser = async () => {
    const result = await app.request('/api/checkout/session')
    assert.deepEqual(result.body, { customer: null })
    return result.cookie.split(';')[0]
  }
  const cookie = await startBrowser()
  const another = await startBrowser()
  const body = { ...checkout(), name: 'Awa Njoya', phone: '699 01 02 03' }
  const place = (body, cookie) => app.request('/api/checkout', { method: 'POST', body, cookie })
  assert.equal((await place(body)).body.code, 'checkout_session')
  const stale = await place({ ...body, items: [{ ...body.items[0], price: 1 }] }, cookie)
  assert.equal(stale.body.code, 'catalog_changed')
  assert.deepEqual((await app.request('/api/customer/session', { cookie })).body, { customer: null })

  const submitted = await Promise.all([place(body, cookie), place(body, cookie)])
  assert.deepEqual(submitted.map(({ status }) => status).sort(), [200, 201])
  assert.deepEqual(submitted[0].body, submitted[1].body)
  const { order } = submitted[0].body
  const profile = { name: 'Awa Njoya', phone: '+237699010203' }
  assert.deepEqual((await app.request('/api/customer/session', { cookie })).body,
    { customer: { ...profile, needsPassword: true } })
  assert.equal((await place(body, another)).body.code, 'request_conflict')
  assert.equal((await place({ ...body, requestId: randomUUID() }, another)).body.code, 'checkout_account_exists')
  assert.equal((await app.request('/api/customer/orders', { cookie: another })).status, 401)
  const tracking = await app.request('/api/orders/' + order.token)
  assert.equal(tracking.body.order.phone, undefined)
  assert.equal(tracking.body.order.name, undefined)
  const staff = await signIn(app)
  const staffOrders = await app.request('/api/admin/orders', { cookie: staff })
  assert.equal(staffOrders.body.orders[0].phone, profile.phone)

  const setPassword = (cookie) => app.request('/api/customer/password', {
    method: 'POST', cookie, body: { password: customerPassword },
  })
  assert.equal((await setPassword(another)).status, 401)
  assert.deepEqual((await setPassword(cookie)).body, { customer: profile })
  assert.equal((await setPassword(cookie)).status, 409)
  const login = await app.request('/api/customer/login', {
    method: 'POST', body: { phone: profile.phone, password: customerPassword },
  })
  assert.equal(login.status, 200)
  const history = await app.request('/api/customer/orders', { cookie: login.cookie.split(';')[0] })
  assert.deepEqual(history.body.orders, [order])
})

async function registerCustomer(app, name, phone) {
  const account = await app.request('/api/customer/register', {
    method: 'POST', body: { name, phone, password: customerPassword },
  })
  assert.equal(account.status, 201)
  assert.deepEqual(account.body.customer, { name, phone: phone.replaceAll(' ', '') })
  assert.match(account.cookie, /^lilou_customer=.*; Path=\/api; HttpOnly; SameSite=Strict/)
  return account.cookie.split(';')[0]
}

test('customer history stays private across accounts, browsers and a server restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lilou-history-'))
  const dbPath = join(directory, 'orders.sqlite')
  t.after(() => rm(directory, { recursive: true, force: true }))
  const app = await start({ dbPath })
  let otherDeviceCookie
  let createdOrder
  let guestOrder
  try {
    assert.deepEqual((await app.request('/api/customer/session')).body, { customer: null })
    assert.equal((await app.request('/api/customer/orders')).status, 401)
    const staff = await signIn(app)
    assert.equal((await app.request('/api/customer/orders', { cookie: staff })).status, 401)
    const first = await registerCustomer(app, 'Awa', '+1 202 555 0142')
    const second = await registerCustomer(app, 'Binta', '+12025550143')
    assert.equal((await app.request('/api/admin/orders', { cookie: first })).status, 401)
    const duplicate = await app.request('/api/customer/register', {
      method: 'POST', body: { name: 'Awa', phone: '001 (202) 555-0142', password: customerPassword },
    })
    assert.equal(duplicate.status, 409)
    const badPassword = await app.request('/api/customer/login', {
      method: 'POST', body: { identifier: '+12025550142', password: 'incorrect-password' },
    })
    assert.equal(badPassword.status, 401)

    const payload = { ...checkout(), name: undefined }
    const placeOrder = (cookie) => app.request('/api/orders', { method: 'POST', body: payload, cookie })
    const created = await placeOrder(first)
    assert.equal(created.status, 201)
    createdOrder = created.body.order
    assert.equal(createdOrder.name, 'Awa')
    assert.deepEqual((await placeOrder(first)).body, { order: createdOrder })
    const retryAsOther = await app.request('/api/orders', { method: 'POST', body: { ...payload, name: 'Awa' }, cookie: second })
    const retryAsGuest = await app.request('/api/orders', { method: 'POST', body: { ...payload, name: 'Awa' } })
    for (const conflict of [retryAsOther, retryAsGuest]) {
      assert.equal(conflict.status, 409)
      assert.equal(conflict.body.order, undefined)
    }
    const history = await app.request('/api/customer/orders', { cookie: first })
    assert.deepEqual(history.body.orders, [createdOrder])
    assert.deepEqual((await app.request('/api/customer/orders', { cookie: second })).body.orders, [])

    const guest = await app.request('/api/orders', { method: 'POST', body: checkout() })
    assert.equal(guest.status, 201)
    guestOrder = guest.body.order
    const claim = (token, cookie) => app.request('/api/customer/orders/claim', { method: 'POST', body: { token }, cookie })
    assert.equal((await claim(guestOrder.token)).status, 401)
    assert.equal((await claim(createdOrder.token, second)).status, 404)
    assert.equal((await claim('LG-0002', second)).status, 400)
    assert.equal((await claim('x'.repeat(32), second)).status, 404)
    assert.deepEqual((await claim(guestOrder.token, first)).body, { order: guestOrder })
    assert.deepEqual((await claim(guestOrder.token, first)).body, { order: guestOrder })
    assert.equal((await claim(guestOrder.token, second)).status, 404)
    assert.deepEqual((await app.request(`/api/orders/${guestOrder.token}`)).body, { order: { ...guestOrder, inAccount: true } })

    const login = await app.request('/api/customer/login', {
      method: 'POST', body: { phone: '001 202 555 0142', password: customerPassword },
    })
    assert.equal(login.status, 200)
    otherDeviceCookie = login.cookie.split(';')[0]
    assert.notEqual(otherDeviceCookie, first)
    const loggedOut = await app.request('/api/customer/logout', { method: 'POST', body: {}, cookie: first })
    assert.deepEqual(loggedOut.body, { customer: null })
    assert.equal((await app.request('/api/customer/orders', { cookie: first })).status, 401)
    const deviceHistory = await app.request('/api/customer/orders', { cookie: otherDeviceCookie })
    assert.deepEqual(deviceHistory.body.orders, [guestOrder, createdOrder])
  } finally {
    await app.stop()
  }

  const reopened = await start({ dbPath })
  try {
    const { body } = await reopened.request('/api/customer/orders', { cookie: otherDeviceCookie })
    assert.deepEqual(body.orders, [guestOrder, createdOrder])
  } finally {
    await reopened.stop()
  }
})

test('an existing SQLite database keeps guest orders and edits through catalog migration', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lilou-legacy-'))
  const dbPath = join(directory, 'orders.sqlite')
  t.after(() => rm(directory, { recursive: true, force: true }))
  const legacy = new DatabaseSync(dbPath)
  legacy.exec(`
    CREATE TABLE products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, portion TEXT NOT NULL, description TEXT NOT NULL,
      image TEXT NOT NULL, price INTEGER NOT NULL, promoPrice INTEGER, available INTEGER NOT NULL
    );
    CREATE TABLE orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
      requestId TEXT NOT NULL UNIQUE, requestHash TEXT NOT NULL, status TEXT NOT NULL,
      total INTEGER NOT NULL, items TEXT NOT NULL, createdAt TEXT NOT NULL
    );
  `)
  const insert = legacy.prepare('INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const { id, name, portion, description, image, price, promoPrice, available } of legacyDemoProductsSnapshot) {
    insert.run(id, name, portion, description, image, price, promoPrice, Number(available))
  }
  legacy.prepare('UPDATE products SET price = 8100 WHERE id = ?').run('capitaine-braise')
  const token = 'a'.repeat(32)
  const submission = checkout({ id: 'dorade-royale', price: 5500, quantity: 1 })
  const requestHash = createHash('sha256').update(JSON.stringify({ name: submission.name, sorted: submission.items })).digest('hex')
  const lines = JSON.stringify([{ ...submission.items[0], name: 'Dorade royale', portion: '1 poisson' }])
  legacy.prepare('INSERT INTO orders VALUES (1, ?, ?, ?, ?, ?, 5500, ?, ?)')
    .run('Awa', token, submission.requestId, requestHash, 'collected', lines, new Date().toISOString())
  legacy.prepare('INSERT INTO orders VALUES (2, ?, ?, ?, ?, ?, 5500, ?, ?)')
    .run('Awa', 'b'.repeat(32), randomUUID(), requestHash, 'cancelled', lines, new Date().toISOString())
  legacy.close()

  const production = await start({ dbPath, demo: false })
  try {
    const { body } = await production.request('/api/catalog')
    assert.equal(body.products.length, legacyDemoProductsSnapshot.length)
  } finally {
    await production.stop()
  }

  const demo = await start({ dbPath })
  try {
    const { body } = await demo.request('/api/catalog')
    assert.deepEqual(body.products.map(({ id }) => id), ['capitaine-braise', ...demoProducts.map(({ id }) => id)])
    assert.equal(body.products[0].price, 8100)
    const tracking = await demo.request(`/api/orders/${token}`)
    assert.equal(tracking.body.order.status, 'collected')
    assert.equal(tracking.body.order.total, 5500)
    assert.equal(tracking.body.order.items[0].name, 'Dorade royale')
    const staff = await signIn(demo)
    const cancelled = (await demo.request('/api/admin/orders', { cookie: staff })).body.orders.find(({ id }) => id === 2)
    assert.equal(cancelled.cancelledFrom, null)
    assert.equal(cancelled.statusVersion, 0)
    const restored = await demo.request('/api/admin/orders/2', {
      method: 'PATCH', cookie: staff, body: { status: 'reactivate', expectedVersion: 0 },
    })
    assert.equal(restored.status, 200)
    assert.equal(restored.body.order.status, 'received')
    assert.equal(restored.body.order.total, 5500)
    const replay = await demo.request('/api/orders', { method: 'POST', body: submission })
    assert.equal(replay.status, 200)
    assert.deepEqual(replay.body, tracking.body)
    const cookie = await registerCustomer(demo, 'Awa', '+12025550142')
    const imported = await demo.request('/api/customer/orders/claim', { method: 'POST', body: { token }, cookie })
    assert.deepEqual(imported.body, tracking.body)
  } finally {
    await demo.stop()
  }
})

test('an existing account number can order as a guest without joining or exposing that account', async (t) => {
  const app = await start()
  t.after(app.stop)
  const owner = await registerCustomer(app, 'Awa', '+12025550142')
  const browser = await app.request('/api/checkout/session')
  const cookie = browser.cookie.split(';')[0]
  const otherBrowser = (await app.request('/api/checkout/session')).cookie.split(';')[0]
  const place = (body, session = cookie) => app.request('/api/checkout', { method: 'POST', body, cookie: session })
  const body = { ...checkout(), name: 'Binta', phone: '+1 202 555 0142' }
  const staff = await signIn(app)

  const refused = await place(body)
  assert.equal(refused.status, 409)
  assert.equal(refused.body.code, 'checkout_account_exists')
  assert.equal((await app.request('/api/admin/orders', { cookie: staff })).body.orders.length, 0)

  const guestBody = { ...body, guest: true }
  const submitted = await Promise.all([place(guestBody), place(guestBody)])
  assert.deepEqual(submitted.map(({ status }) => status).sort(), [200, 201])
  assert.deepEqual(submitted[0].body, submitted[1].body)
  const { order } = submitted[0].body
  assert.equal(order.name, 'Binta')

  // The replay stays tied to the anonymous browser that started it, and to the same request.
  const stolen = await place(guestBody, otherBrowser)
  assert.equal(stolen.status, 409)
  assert.equal(stolen.body.code, 'request_conflict')
  assert.equal(stolen.body.order, undefined)
  assert.equal((await place(body)).body.code, 'request_conflict')
  assert.equal((await app.request('/api/orders', { method: 'POST', body: { ...checkout(), requestId: body.requestId, name: 'Binta' } })).status, 409)

  assert.deepEqual((await app.request('/api/customer/session', { cookie })).body, { customer: null })
  assert.deepEqual((await app.request('/api/customer/orders', { cookie: owner })).body.orders, [])
  const tracking = (await app.request(`/api/orders/${order.token}`)).body.order
  assert.equal(tracking.phone, undefined)
  assert.equal(tracking.name, undefined)
  assert.equal(tracking.inAccount, undefined)
  const staffOrder = (await app.request('/api/admin/orders', { cookie: staff })).body.orders[0]
  assert.equal(staffOrder.phone, '+12025550142')

  // Only the private link attaches the order, from a signed-in session.
  const claimed = await app.request('/api/customer/orders/claim', { method: 'POST', body: { token: order.token }, cookie: owner })
  assert.equal(claimed.status, 200)
  assert.equal((await app.request(`/api/orders/${order.token}`)).body.order.inAccount, true)

  // A guest choice with an unused number does not create the account either.
  const fresh = { ...checkout(), name: 'Cora', phone: '+1 202 555 0199', guest: true }
  assert.equal((await place(fresh, otherBrowser)).status, 201)
  assert.deepEqual((await app.request('/api/customer/session', { cookie: otherBrowser })).body, { customer: null })
  const cora = await registerCustomer(app, 'Cora', '+12025550199')
  assert.deepEqual((await app.request('/api/customer/orders', { cookie: cora })).body.orders, [])
  assert.equal((await place({ ...fresh, requestId: checkout().requestId }, cora)).status, 201)
  assert.deepEqual((await app.request('/api/customer/orders', { cookie: cora })).body.orders, [])
})

test('new numbers must match their country format while existing accounts keep their access', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lilou-phone-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const dbPath = join(directory, 'orders.sqlite')
  await (await start({ dbPath })).stop()
  const salt = randomBytes(16)
  const legacyPhone = '+1123456789'
  const legacy = new DatabaseSync(dbPath)
  legacy.prepare('INSERT INTO customers (id, name, identifier, salt, passwordHash) VALUES (1, ?, ?, ?, ?)')
    .run('Awa', legacyPhone, salt, await hashPassword(customerPassword, salt))
  legacy.close()

  const app = await start({ dbPath })
  t.after(app.stop)
  for (const phone of ['+237 12345', '+33 12345678']) {
    const refused = await app.request('/api/customer/register', {
      method: 'POST', body: { name: 'Binta', phone, password: customerPassword },
    })
    assert.equal(refused.status, 400)
    assert.equal(refused.body.code, 'invalid_phone')
    assert.equal(refused.body.field, 'phone')
  }
  const login = await app.request('/api/customer/login', { method: 'POST', body: { phone: legacyPhone, password: customerPassword } })
  assert.equal(login.status, 200)

  const session = async () => (await app.request('/api/checkout/session')).cookie.split(';')[0]
  const place = async (phone, extra = {}) => app.request('/api/checkout', {
    method: 'POST', cookie: await session(), body: { ...checkout(), name: 'Awa', phone, ...extra },
  })
  assert.equal((await place('+237 12345')).body.code, 'invalid_phone')
  assert.equal((await place(legacyPhone)).body.code, 'checkout_account_exists')
  assert.equal((await place(legacyPhone, { guest: true })).status, 201)
  assert.equal((await place('699 01 02 03')).status, 201)
})

test('staff can enter a verified Orange Money reference and record an off-site refund once', async (t) => {
  const app = await start({ demo: false, orangeMoneyNumber: '+237 6 00 00 00 00' })
  t.after(app.stop)
  const cookie = await signIn(app)
  const added = await app.request('/api/admin/products', {
    method: 'POST', cookie, body: {
      name: 'Sardines', portion: '3 pièces', description: '', image: '/images/maquereau-braise.webp',
      price: 4000, promoPrice: null, available: true,
    },
  })
  assert.equal(added.status, 201)
  const order = async () => (await app.request('/api/orders', {
    method: 'POST', body: checkout({ id: added.body.product.id, price: 4000 }),
  })).body.order
  const put = (path, body, session = cookie) => app.request(path, { method: 'PUT', cookie: session, body })
  const patch = (target, body) => app.request(`/api/admin/orders/${target.id}`, { method: 'PATCH', cookie, body })
  const report = (target, reference) => app.request(`/api/orders/${target.token}/payment`, { method: 'PUT', body: { reference } })

  const first = await order()
  const payment = `/api/admin/orders/${first.id}/payment`
  assert.equal((await report(first, 'wrong-ref')).status, 200)
  const staffBody = { reference: 'om-staff-1', staffReference: true, expectedVersion: 2 }
  assert.equal((await put(payment, staffBody, '')).status, 401)
  assert.equal((await put(payment, { reference: 'om-staff-1', staffReference: true })).status, 400)
  assert.equal((await report(first, 'wrong-ref-updated')).status, 200)
  assert.equal((await report(first, 'wrong-ref-updated')).status, 200)
  const stale = await put(payment, { ...staffBody, expectedVersion: 1 })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'order_status_changed')
  assert.equal((await put(payment, { reference: 'OM-STAFF-1' })).status, 409)
  const confirmed = await put(payment, staffBody)
  assert.equal(confirmed.status, 200)
  assert.equal(confirmed.body.order.payment.reference, 'OM-STAFF-1')
  assert.equal(confirmed.body.order.payment.source, 'staff')
  assert.equal(confirmed.body.order.statusVersion, 3)
  assert.deepEqual((await put(payment, staffBody)).body, confirmed.body)
  const second = await order()
  const duplicate = await put(`/api/admin/orders/${second.id}/payment`, { ...staffBody, expectedVersion: 0 })
  assert.equal(duplicate.status, 409)
  assert.match(duplicate.body.error, /déjà été validé/)

  // A paid cancellation first needs a refund, which only staff record after checking it outside the site.
  const cancelled = await patch(first, { status: 'cancelled', expectedVersion: confirmed.body.order.statusVersion })
  const pendingRefundVersion = cancelled.body.order.statusVersion
  assert.equal(cancelled.body.order.payment.refund.status, 'due')
  assert.equal((await app.request(`/api/orders/${first.token}`)).body.order.payment.refund.status, 'due')
  const refundPath = `/api/admin/orders/${first.id}/refund`
  const refundBody = { verified: true, expectedVersion: pendingRefundVersion }
  assert.equal((await put(refundPath, refundBody, '')).status, 401)
  assert.equal((await put(refundPath, { expectedVersion: pendingRefundVersion })).status, 400)
  assert.equal((await put(refundPath, { verified: true })).status, 400)
  assert.equal((await put(refundPath, { verified: true, expectedVersion: pendingRefundVersion - 1 })).body.code, 'order_status_changed')
  const refunded = await put(refundPath, refundBody)
  assert.equal(refunded.status, 200)
  assert.equal(refunded.body.order.payment.refund.status, 'recorded')
  assert.equal(refunded.body.order.payment.reference, 'OM-STAFF-1')
  assert.equal((await put(refundPath, refundBody)).body.order.payment.refund.recordedAt,
    refunded.body.order.payment.refund.recordedAt)
  const seen = (await app.request(`/api/orders/${first.token}`)).body.order
  assert.equal(seen.payment.refund.status, 'recorded')
  assert.equal(seen.payment.reference, 'OM-STAFF-1')
  const blocked = await patch(first, { status: 'reactivate', expectedVersion: refunded.body.order.statusVersion })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.code, 'refund_recorded')

  // Ordinary reactivations and orders that were never paid are unchanged.
  const third = await order()
  assert.equal((await report(third, 'OM-THIRD')).status, 200)
  const thirdPaid = await put(`/api/admin/orders/${third.id}/payment`, { reference: 'OM-THIRD', expectedVersion: 1 })
  assert.equal(thirdPaid.body.order.payment.source, undefined)
  const thirdCancelled = await patch(third, { status: 'cancelled', expectedVersion: thirdPaid.body.order.statusVersion })
  assert.equal(thirdCancelled.body.order.payment.refund.status, 'due')
  const restored = await patch(third, { status: 'reactivate', expectedVersion: thirdCancelled.body.order.statusVersion })
  assert.equal(restored.status, 200)
  assert.equal(restored.body.order.status, 'received')
  assert.equal(restored.body.order.payment.refund, undefined)
  const unpaid = await order()
  const unpaidCancelled = await patch(unpaid, { status: 'cancelled', expectedVersion: 0 })
  assert.equal(unpaidCancelled.body.order.payment.refund, undefined)
  assert.equal((await put(`/api/admin/orders/${unpaid.id}/refund`, { verified: true, expectedVersion: 1 })).status, 409)
  assert.equal((await patch(unpaid, { status: 'reactivate', expectedVersion: 1 })).status, 200)
})

test('e-mail authentication is disabled without deleting legacy account data', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lilou-customer-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const dbPath = join(directory, 'orders.sqlite')
  const initial = await start({ dbPath })
  await initial.stop()

  const salt = randomBytes(16)
  const session = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(session).digest('hex')
  const legacy = new DatabaseSync(dbPath)
  legacy.exec('ALTER TABLE customers RENAME COLUMN identifier TO email')
  legacy.prepare('INSERT INTO customers (id, name, email, salt, passwordHash) VALUES (1, ?, ?, ?, ?)')
    .run('Awa', 'awa@example.test', salt, await hashPassword(customerPassword, salt))
  legacy.prepare('INSERT INTO customer_sessions VALUES (?, 1, ?)').run(tokenHash, Date.now() + 60_000)
  legacy.prepare(`INSERT INTO orders (name, token, requestId, requestHash, status, total, items, createdAt, customerId)
    VALUES ('Awa', ?, ?, ?, 'collected', 3800, '[]', ?, 1)`)
    .run(randomBytes(24).toString('base64url'), randomUUID(), 'legacy-request', new Date().toISOString())
  legacy.close()

  const reopened = await start({ dbPath })
  t.after(reopened.stop)
  const cookie = `lilou_customer=${session}`
  assert.deepEqual((await reopened.request('/api/customer/session', { cookie })).body, { customer: null })
  assert.equal((await reopened.request('/api/customer/orders', { cookie })).status, 401)
  for (const field of ['email', 'identifier', 'phone']) {
    const login = await reopened.request('/api/customer/login', {
      method: 'POST', body: { [field]: 'awa@example.test', password: customerPassword },
    })
    assert.equal(login.status, 400)
    assert.equal(login.cookie, null)
  }
  const legacySignup = await reopened.request('/api/customer/register', {
    method: 'POST', body: { name: 'Awa', email: 'awa@example.test', password: customerPassword },
  })
  assert.equal(legacySignup.status, 400)
  const data = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const order = data.prepare('SELECT customers.identifier FROM customers JOIN orders ON customers.id = orders.customerId').get()
    assert.equal(order.identifier, 'awa@example.test')
  } finally {
    data.close()
  }
})
