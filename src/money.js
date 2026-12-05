const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

// Work in integer cents for previews; persisted totals are calculated by Postgres.
export function priceToCents(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(',', '.');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function formatMoney(value) {
  return value === null || value === undefined ? 'Sin precio' : soles.format(Number(value));
}

export function estimateTotal(lines, dishes, pending = false) {
  let cents = 0;
  for (const line of lines) {
    const price = pending ? line.price : dishes.find(dish => dish.id === line.dishId)?.price;
    const unit = priceToCents(price);
    if (unit === null) return null;
    cents += unit * line.quantity;
  }
  return cents / 100;
}
