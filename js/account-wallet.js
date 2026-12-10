import {euro} from './cashback.js';
import {esc} from './ui.js';

const date = new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Berlin'});

export const walletPanel = `<h2>BuyMe-Wallet</h2>
  <p>Hier siehst du simuliertes Cashback. Es gibt keine echten Zahlungen, Auszahlungen oder Kartengutschriften.</p>
  <div data-wallet-content aria-live="polite"><p>Wallet wird geladen …</p></div>
  <p><a href="#profile">Zum Kontoprofil</a></p>`;

export async function loadWallet(client, panel) {
  try {
    const profile = await client.rpc('bm_ensure_my_profile');
    if (profile.error) throw profile.error;
    if (!panel.isConnected) return;
    const {data,error} = await client.rpc('bm_preview_buyer_checkout',{action:'wallet',payload:{}});
    if (error) throw error;
    if (!panel.isConnected) return;
    panel.innerHTML = `<dl class="facts">
      <div><dt>Verfügbares Testguthaben</dt><dd>${euro(data.available_cents)}</dd></div>
      <div><dt>Vorgemerkt</dt><dd>${euro(data.pending_cents)}</dd></div>
    </dl><h3>Cashback-Verlauf</h3>${data.entries.length ? `
      <p>Die letzten bis zu 100 Gutschriften.</p><ul>${data.entries.map(entry=>`<li>
        <strong>${euro(entry.cashback_cents)} · ${entry.status==='available'?'Verfügbar (Test)':'Vorgemerkt'}</strong>
        <br>${esc(entry.offer_title)} · <time datetime="${esc(entry.created_at)}">${date.format(new Date(entry.created_at))}</time>
        <br><a href="./index.html#order/${encodeURIComponent(entry.order_id)}">Bestellung ${esc(entry.order_id)}</a>
        <br>Deal <code>${esc(entry.deal_id)}</code></li>`).join('')}</ul>` :
      '<p>Für dein Konto gibt es noch keine Cashback-Buchungen.</p>'}`;
  } catch {
    if (panel.isConnected) panel.textContent = 'Dein Wallet konnte nicht geladen werden. Lade die Seite neu, um es erneut zu versuchen.';
  }
}
