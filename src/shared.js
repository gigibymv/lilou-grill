const currency = new Intl.NumberFormat('fr-FR');

export function catalogLabelKey(label = '') {
  return label.trim().toLocaleLowerCase('fr').normalize('NFD').replace(/\p{Mark}/gu, '').replace(/\s+/g, ' ');
}

export function uniqueCatalogLabels(labels) {
  const unique = new Map();
  for (const label of labels) {
    if (label && !unique.has(catalogLabelKey(label))) unique.set(catalogLabelKey(label), label);
  }
  return [...unique.values()];
}

export function money(amount) {
  return `${currency.format(amount)} F CFA`;
}

export function portionText(portion) {
  return portion.replaceAll(' · ', ', ');
}

export function customerPortionText(portion) {
  const text = portionText(portion);
  return /^1\s+(poisson|boisson|bouteille|saucisse|brochette|quart de poulet)$/i.test(text.trim()) ? '' : text;
}

export const statuses = {
  received: 'Reçue',
  preparing: 'En préparation',
  ready: 'Prête',
  collected: 'Retirée',
  cancelled: 'Annulée',
};

export function orderStatus(order) {
  if (order.status === 'received' && order.payment && !order.payment.confirmedAt) return 'En attente de paiement';
  return statuses[order.status];
}

export function effectivePrice(product) {
  return product.promoPrice ?? product.price;
}

export const maxQuantity = 20;

export function portions(count) {
  return `${count} ${count === 1 ? 'portion' : 'portions'}`;
}

export function cartSummary(cart, products) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const rows = Object.entries(cart).flatMap(([id, quantity]) => {
    const product = byId.get(id);
    return product && quantity > 0 ? [{ product, quantity }] : [];
  });
  const availableRows = rows.filter(({ product }) => product.available);
  return {
    rows,
    availableRows,
    count: availableRows.reduce((sum, { quantity }) => sum + quantity, 0),
    total: availableRows.reduce((sum, { product, quantity }) => sum + effectivePrice(product) * quantity, 0),
    hasUnavailable: availableRows.length !== Object.keys(cart).length,
  };
}

export function discount(product) {
  const percentage = (product.price - product.promoPrice) * 100 / product.price;
  return percentage < 1 ? '< 1 % de remise' : `−${Math.round(percentage)} %`;
}

export async function api(path, options = {}) {
  const { body, headers, ...rest } = options;
  const response = await fetch(path, {
    ...rest,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || data.message || 'Une erreur est survenue. Réessayez.');
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
