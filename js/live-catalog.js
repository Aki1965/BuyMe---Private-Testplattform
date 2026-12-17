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

export function renderLiveCatalog(root, offers, interactive = false) {
  root.innerHTML = offers.length ? offers.map(row => `<article class="card live-offer">
    <h3>${interactive?`<a href="#offer/${encodeURIComponent(row.offer_id)}">${esc(row.title)}</a>`:esc(row.title)}</h3><p>${esc(row.seller_name)}</p>
    <p class="preview-price">${esc(row.display_price)}</p>
    <p><strong>${euro(row.cashback_cents)} Cashback</strong> pro Stück</p>
    ${row.description ? '<p>'+esc(row.description)+'</p>' : ''}
    ${shippingDetails(row)}
    ${interactive?`<a class="btn secondary" href="#offer/${encodeURIComponent(row.offer_id)}">Angebot ansehen</a>`:''}
  </article>`).join('') : '<p>Derzeit gibt es keine veröffentlichten Testangebote.</p>';
}

let catalogue;
let fetchedAt = 0;
async function loadMarketCatalogue() {
  const response = await fetch('/.netlify/functions/backend-profile', {cache:'no-store'});
  if (response.status === 404) return null;
  if (response.status === 401) return null;
  if (!response.ok) throw Error('Testvorschau nicht erreichbar.');
  return fetchLiveCatalog(await response.json());
}

export async function mountLiveCatalog(root, force = false) {
  if (!root) return;
  if (!catalogue || force || Date.now()-fetchedAt>15_000) {
    fetchedAt = Date.now();
    catalogue = loadMarketCatalogue().then(offers=>({offers}),()=>({failed:true}));
  }
  const {offers,failed} = await catalogue;
  if (!root.isConnected || offers===null) return;
  root.hidden = false;
  root.innerHTML = `<h2>BuyMe · Stripe Connect</h2>
    <p>Wähle für den Aufteilungstest ein Angebot und lege es in den Warenkorb. Alle Zahlungen laufen mit Testgeld.</p>
    <a class="btn secondary" href="./backend-preview.html">Anbieterbereich &amp; Angebotsprüfung</a>
    <button class="btn secondary" type="button" data-live-refresh>Aktualisieren</button>
    <div class="live-catalog-grid"></div>`;
  const grid = root.querySelector('.live-catalog-grid');
  if (failed) grid.textContent = 'Der Testkatalog ist derzeit nicht erreichbar.';
  else renderLiveCatalog(grid,offers,true);
  root.querySelector('[data-live-refresh]').onclick = () => mountLiveCatalog(root,true);
}
