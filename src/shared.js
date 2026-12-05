const currency = new Intl.NumberFormat('fr-FR');

export function money(amount) {
  return `${currency.format(amount)} F CFA`;
}

export function portionText(portion) {
  return portion.replaceAll(' · ', ', ');
}

export const statuses = {
  received: 'Reçue',
  preparing: 'En préparation',
  ready: 'Prête',
  collected: 'Retirée',
  cancelled: 'Annulée',
};

export function effectivePrice(product) {
  return product.promoPrice ?? product.price;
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
