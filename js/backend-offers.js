import {esc} from './ui.js';
import {shippingDetails} from './live-catalog.js';
import {euro as money,offerAmountCents,cashbackFees} from './cashback.js';

const labels = {active:'Veröffentlicht',pending:'In Prüfung',paused:'Pausiert',rejected:'Abgelehnt',blocked:'Abgelehnt'};
const countries = [['de','Deutschland','shipping_de_cents'],['at','Österreich','shipping_at_cents']];
const rateOptions = [['off','Keine Lieferung'],['free','Kostenloser Versand (0,00 €)'],['paid','Kostenpflichtiger Versand']];

function rates(offer) {
  return countries.map(([code,label,key])=>{
    const cents = offer?.[key];
    const mode = cents == null ? 'off' : cents === 0 ? 'free' : 'paid';
    return `<fieldset><legend>${label}</legend>
      <label>Versand<select name="mode_${code}" data-rate="${code}">${rateOptions.map(([v,t])=>
        `<option value="${v}" ${v===mode?'selected':''}>${t}</option>`).join('')}</select></label>
      <label ${mode==='paid'?'':'hidden'}>Versandkosten in Euro
        <input name="price_${code}" type="number" step="0.01" min="0.01" max="10000" value="${cents==null?'':cents/100}" ${mode==='paid'?'required':'disabled'}>
      </label>
    </fieldset>`;
  }).join('');
}

function costBreakdown(price,cashback,net,vat,quantity=1) {
  return `<dl class="purchase-totals">
    <div><dt>Verkaufspreis (Warenwert${quantity>1?' für '+quantity+' Stück':''})</dt><dd>${money(price*quantity)}</dd></div>
    <div><dt>Cashback für Käufer (100 %)</dt><dd>${money(cashback)}</dd></div>
    <div><dt>BuyMe-Servicegebühr netto (15 %)</dt><dd>${money(net)}</dd></div>
    <div><dt>Umsatzsteuer auf die Servicegebühr (19 %)</dt><dd>${money(vat)}</dd></div>
    <div><dt>BuyMe-Servicegebühr brutto</dt><dd>${money(net+vat)}</dd></div>
    <div class="grand-total"><dt>Gesamtkosten für den Anbieter</dt><dd>${money(cashback+net+vat)}</dd></div>
  </dl>`;
}

function offerCosts(price,cashback) {
  const {net,vat} = cashbackFees(cashback);
  return costBreakdown(price,cashback,net,vat);
}

function editForm(organizations, offer) {
  const price = offer ? offer.price_cents/100 : '';
  return `<form data-action="save_offer">
    ${offer ? `<input type="hidden" name="id" value="${esc(offer.id)}"><input type="hidden" name="revision" value="${esc(offer.revision)}">` : ''}
    <label>Anbieter<select name="org_id" required ${offer?'disabled':''}>${organizations.map(org=>
      `<option value="${esc(org.id)}" ${org.id===offer?.seller_org_id?'selected':''}>${esc(org.name)}</option>`).join('')}</select></label>
    <label>Angebotstitel<input name="title" minlength="5" maxlength="100" required value="${esc(offer?.title)}"></label>
    <label>Beschreibung<textarea name="description" minlength="10" maxlength="1500" required>${esc(offer?.terms)}</textarea></label>
    <label>Warenpreis in Euro<input name="item_price" type="number" min="0.01" max="100000" step="0.01" required value="${price}"></label>
    <label>Cashback pro Stück in Euro<input name="cashback" type="number" min="0.01" max="100000" step="0.01" required
      value="${offer?.cashback_cents ? offer.cashback_cents/100 : ''}"></label>
    <div data-offer-costs aria-live="polite">${offer?.cashback_cents ? offerCosts(offer.price_cents,offer.cashback_cents) :
      '<p>Gib Verkaufspreis und Cashback ein, um die Kosten pro Stück zu berechnen.</p>'}</div>
    <label>Lieferzeit oder Liefertermin<input name="delivery" minlength="3" maxlength="120" required
      placeholder="z. B. 2–4 Werktage ab Zahlung" value="${esc(offer?.delivery)}"></label>
    <div class="live-rate-grid">${rates(offer)}</div>
    ${offer?.status==='active'?'<p>Eine Änderung nimmt das Angebot bis zur erneuten Freigabe aus der Vorschau.</p>':''}
    <button class="btn" type="submit">Zur Prüfung einreichen</button>
  </form>`;
}

function moderationForm(item, provider) {
  return `<form data-action="${provider?'provider':'offer'}">
    <input type="hidden" name="${provider?'org_id':'id'}" value="${esc(item.id)}">
    ${provider?'':`<input type="hidden" name="revision" value="${esc(item.revision)}">`}
    <label>Begründung bei Ablehnung<input name="reason" maxlength="500"></label>
    <div class="live-actions"><button type="submit" class="btn" value="approve">Freigeben</button>
      <button type="submit" class="btn secondary" value="reject">Ablehnen</button></div>
  </form>`;
}

function offerCard(row) {
  return `<h3>${esc(row.title)}</h3><p>${money(row.price_cents)}</p><p>${esc(row.terms)}</p>${row.cashback_cents ? offerCosts(row.price_cents,row.cashback_cents) : ''}${shippingDetails(row)}`;
}

function dealSummary(row) {
  return `<summary>${esc(row.offer_title)} · Cashback ${money(row.cashback_cents)}</summary>
    <p>Bestellung <code>${esc(row.order_id)}</code><br>Deal <code>${esc(row.deal_id)}</code></p>`;
}

function billingSections(state) {
  const {billing=[],deals=[]} = state;
  return `${state.organizations.length ? `<section class="card"><h2>Bestellungen &amp; Deals</h2>
      ${deals.map(row=>`<details class="live-detail">${dealSummary(row)}
        <p>${row.quantity} Stück · ${row.status==='available'?'Cashback im Test-Wallet verfügbar':'Cashback vorgemerkt'}</p>
        ${costBreakdown(row.unit_price_cents,row.cashback_cents,row.fee_net_cents,row.fee_vat_cents,row.quantity)}</details>`).join('')
        || '<p>Es liegen noch keine Testbestellungen vor.</p>'}</section>` : ''}
    ${state.billing_enabled ? `<section class="card"><h2>Rechnungen &amp; Abrechnung</h2>
      <p>Simulierte Abrechnung ohne Zahlungsaufforderung oder Steuerrechnung. Angezeigt werden bis zu 100 Deals.</p>
      ${billing.map(row=>`<details class="live-detail">${dealSummary(row)}
        <p><time datetime="${esc(row.created_at)}">${new Date(row.created_at).toLocaleDateString('de-DE')}</time></p>
        ${costBreakdown(row.unit_price_cents,row.cashback_cents,row.fee_net_cents,row.fee_vat_cents,row.quantity)}</details>`).join('')
        || '<p>Es liegen noch keine Testabrechnungen vor.</p>'}</section>` : ''}`;
}

function sections(state) {
  const applicant = state.provider_request;
  return `<section class="card"><h2>Anbieterbereich</h2>
    ${applicant ? `<p>Anbieterantrag: <strong>${esc(applicant.display_name)}</strong> · ${applicant.status==='active'?'Freigegeben':esc(labels[applicant.status])}</p>
      ${applicant.reason ? '<p>'+esc(applicant.reason)+'</p>' : ''}` : `<form data-action="request_provider">
        <label>Anbietername<input name="name" minlength="2" maxlength="100" required></label>
        <button type="submit" class="btn">Anbieterzugang beantragen</button></form>`}
    ${state.organizations.length ? `<details class="live-detail"><summary>Neues Testangebot</summary>${editForm(state.organizations)}</details>
      <h3>Meine Angebote</h3>${state.offers.length ? state.offers.map(offer => `
        <article class="live-work-item">${offerCard(offer)}<p>Status: ${esc(labels[offer.status]||offer.status)}</p>
          ${offer.rejection_reason?'<p>'+esc(offer.rejection_reason)+'</p>':''}
          <details class="live-detail"><summary>Angebot bearbeiten</summary>${editForm(state.organizations,offer)}</details>
          ${offer.status==='active'?`<form data-action="pause_offer"><input type="hidden" name="id" value="${esc(offer.id)}">
            <input type="hidden" name="revision" value="${esc(offer.revision)}"><button class="btn secondary">Pausieren</button></form>`:''}</article>`).join(''):'<p>Du hast noch keine Testangebote eingereicht.</p>'}`:''}
  </section>
  ${billingSections(state)}
  ${state.moderator ? `<section class="card"><h2>Angebotsprüfung</h2>${state.moderation_ready ? `
    <h3>Anbieteranträge</h3>${state.provider_queue.map(org=>`<article class="live-work-item">
      <h4>${esc(org.display_name)}</h4>${moderationForm(org,true)}</article>`).join('')||'<p>Keine offenen Anbieteranträge.</p>'}
    <h3>Angebote in Prüfung</h3>${state.offer_queue.map(offer=>`<article class="live-work-item">
      <p>${esc(offer.display_name)}</p>${offerCard(offer)}${moderationForm(offer,false)}</article>`).join('')||'<p>Keine Angebote in Prüfung.</p>'}`
    : `<p>Bestätige deinen Zugang mit einer Authenticator-App, um Anträge und Angebote zu prüfen.</p>
        <button class="btn" type="button" data-prepare-mfa>Zwei-Faktor-Anmeldung öffnen</button>`}</section>`:''}`;
}

function cents(input) {
  const value = String(input ?? '').trim().replace(',','.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error('Bitte einen genauen Eurobetrag eingeben.');
  const result = Math.round(Number(value)*100);
  if (!Number.isSafeInteger(result)||result<1) throw Error('Der Preis muss größer als 0 sein.');
  return result;
}

export function createOfferWorkspace(root,client,onPublished) {
  const content = root.querySelector('[data-workspace-content]');
  const feedback = root.querySelector('[data-workspace-feedback]');
  const mfa = root.querySelector('[data-workspace-mfa]');
  let generation = 0;
  let actorEmail = '';
  let busy = false;
  let factorId;
  const rpc = async (action,payload={}) => {
    const {data,error} = await client.rpc('bm_preview_offer_workflow',{action,payload});
    if (error) {
      if (['22023','42501','40001'].includes(error.code)) throw Error(error.message);
      throw Error('Der Vorgang konnte nicht gespeichert werden. Bitte aktualisieren und erneut versuchen.');
    }
    return data;
  };
  const refresh = async (id=generation) => {
    const state = await rpc('state');
    if (id!==generation) return;
    root.hidden = false;
    content.innerHTML = sections(state);
  };
  const clearMfa = () => {factorId=undefined;mfa.hidden=true;mfa.replaceChildren();};
  const showError = error => { feedback.textContent = error.message; };
  async function single(button,fn) {
    if (busy) return;
    busy=true;button.disabled=true;feedback.textContent='';
    const id=generation;
    try { await fn(id); } catch (error) {if(id===generation)showError(error);}
    finally {busy=false;if(button.isConnected)button.disabled=false;}
  }
  root.addEventListener('input',event=>{
    if (!['item_price','cashback'].includes(event.target.name)) return;
    const {elements} = event.target.form;
    const output = event.target.form.querySelector('[data-offer-costs]');
    try {
      output.innerHTML=offerCosts(offerAmountCents(elements.item_price.value),offerAmountCents(elements.cashback.value));
    } catch {
      output.textContent='Gib gültige positive Beträge für Verkaufspreis und Cashback ein.';
    }
  });
  root.addEventListener('change',event=>{
    const code=event.target.dataset.rate;
    if (!code) return;
    const input=event.target.form.elements.namedItem('price_'+code);
    const paid=event.target.value==='paid';
    input.disabled=!paid;input.required=paid;input.closest('label').hidden=!paid;
  });
  root.addEventListener('click',event=>{
    const reload=event.target.closest('[data-workspace-refresh]');
    if (reload) void single(reload,refresh);
    const button=event.target.closest('[data-prepare-mfa]');
    if (!button) return;
    void single(button,async id=>{
      const {data,error}=await client.auth.mfa.listFactors();
      if (error) throw Error('Zwei-Faktor-Anmeldung ist gerade nicht verfügbar.');
      let verified=data.totp.find(f=>f.status==='verified');
      let secret='';
      if (!verified) {
        for (const old of data.all.filter(f=>f.factor_type==='totp'&&f.status==='unverified')) {
          const removed=await client.auth.mfa.unenroll({factorId:old.id});
          if (removed.error) throw Error('Unfertige Einrichtung konnte nicht zurückgesetzt werden.');
        }
        const enrolled=await client.auth.mfa.enroll({factorType:'totp',issuer:'BuyMe Test',friendlyName:actorEmail});
        if (enrolled.error) throw Error('Authenticator konnte nicht eingerichtet werden.');
        verified=enrolled.data;secret=verified.totp.secret;
      }
      if (id!==generation) return;
      factorId=verified.id;
      mfa.innerHTML=`${secret?'<p>Füge diesen Einrichtungsschlüssel für BuyMe Test in deiner Authenticator-App hinzu: <code>'+esc(secret)+'</code></p>':''}
        <form data-action="mfa"><label>Sechsstelliger Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label>
        <button class="btn">Code bestätigen</button></form>`;
      mfa.hidden=false;
    });
  });
  root.addEventListener('submit',event=>{
    const form=event.target;
    if (!form.matches('form[data-action]')) return;
    event.preventDefault();
    const button=event.submitter||form.querySelector('button');
    void single(button,async id=>{
      let action=form.dataset.action;
      const payload=Object.fromEntries(new FormData(form));
      if (action==='mfa') {
        const {error}=await client.auth.mfa.challengeAndVerify({factorId,code:payload.code});
        if (error) throw Error('Der Code wurde nicht akzeptiert. Prüfe den aktuellen Code in deiner App.');
        if (id!==generation) return;
        clearMfa();
      } else {
        if (action==='provider'||action==='offer') action=button.value+'_'+action;
        if (action==='save_offer') {
          payload.price_cents=offerAmountCents(payload.item_price);
          payload.cashback_cents=offerAmountCents(payload.cashback);
          delete payload.cashback;
          for (const [code,,key] of countries) {
            const mode=payload['mode_'+code];
            payload[key]=mode==='off'?null:mode==='free'?0:cents(payload['price_'+code]);
            delete payload['mode_'+code];delete payload['price_'+code];
          }
          delete payload.item_price;
        }
        await rpc(action,payload);
      }
      if(id!==generation)return;
      await refresh(id);
      if(id!==generation)return;
      feedback.textContent='Gespeichert.';
      if (['approve_offer','pause_offer','save_offer'].includes(action)) void onPublished();
    });
  });
  return {
    async open(email) {
      actorEmail=email;
      const id=++generation;
      try { await refresh(id); } catch (error) {if(id===generation){root.hidden=false;showError(error);}}
    },
    close() {generation++;root.hidden=true;content.replaceChildren();feedback.textContent='';clearMfa();actorEmail='';}
  };
}
