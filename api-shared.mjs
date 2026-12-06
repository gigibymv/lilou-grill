import { Buffer } from 'node:buffer'
import { randomUUID, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { maxProductPhotoBytes } from './product-media.mjs'

const derivePassword = promisify(scrypt)
const scryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const maxProductBodyBytes = Math.ceil(maxProductPhotoBytes / 3) * 4 + 16384
const productFields = 'id, name, portion, description, image, price, promoPrice, available, category, family, subcategory, categoryLabel'
const productPhotoRoute = /^\/api\/product-photos\/([\w-]+)\/[a-f0-9-]{36}\.jpg$/
const productPhotoHeaders = {
  'Content-Type': 'image/jpeg',
  'Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
}

function hashPassword(password, salt) {
  return derivePassword(password, salt, 64, scryptOptions)
}

const transitions = {
  received: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['collected', 'cancelled'],
  collected: [],
  cancelled: [],
}

class ApiError extends Error {
  constructor(status, message, details = {}) {
    super(message)
    this.status = status
    this.details = details
  }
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
  const { price, promoPrice = null, available, category = 'main', portion: rawPortion = '' } = body
  const name = requiredText(body.name, 'Le nom', 100)
  if (typeof rawPortion !== 'string' || rawPortion.trim().length > 100) {
    throw new ApiError(400, 'La portion doit être un texte de 100 caractères maximum.')
  }
  const portion = rawPortion.trim()
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  if (description.length > 400) throw new ApiError(400, 'La description est trop longue.')
  const image = typeof body.image === 'string' ? body.image.trim() : ''
  if (image && (image.length > 2000 || !validImage(image))) {
    throw new ApiError(400, 'Utilisez une adresse de photo valide.')
  }
  if (category !== 'main' && category !== 'side') throw new ApiError(400, 'Choisissez une catégorie.')
  const categoryLabel = category === 'main' && typeof body.categoryLabel === 'string' ? body.categoryLabel.trim() : ''
  const family = typeof body.family === 'string' ? body.family.trim() : ''
  const subcategory = typeof body.subcategory === 'string' ? body.subcategory.trim() : ''
  if ([categoryLabel, family, subcategory].some((label) => label.length > 60)) {
    throw new ApiError(400, 'Les catégories, familles et sous-catégories doivent contenir au plus 60 caractères.')
  }
  if (subcategory && !family) throw new ApiError(400, 'Indiquez une famille pour cette sous-catégorie.')
  if (!validPrice(price)) throw new ApiError(400, 'Le prix doit être un montant entier positif en F CFA.')
  if (promoPrice !== null && (!validPrice(promoPrice) || promoPrice >= price)) {
    throw new ApiError(400, 'Le prix promotionnel doit être inférieur au prix habituel.')
  }
  if (typeof available !== 'boolean') throw new ApiError(400, 'Indiquez la disponibilité du produit.')
  return { name, portion, description, image, price, promoPrice, available, category, family, subcategory, categoryLabel }
}

function validateProductPhoto(photo) {
  if (typeof photo !== 'string' || !photo || photo.length > Math.ceil(maxProductPhotoBytes / 3) * 4) {
    throw new ApiError(400, 'La photo doit être une image JPEG de 300 Ko maximum après compression.')
  }
  const bytes = Buffer.from(photo, 'base64')
  if (bytes.length < 5 || bytes.length > maxProductPhotoBytes ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff ||
      bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
    throw new ApiError(400, 'La photo ne peut pas être lue.')
  }
  return bytes.toString('base64')
}

function productChanges(body, id, current = {}) {
  const photo = body.photo === undefined ? null : validateProductPhoto(body.photo)
  const product = productInput({
    ...current,
    ...body,
    ...(photo ? { image: `/api/product-photos/${id}/${randomUUID()}.jpg` } : {}),
  })
  if (productPhotoRoute.test(product.image) && !photo && current.image !== product.image) {
    throw new ApiError(400, 'Choisissez une photo pour ce produit.')
  }
  return { ...product, id, photo }
}

function productValues({ name, portion, description, image, price, promoPrice, available, category, family = '', subcategory = '', categoryLabel = '' }) {
  return [name, portion, description, image, price, promoPrice, Number(available), category, family, subcategory, categoryLabel]
}

function formatProduct(row) {
  const {
    id, name, portion, description, image, price, promoPrice, available,
    category = 'main', family = '', subcategory = '', categoryLabel = '',
  } = row
  return {
    id,
    name,
    portion,
    description,
    image,
    price,
    promoPrice,
    available: Boolean(available),
    category,
    family,
    subcategory,
    categoryLabel,
    discount: promoPrice === null ? 0 : Math.round((price - promoPrice) * 100 / price),
  }
}

const demoOrangeMoneyNumber = '+237 000 000 000'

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
    ...(row.orangeMoneyNumber ? {
      payment: {
        number: row.orangeMoneyNumber,
        reference: row.paymentReference ?? null,
        confirmedAt: row.paymentConfirmedAt ?? null,
        ...(row.orangeMoneyNumber === demoOrangeMoneyNumber ? { demo: true } : {}),
      },
    } : {}),
    ...(withToken ? { token } : {}),
  }
}

function formatStaffOrder(row, address) {
  return {
    ...formatOrder(row, address),
    ...(row.phone ? { phone: row.phone } : {}),
    statusVersion: row.statusVersion,
    ...(row.status === 'cancelled' ? { cancelledFrom: row.cancelledFrom } : {}),
  }
}

function orderStatusUpdate(id, { status, expectedVersion }) {
  if ((expectedVersion !== undefined || status === 'reactivate') &&
    (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {
    throw new ApiError(400, 'Actualisez la commande avant de modifier son statut.')
  }

  if (status === 'reactivate') {
    return {
      sql: `UPDATE orders SET status = COALESCE(cancelledFrom, 'received'),
        cancelledFrom = NULL, statusVersion = statusVersion + 1
        WHERE id = ? AND status = 'cancelled' AND statusVersion = ? RETURNING *`,
      bindings: [id, expectedVersion],
    }
  }

  const allowedFrom = Object.keys(transitions).filter((current) => transitions[current].includes(status))
  if (!allowedFrom.length) return null
  const slots = allowedFrom.map(() => '?').join(', ')
  return {
    sql: `UPDATE orders SET status = ?, cancelledFrom = CASE WHEN ? = 'cancelled' THEN status ELSE NULL END,
      statusVersion = statusVersion + 1
      WHERE id = ? AND status IN (${slots}) AND (? IS NULL OR statusVersion = ?)
        AND (? = 'cancelled' OR orangeMoneyNumber IS NULL OR paymentConfirmedAt IS NOT NULL) RETURNING *`,
    bindings: [status, status, id, ...allowedFrom, expectedVersion ?? null, expectedVersion ?? null, status],
  }
}

function unchangedStaffOrder(row, { status, expectedVersion }, address) {
  if (!row) throw new ApiError(404, 'Commande introuvable.')
  if (expectedVersion !== undefined && row.statusVersion !== expectedVersion) {
    throw new ApiError(409, 'Cette commande a changé. Vérifiez son statut avant de réessayer.', { code: 'order_status_changed' })
  }
  if (row.status === status) return formatStaffOrder(row, address)
  if (status === 'preparing' && row.status === 'received' && row.orangeMoneyNumber && !row.paymentConfirmedAt) {
    throw new ApiError(409, 'Validez le paiement Orange Money avant de lancer la préparation.')
  }
  throw new ApiError(409, 'Ce changement d’état est indisponible. Actualisez les commandes.')
}

function formatTrackingOrder(row, address) {
  const order = formatOrder(row, address, true)
  delete order.name
  if (order.payment) {
    order.payment.referenceSubmitted = Boolean(order.payment.reference)
    delete order.payment.reference
  }
  if (row.phone) order.inAccount = true
  return order
}

function orangeMoneyRecipient(value, demo) {
  const number = value?.trim() || null
  if (number && demo) return demoOrangeMoneyNumber
  if (number && !/^\+2376\d{8}$/.test(number.replaceAll(' ', ''))) {
    throw new Error('Renseignez ORANGE_MONEY_NUMBER au format +237 suivi de neuf chiffres.')
  }
  return number
}

function readPaymentReference(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(value.trim())) {
    throw new ApiError(400, 'Saisissez la référence de transaction indiquée par Orange Money.')
  }
  return value.trim().toUpperCase()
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
  return { name: requiredText(name, 'Le nom complet', 100), requestId, lines }
}

function customerPhone(value) {
  const input = typeof value === 'string' ? value.trim() : ''
  const cleaned = input.replace(/[\s().-]/g, '').replace(/^00/, '+')
  const phone = /^[26][0-9]{8}$/.test(cleaned) ? `+237${cleaned}` : cleaned
  if (input.length > 50 || !/^\+[1-9][0-9]{6,14}$/.test(phone)) {
    throw new ApiError(400, 'Saisissez un numéro de téléphone avec l’indicatif du pays.')
  }
  return phone
}

function customerProfile(customer) {
  if (!customer) return null
  const { name, identifier } = customer
  return { name, phone: identifier, ...(customer.hasPassword === 0 ? { needsPassword: true } : {}) }
}

function newCustomerPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    throw new ApiError(400, 'Le mot de passe doit contenir de 8 à 128 caractères.')
  }
  return value
}

const checkoutAccountExists = 'Ce numéro est déjà associé à un compte. Connectez-vous pour continuer.'
const invalidCustomerLogin = 'Numéro de téléphone ou mot de passe incorrect.'

export {
  ApiError, customerPhone, customerProfile, formatOrder, formatProduct, formatStaffOrder, formatTrackingOrder, hashPassword,
  checkoutAccountExists, invalidCustomerLogin, newCustomerPassword, orangeMoneyRecipient, orderInput, orderStatusUpdate,
  readPaymentReference, requiredText, unchangedStaffOrder,
  maxProductBodyBytes, productChanges, productFields, productPhotoHeaders, productPhotoRoute, productValues,
}
