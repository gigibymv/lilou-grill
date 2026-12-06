import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import { demoSides } from '../seed.mjs'

const base = process.env.LILOU_WORKER_URL ?? 'http://127.0.0.1:8875'
const hostname = new URL(base).hostname
if (!['127.0.0.1', 'localhost'].includes(hostname)) {
  throw new Error('Les tests Cloudflare doivent viser une base locale de démonstration.')
}
const staffPassword = process.env.LILOU_LOCAL_ADMIN_PASSWORD
if (!staffPassword) throw new Error('Renseignez LILOU_LOCAL_ADMIN_PASSWORD avec le mot de passe de test.')
const ip = '198.51.100.12'
const get = async (path, cookie) => request('GET', path, undefined, cookie)
async function request(method, path, body, cookie) {
  const response = await fetch(base + path, {
    method,
    headers: {
      'CF-Connecting-IP': ip,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json()
  return { status: response.status, data, cookie: response.headers.get('set-cookie')?.split(';')[0] }
}

for (const path of ['/', '/mon-compte', '/equipe', '/suivi/01234567890123456789012345678901']) {
  const response = await fetch(base + path)
  assert.equal(response.status, 200, path)
  assert.match(await response.text(), /<title>Lilou Grill/)
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
}
const catalog = await get('/api/catalog')
assert.equal(catalog.status, 200)
for (const side of demoSides) {
  assert.equal(catalog.data.products.find(({ id }) => id === side.id)?.category, 'side')
}
const item = catalog.data.products.find(({ id }) => id === 'maquereau-braise')
const side = catalog.data.products.find(({ id }) => id === 'baton-de-manioc')
const body = {
  name: 'Client de test',
  requestId: randomUUID(),
  items: [{ id: item.id, quantity: 2, price: item.promoPrice }, { id: side.id, quantity: 1, price: side.price }],
}
const results = await Promise.all([request('POST', '/api/orders', body), request('POST', '/api/orders', body)])
assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201], JSON.stringify(results))
const [{ data: { order } }, { data: { order: duplicate } }] = results
assert.equal(order.token, duplicate.token)
assert.equal(order.total, 2 * item.promoPrice + side.price)
assert.equal((await get('/api/orders/' + order.token)).data.order.status, 'received')
const stale = await request('POST', '/api/orders', { ...body, requestId: randomUUID(), items: [{ ...body.items[1], price: 1 }] })
assert.equal(stale.status, 409)
assert.equal(stale.data.code, 'catalog_changed')

const phone = `+1202${randomInt(1000000, 10000000)}`
const client = { name: 'Awa', phone, password: 'cloudflare-local-mot-de-passe' }
const registration = await request('POST', '/api/customer/register', client)
assert.equal(registration.status, 201, JSON.stringify(registration.data))
assert.deepEqual(registration.data.customer, { name: 'Awa', phone })
assert.ok(registration.cookie)
const firstHistory = await get('/api/customer/orders', registration.cookie)
assert.deepEqual(firstHistory.data.orders, [])
assert.equal((await request('POST', '/api/customer/orders/claim', { token: order.token }, registration.cookie)).status, 200)
const attached = await get('/api/customer/orders', registration.cookie)
assert.equal(attached.data.orders[0].token, order.token)
const customerOrder = await request('POST', '/api/orders', { ...body, requestId: randomUUID(), name: undefined }, registration.cookie)
assert.equal(customerOrder.status, 201, JSON.stringify(customerOrder.data))
assert.equal(customerOrder.data.order.name, 'Awa')
assert.equal((await get('/api/customer/orders', registration.cookie)).data.orders.length, 2)

const duplicatePhone = await request('POST', '/api/customer/register', { ...client, phone: '00 1 202 ' + phone.slice(-7) })
assert.equal(duplicatePhone.status, 409)
const another = await request('POST', '/api/customer/register', { ...client, phone: '+1203' + phone.slice(-7) })
assert.ok(another.cookie)
assert.deepEqual((await get('/api/customer/orders', another.cookie)).data.orders, [])
assert.equal((await request('POST', '/api/customer/orders/claim', { token: order.token }, another.cookie)).status, 404)
assert.equal((await request('POST', '/api/customer/logout', {}, registration.cookie)).status, 200)
assert.equal((await get('/api/customer/orders', registration.cookie)).status, 401)
const rejectedEmail = await request('POST', '/api/customer/login', { password: client.password, identifier: 'awa@example.test' })
assert.equal(rejectedEmail.status, 400)
const reconnected = await request('POST', '/api/customer/login', { password: client.password, phone: '00 1 202 ' + phone.slice(-7) })
assert.equal(reconnected.status, 200, JSON.stringify(reconnected.data))
assert.equal((await get('/api/customer/orders', reconnected.cookie)).data.orders.length, 2)

const staff = await request('POST', '/api/admin/login', { password: staffPassword })
assert.equal(staff.status, 200, JSON.stringify(staff.data))
assert.equal((await get('/api/admin/overview', reconnected.cookie)).status, 401)
const salesBefore = await get('/api/admin/overview?days=7', staff.cookie)
assert.equal(salesBefore.status, 200, JSON.stringify(salesBefore.data))
if (catalog.data.orangeMoney) {
  const reference = `MP-${randomUUID()}`.toUpperCase()
  const staffOrder = `/api/admin/orders/${order.id}`
  const trackingPayment = `/api/orders/${order.token}/payment`
  assert.ok(order.payment.number)
  assert.equal(order.payment.confirmedAt, null)
  assert.equal((await request('PATCH', staffOrder, { status: 'preparing' }, staff.cookie)).status, 409)
  assert.equal((await request('PUT', `${staffOrder}/payment`, { reference })).status, 401)
  assert.equal((await request('PUT', trackingPayment, { reference: 'INVALID !' })).status, 400)
  assert.equal((await request('PUT', trackingPayment, { reference })).data.order.payment.reference, reference)
  assert.equal((await request('PUT', `${staffOrder}/payment`, { reference: 'OTHER' }, staff.cookie)).status, 409)
  assert.equal((await request('PATCH', staffOrder, { status: 'preparing' }, staff.cookie)).status, 409)
  const confirmation = await request('PUT', `${staffOrder}/payment`, { reference }, staff.cookie)
  assert.equal(confirmation.status, 200, JSON.stringify(confirmation.data))
  assert.ok(confirmation.data.order.payment.confirmedAt)
  assert.equal((await request('PUT', `/api/orders/${customerOrder.data.order.token}/payment`, { reference })).status, 200)
  assert.equal((await request('PUT', `/api/admin/orders/${customerOrder.data.order.id}/payment`, { reference }, staff.cookie)).status, 409)
}
for (const status of ['preparing', 'ready', 'collected']) {
  const update = await request('PATCH', '/api/admin/orders/' + order.id, { status }, staff.cookie)
  assert.equal(update.status, 200, JSON.stringify(update.data))
  assert.equal((await get('/api/orders/' + order.token)).data.order.status, status)
}
const salesAfter = await get('/api/admin/overview?days=7', staff.cookie)
assert.equal(salesAfter.status, 200, JSON.stringify(salesAfter.data))
assert.equal(salesAfter.data.totals.sales, salesBefore.data.totals.sales + order.total)
const directory = await get('/api/admin/clients?q=' + encodeURIComponent(phone), staff.cookie)
assert.equal(directory.status, 200, JSON.stringify(directory.data))
const clientEntry = directory.data.clients.find((entry) => entry.phone === phone)
assert.ok(clientEntry)
const profilePath = '/api/admin/clients/' + clientEntry.id
const noteBody = { requestId: randomUUID(), text: 'Confirmer l’heure de retrait.' }
assert.equal((await request('POST', profilePath + '/notes', noteBody, reconnected.cookie)).status, 401)
const note = await request('POST', profilePath + '/notes', noteBody, staff.cookie)
assert.equal(note.status, 201, JSON.stringify(note.data))
const profile = await get(profilePath, staff.cookie)
assert.equal(profile.status, 200, JSON.stringify(profile.data))
assert.equal(profile.data.orders.find((entry) => entry.id === order.id).status, 'collected')
assert.deepEqual(profile.data.notes, [note.data.note])
const updated = await request('PATCH', '/api/admin/products/' + item.id, { price: item.price + 100 }, staff.cookie)
assert.equal(updated.status, 200, JSON.stringify(updated.data))
assert.equal((await get('/api/orders/' + order.token)).data.order.total, order.total)
assert.equal((await request('PATCH', '/api/admin/products/' + item.id, { price: item.price }, staff.cookie)).status, 200)
const pickup = await get('/api/checkout/session')
const outsider = await get('/api/checkout/session')
const autoPhone = '+1204' + phone.slice(-7)
const autoBody = { ...body, requestId: randomUUID(), name: 'Awa Njoya', phone: autoPhone }
const post = (payload, cookie) => request('POST', '/api/checkout', payload, cookie)
assert.equal((await post(autoBody)).data.code, 'checkout_session')
const staleAuto = await post({ ...autoBody, items: [{ ...body.items[0], price: 1 }] }, pickup.cookie)
assert.equal(staleAuto.data.code, 'catalog_changed')
assert.deepEqual((await get('/api/customer/session', pickup.cookie)).data, { customer: null })
const simultaneous = await Promise.all([post(autoBody, pickup.cookie), post(autoBody, pickup.cookie)])
assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [200, 201], JSON.stringify(simultaneous))
assert.deepEqual(simultaneous[0].data, simultaneous[1].data)
const autoOrder = simultaneous[0].data.order
assert.equal((await post(autoBody, outsider.cookie)).data.code, 'request_conflict')
assert.equal((await post({ ...autoBody, requestId: randomUUID() }, outsider.cookie)).data.code, 'checkout_account_exists')
assert.equal((await get('/api/customer/orders', outsider.cookie)).status, 401)
assert.deepEqual((await get('/api/customer/session', pickup.cookie)).data.customer,
  { name: autoBody.name, phone: autoPhone, needsPassword: true })
const setPassword = await request('POST', '/api/customer/password', { password: client.password }, pickup.cookie)
assert.equal(setPassword.status, 200, JSON.stringify(setPassword.data))
const autoLogin = await request('POST', '/api/customer/login', { phone: autoPhone, password: client.password })
assert.equal(autoLogin.status, 200)
assert.equal((await get('/api/customer/orders', autoLogin.cookie)).data.orders[0].id, autoOrder.id)
const publicAuto = await get('/api/orders/' + autoOrder.token)
assert.equal(publicAuto.data.order.phone, undefined)
assert.equal(publicAuto.data.order.name, undefined)
assert.equal((await get('/api/admin/orders', staff.cookie)).data.orders.find(({ id }) => id === autoOrder.id).phone, autoPhone)
if (catalog.data.orangeMoney) {
  const report = await request('PUT', `/api/orders/${autoOrder.token}/payment`, { reference: 'MP-LOCAL' })
  assert.equal(report.status, 200)
  assert.equal(report.data.order.phone, undefined)
  assert.equal(report.data.order.name, undefined)
  assert.equal(report.data.order.inAccount, true)
}
console.log('Workers + D1 + Durable Object : routes, sessions, catalogue, commandes concurrentes, ventes, fiches privées et suivi validés.')
