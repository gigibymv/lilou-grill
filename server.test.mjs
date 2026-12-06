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
  return { name: 'Awa', requestId: randomUUID(), items: [{ id: 'maquereau-braise', quantity: 2, price: 2000, ...first }] }
}

test('staff activity uses Douala order dates and keeps client history and notes private', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-06T10:00:00.000Z') })
  const directory = await mkdtemp(join(tmpdir(), 'lilou-activity-'))
  const dbPath = join(directory, 'test.sqlite')
  t.after(() => rm(directory, { recursive: true, force: true }))
  const app = await start({ dbPath, orangeMoneyNumber: '+237699000001' })
  t.after(app.stop)
  const cookie = await signIn(app)
  const register = async (phone) => {
    const response = await app.request('/api/customer/register', {
      method: 'POST', body: { name: 'Awa', phone, password: 'private-test-password' },
    })
    assert.equal(response.status, 201)
    return response.cookie.split(';')[0]
  }
  const customer = await register('+237699123456')
  const namesake = await register('+237699123457')
  const order = async (session, withSide = false) => {
    const body = checkout()
    if (withSide) body.items.push({ id: 'baton-de-manioc', quantity: 1, price: 500 })
    const response = await app.request('/api/orders', { method: 'POST', cookie: session, body })
    assert.equal(response.status, 201)
    return response.body.order
  }
  const [collected, earlier, open, cancelled, waiting] = await Promise.all([
    order(customer, true), order(customer), order(namesake), order(), order(),
  ])
  const payment = async ({ id, token }) => {
    const body = { reference: `TEST-${id}` }
    assert.equal((await app.request(`/api/orders/${token}/payment`, { method: 'PUT', body })).status, 200)
    assert.equal((await app.request(`/api/admin/orders/${id}/payment`, { method: 'PUT', cookie, body })).status, 200)
  }
  const changeStatus = async ({ id }, status) => {
    const response = await app.request(`/api/admin/orders/${id}`, { method: 'PATCH', cookie, body: { status } })
    assert.equal(response.body.order?.status, status)
  }
  for (const completed of [collected, earlier]) {
    await payment(completed)
    for (const status of ['preparing', 'ready', 'collected']) await changeStatus(completed, status)
  }
  await payment(cancelled)
  await changeStatus(cancelled, 'cancelled')
  assert.equal((await app.request(`/api/orders/${open.token}/payment`, {
    method: 'PUT', body: { reference: 'TEST-OPEN' },
  })).status, 200)
  const database = new DatabaseSync(dbPath)
  try {
    const setDate = database.prepare('UPDATE orders SET createdAt = ? WHERE id = ?')
    setDate.run('2026-12-05T23:00:00.000Z', collected.id)
    setDate.run('2026-12-05T22:59:59.999Z', earlier.id)
    setDate.run('2026-11-23T01:00:00.000Z', open.id)
    setDate.run('2026-11-23T01:00:00.000Z', waiting.id)
    database.prepare('INSERT INTO customers (name, identifier, salt, passwordHash) VALUES (?, ?, ?, ?)')
      .run('Ancien client', '+237699000002@example.test', randomBytes(16), randomBytes(64))
  } finally {
    database.close()
  }

  assert.equal((await app.request('/api/admin/overview', { cookie: customer })).status, 401)
  assert.equal((await app.request('/api/admin/overview?days=2', { cookie })).status, 400)
  const today = (await app.request('/api/admin/overview', { cookie })).body
  assert.deepEqual(today.queue, { verify: 1, awaiting: 1, start: 0, preparing: 0, ready: 0 })
  assert.deepEqual(today.totals, { orders: 1, collected: 1, sales: 4500, clients: 1 })
  assert.deepEqual(today.trend[0], { bucket: '2026-12-06T00', sales: 4500 })
  assert.deepEqual(today.products.map(({ id, quantity }) => [id, quantity]), [['maquereau-braise', 2], ['baton-de-manioc', 1]])
  const week = (await app.request('/api/admin/overview?days=7', { cookie })).body
  assert.equal(week.totals.sales, 8500)
  assert.deepEqual(week.trend.slice(-2), [
    { bucket: '2026-12-05', sales: 4000 }, { bucket: '2026-12-06', sales: 4500 },
  ])
  assert.deepEqual(week.queue, today.queue)

  const { clients } = (await app.request('/api/admin/clients?q=awa', { cookie })).body
  assert.equal(clients.length, 2)
  const [legacy] = (await app.request('/api/admin/clients?q=ancien', { cookie })).body.clients
  assert.equal(legacy.phone, null)
  assert.deepEqual((await app.request('/api/admin/clients?q=699000002', { cookie })).body.clients, [])
  const [matched] = (await app.request('/api/admin/clients?q=699%20123%20456', { cookie })).body.clients
  assert.equal(matched.collected, 2)
  assert.equal(matched.phone, '+237699123456')
  const detailPath = `/api/admin/clients/${matched.id}`
  assert.equal((await app.request(detailPath, { cookie: customer })).status, 401)
  const notePath = `${detailPath}/notes`
  const noteOptions = { method: 'POST', body: { text: 'Préfère être appelé avant le retrait.', requestId: randomUUID() } }
  assert.equal((await app.request(notePath, { ...noteOptions, cookie: customer })).status, 401)
  const append = (body) => app.request(notePath, { ...noteOptions, cookie, body })
  const [note, secondNote] = await Promise.all([
    append(noteOptions.body), append({ text: 'Retire habituellement le midi.', requestId: randomUUID() }),
  ])
  assert.equal(note.status, 201)
  assert.equal(secondNote.status, 201)
  assert.deepEqual((await append(noteOptions.body)).body, note.body)
  assert.equal((await append({ ...noteOptions.body, text: 'Autre note' })).status, 409)
  const details = (await app.request(detailPath, { cookie })).body
  assert.deepEqual(new Set(details.orders.map(({ id }) => id)), new Set([collected.id, earlier.id]))
  assert.equal(details.notes.length, 2)
  assert.equal(details.client.identifier, undefined)
  assert.equal(details.orders[0].token, undefined)
  assert.equal((await app.request('/api/customer/orders', { cookie: customer })).body.notes, undefined)
})

test('checkout protects against duplicate requests, price changes and unavailable products', async (t) => {
  const app = await start()
  t.after(app.stop)
  const catalog = await app.request('/api/catalog')
  assert.equal(catalog.body.address, address)
  assert.equal(catalog.body.demo, true)
  const maquereau = catalog.body.products.find((product) => product.id === 'maquereau-braise')
  assert.equal(maquereau.family, 'Poissons')
  for (const [subcategory, prices] of Object.entries({ Maquereau: [2000, 4000], Carpe: [3000, 5000] })) {
    const options = catalog.body.products.filter((product) => product.subcategory === subcategory)
    assert.deepEqual(options.map((product) => product.price), prices)
    assert.ok(options.every((product) => product.family === 'Poissons'))
  }
  const brochette = catalog.body.products.find((product) => product.id === 'brochettes-grillees')
  assert.equal(brochette.portion, '1 brochette')
  assert.equal(brochette.price, 1000)
  assert.equal(brochette.promoPrice, null)
  const stale = await app.request('/api/orders', { method: 'POST', body: checkout({ price: 4500 }) })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'catalog_changed')
  assert.equal(stale.body.products.find((product) => product.id === maquereau.id).price, 2000)
  const staffCookie = await signIn(app)
  await app.request('/api/admin/products/carpe-braise', { method: 'PATCH', cookie: staffCookie, body: { available: false } })
  const unavailable = await app.request('/api/orders', { method: 'POST', body: checkout({ id: 'carpe-braise', price: 3000 }) })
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
  assert.equal(order.total, 4000)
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
      method: 'PATCH', cookie, body: { promoPrice: 1800, available: false, portion: '' },
    })
    assert.equal(product.body.product.promoPrice, 1800)
    assert.equal(product.body.product.portion, '')
    const add = await app.request('/api/admin/products', {
      method: 'POST', cookie, body: {
        name: 'Sardines', description: '', image: '/images/maquereau-braise.webp',
        price: 4000, promoPrice: null, available: true, family: 'Poissons', subcategory: 'Sardine',
      },
    })
    assert.equal(add.status, 201)
    assert.equal(add.body.product.portion, '')
    assert.equal(add.body.product.subcategory, 'Sardine')
    assert.equal(add.body.product.family, 'Poissons')
    const orders = await app.request('/api/admin/orders', { cookie })
    assert.equal(orders.body.orders[0].token, undefined)
    assert.equal(orders.body.orders[0].total, 4000)
    assert.equal(orders.body.orders[0].items[0].price, 2000)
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
    assert.equal(orders.body.orders.find((order) => order.status === 'collected').total, 4000)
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
  const initialTracking = (await app.request(`/api/orders/${token}`)).body.order
  assert.equal(initialTracking.name, undefined)
  assert.equal(initialTracking.payment.referenceSubmitted, false)
  const reported = (await report(token, 'mp123')).body.order
  assert.equal(reported.name, undefined)
  assert.equal(reported.payment.reference, undefined)
  assert.equal(reported.payment.referenceSubmitted, true)
  assert.equal((await report(token, 'MP124')).status, 200)
  assert.equal((await confirm(id, 'MP123')).status, 409)
  assert.equal((await update('preparing')).status, 409)
  const verified = await confirm(id, 'MP124')
  assert.equal(verified.body.order.payment.reference, 'MP124')
  assert.ok(verified.body.order.payment.confirmedAt)
  assert.equal((await confirm(id, 'MP124')).body.order.payment.confirmedAt, verified.body.order.payment.confirmedAt)
  assert.equal((await report(token, 'MP125')).status, 409)
  assert.equal((await update('preparing')).body.order.status, 'preparing')
  const tracked = await app.request(`/api/orders/${token}`)
  assert.equal(tracked.body.order.payment.reference, undefined)
  assert.equal(tracked.body.order.payment.referenceSubmitted, true)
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
    const { name, ...publicGuestOrder } = guestOrder
    assert.deepEqual((await app.request(`/api/orders/${guestOrder.token}`)).body, { order: publicGuestOrder })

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
    assert.equal(tracking.body.order.name, undefined)
    assert.deepEqual(replay.body.order, { ...tracking.body.order, name: submission.name })
    const cookie = await registerCustomer(demo, 'Awa', '+12025550142')
    const imported = await demo.request('/api/customer/orders/claim', { method: 'POST', body: { token }, cookie })
    assert.deepEqual(imported.body, replay.body)
  } finally {
    await demo.stop()
  }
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
