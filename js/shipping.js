export const DEFAULT_COUNTRY = 'DE';
export const DELIVERY_COUNTRIES = Object.freeze({DE: 'Deutschland', AT: 'Österreich'});

export function moneyCents(raw, {min = 1, max = 10_000_000, label = 'Preis'} = {}) {
  const value = String(raw ?? '').trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error(label + ': Bitte einen genauen Eurobetrag mit höchstens zwei Nachkommastellen angeben.');
  const cents = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(cents) || cents < min || cents > max) throw Error(label + ': Der Betrag liegt außerhalb des gültigen Bereichs.');
  return cents;
}

export function isShippingPrice(cents) {
  return Number.isSafeInteger(cents) && cents >= 0 && cents <= 10_000_000;
}

export function shippingRates(purchase) {
  if (purchase?.kind !== 'product') return {};
  if (purchase.shippingRates) return purchase.shippingRates;
  return isShippingPrice(purchase.shippingCents) ? {[DEFAULT_COUNTRY]: purchase.shippingCents} : {};
}

export function parseShipping(form) {
  const rates = {};
  for (const [country, name] of Object.entries(DELIVERY_COUNTRIES)) {
    const mode = form['shipping_' + country];
    if (mode === 'off') continue;
    if (mode === 'free') rates[country] = 0;
    else if (mode === 'paid') {
      rates[country] = moneyCents(form['shippingPrice_' + country], {label: 'Versand nach ' + name});
    } else throw Error('Bitte die Versandart für ' + name + ' auswählen.');
  }
  if (!Object.keys(rates).length) throw Error('Bitte mindestens ein Lieferland mit Versandpreis festlegen.');
  return rates;
}

export function buildShipments(lines, country) {
  const groups = new Map();
  for (const line of lines) {
    if (!line.provider || line.offer?.purchase?.kind !== 'product' || !isShippingPrice(line.shippingCents)) continue;
    const providerId = line.offer.providerId;
    const key = providerId + ':' + line.shippingCents;
    if (!groups.has(key)) {
      groups.set(key, {providerId, sellerName: line.provider.name, country, amountCents: line.shippingCents, itemKeys: []});
    }
    groups.get(key).itemKeys.push(line.key);
  }
  return [...groups.values()];
}

export function withOrderItems(order, items) {
  const keys = new Set(items.map(item => item.key));
  const shipments = (order.shipments || []).map(shipment => ({
    ...shipment, itemKeys: shipment.itemKeys.filter(key => keys.has(key))
  })).filter(shipment => shipment.itemKeys.length);
  const goodsCents = items.reduce((total, item) => total + item.totalCents, 0);
  const shippingCents = shipments.reduce((total, shipment) => total + shipment.amountCents, 0);
  return {...order, items, shipments, goodsCents, shippingCents, totalCents: goodsCents + shippingCents,
    cashbackCents: items.reduce((total, item) => total + item.cashbackCents, 0),
    status: order.status === 'failed' ? 'failed' : items.every(item => item.status === 'refunded') ? 'refunded' :
      items.some(item => item.status === 'refunded') ? 'partial_refund' : 'paid'};
}

export function shipmentLine(shipment) {
  return {title: 'Versand nach ' + DELIVERY_COUNTRIES[shipment.country], quantity: 1,
    unitCents: shipment.amountCents, totalCents: shipment.amountCents};
}

export function settleDemoShipmentRefund(order, itemKey, dealId) {
  const shipment = order?.shipments?.find(candidate => candidate.itemKeys.includes(itemKey));
  if (!shipment?.amountCents || shipment.refundDealId) return 0;
  const refunded = new Set(order.items.filter(item => item.status === 'refunded').map(item => item.key));
  if (!shipment.itemKeys.every(key => refunded.has(key))) return 0;
  shipment.refundDealId = dealId;
  return shipment.amountCents;
}
