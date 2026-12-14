import {esc} from './ui.js';
import {euro} from './cashback.js';

const destinations = [['DE','Deutschland','shipping_de_cents'],['AT','Österreich','shipping_at_cents']];
export function shippingDetails(row) {
  if (!row.delivery) return '';
  return `<ul class="live-shipping">${destinations.map(([,label,key]) => {
    const cents = row[key];
    const price = cents == null ? 'Keine Lieferung' : cents === 0 ? 'Versandkostenfrei' : euro(cents);
    return `<li>${label}: ${price}</li>`;
  }).join('')}</ul><p>${esc(row.delivery)}</p>`;
}

export async function fetchLiveCatalog(config, id) {
  const uri = new URL('/rest/v1/bm_catalog_offers',config.supabaseUrl);
  uri.search = new URLSearchParams({
    select:'offer_id,title,seller_name,display_price,description,shipping_de_cents,shipping_at_cents,delivery,cashback_cents',
    order:'offer_id.asc',limit:'100'
  });
  if (id) uri.searchParams.set('offer_id','eq.'+id);
  const response = await fetch(uri, {headers:{apikey:config.publishableKey},cache:'no-store'});
  if (!response.ok) throw Error('Die Angebote konnten nicht geladen werden.');
  return response.json();
}

export function renderLiveCatalog(root, offers) {
  root.innerHTML = offers.length ? offers.map(row => `<article class="card live-offer">
    <h3>${esc(row.title)}</h3><p>${esc(row.seller_name)}</p>
    <p class="preview-price">${esc(row.display_price)}</p>
    <p><strong>${euro(row.cashback_cents)} Cashback</strong> pro Stück</p>
    ${row.description ? '<p>'+esc(row.description)+'</p>' : ''}
    ${shippingDetails(row)}
    <a class="btn secondary" href="./index.html#offer/${encodeURIComponent(row.offer_id)}">Angebot ansehen</a>
  </article>`).join('') : '<p>Derzeit gibt es keine veröffentlichten Testangebote.</p>';
}
