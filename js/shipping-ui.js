import {DEFAULT_COUNTRY,DELIVERY_COUNTRIES,isShippingPrice,shippingRates} from './shipping.js';
import {money} from './model.js';
import {esc,opt,userText} from './ui.js';

const euros = cents => money(cents / 100);
const countryName = code => DELIVERY_COUNTRIES[code];

export function shippingOfferFields(purchase) {
  const rates = shippingRates(purchase);
  return `<fieldset class="span-two shipping-editor" data-shipping-group>
    <legend>Versand durch den Verkäufer</legend>
    <p>Hinterlege den Endbetrag je Lieferland. Artikel desselben Verkäufers mit gleichem Tarif werden im Warenkorb zu einer Lieferung zusammengefasst.</p>
    ${Object.entries(DELIVERY_COUNTRIES).map(([country, label]) => {
      const cents = rates[country];
      const mode = isShippingPrice(cents) ? cents === 0 ? 'free' : 'paid' : 'off';
      return `<div class="shipping-editor-country"><label>${label}<select name="shipping_${country}" data-shipping-country="${country}">
        ${opt('off','Kein Versand',mode)}${opt('free','Kostenloser Versand (0,00 €)',mode)}${opt('paid','Kostenpflichtiger Versand',mode)}
        </select></label><label ${mode === 'paid' ? '' : 'hidden'}>Versandbetrag für ${label} (€)
        <input type="number" name="shippingPrice_${country}" min="0.01" max="100000" step="0.01" value="${mode === 'paid' ? cents / 100 : ''}" ${mode === 'paid' ? 'required' : 'disabled'}>
        </label></div>`;
    }).join('')}
    <label>Lieferzeit oder Liefertermin<input name="deliveryTime" maxlength="120" minlength="3" required
      placeholder="z. B. Lieferung in 2–4 Werktagen ab Zahlung" value="${esc(purchase?.fulfilment)}"></label>
  </fieldset>`;
}

export function offerPriceFields(offer) {
  const purchase = offer?.purchase;
  const shipping = purchase?.kind === 'product' || !offer;
  const standardPrice = `<label class="span-two">Preis / Vertragskosten<input name="price" required placeholder="z. B. 39,99 € / Monat" value="${esc(offer?.price)}"></label>`;
  const purchasePrice = `<label>Kaufpreis je Stück (€)<input name="purchaseUnitPrice" type="number" required min="1" max="100000" step="0.01" value="${purchase ? purchase.unitCents / 100 : ''}"></label>`;
  if (purchase) return purchasePrice + (shipping ? shippingOfferFields(purchase) : '');
  if (offer) return standardPrice;
  return `<label class="span-two">Angebotsart<select name="purchaseKind" data-purchase-kind>
    <option value="cashback">Cashback-Angebot ohne Direktkauf</option><option value="product">Produkt mit Direktkauf und Versand</option>
    </select></label><fieldset class="span-two offer-type-fields" data-cashback-fields>${standardPrice}</fieldset>
    <fieldset class="span-two offer-type-fields" data-product-fields hidden disabled>${purchasePrice}${shippingOfferFields()}</fieldset>`;
}

export function updateShippingEditor(select) {
  const form = select.form;
  if (select.matches('[data-purchase-kind]')) {
    const product = select.value === 'product';
    const ordinary = form.querySelector('[data-cashback-fields]');
    const direct = form.querySelector('[data-product-fields]');
    ordinary.hidden = ordinary.disabled = product;
    direct.hidden = direct.disabled = !product;
  }
  if (select.dataset.shippingCountry) {
    const input = form.elements.namedItem('shippingPrice_' + select.dataset.shippingCountry);
    const paid = select.value === 'paid';
    input.disabled = !paid;
    input.required = paid;
    input.closest('label').hidden = !paid;
  }
}

export function shippingOfferDetails(purchase) {
  if (purchase.kind !== 'product') return '';
  const rates = Object.entries(shippingRates(purchase)).filter(([country, cents]) =>
    Object.hasOwn(DELIVERY_COUNTRIES, country) && isShippingPrice(cents));
  if (!rates.length) return '<p>Für dieses Angebot ist aktuell kein Versand verfügbar.</p>';
  return `<p><strong>Versand durch den Verkäufer</strong></p><ul>${rates.map(([country, cents]) =>
    `<li>${countryName(country)} · ${cents === 0 ? 'kostenloser Versand' : 'zzgl. ' + euros(cents) + ' Versand'}</li>`).join('')}</ul>`;
}

export function deliveryCountryPicker(country = DEFAULT_COUNTRY) {
  return `<label class="shipping-destination" for="cart-country">Lieferland<select id="cart-country">${Object.entries(DELIVERY_COUNTRIES)
    .map(([code, name]) => opt(code, name, country)).join('')}</select></label>`;
}

export function shipmentBreakdown(shipments) {
  if (!shipments?.length) return '';
  return `<ul class="shipping-breakdown">${shipments.map(shipment => `<li><span>Versand · ${userText(shipment.sellerName)} · ${esc(countryName(shipment.country))}</span>
    <strong>${shipment.amountCents ? euros(shipment.amountCents) : 'Kostenlos (0,00 €)'}</strong>
    ${shipment.refundDealId ? '<small>Versand im Test erstattet</small>' : ''}</li>`).join('')}</ul>`;
}

export function cartSellerGroups(summary, lineView) {
  const sellers = new Map();
  for (const line of summary.lines) {
    const id = line.provider?.id ?? '';
    if (!sellers.has(id)) sellers.set(id, {name: line.provider?.name, lines: []});
    sellers.get(id).lines.push(line);
  }
  return [...sellers].map(([id, seller]) => {
    const shipments = summary.shipments.filter(shipment => shipment.providerId === id);
    return `<section class="cart-seller"><h2>${seller.name ? 'Verkäufer: ' + userText(seller.name) : 'Angebot nicht verfügbar'}</h2>
      ${seller.lines.map(lineView).join('')}${shipmentBreakdown(shipments)}</section>`;
  }).join('');
}
