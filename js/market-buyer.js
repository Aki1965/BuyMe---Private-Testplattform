import {accountConfig,buyerLoginLink,createBuymeAuth,getPreviewConfig,isOfferId} from './market-auth.js';
import {fetchLiveCatalog,shippingDetails} from './live-catalog.js';
import {esc,icon} from './ui.js';
import {hasPreviewProviderAccess,previewProviderWorkflow} from './provider-access.js';

import {cashbackFees,euro as amount} from './cashback.js';
const countryName = {DE:'Deutschland',AT:'Österreich'};
const layout = (title, body) => `<section class="live-buyer"><div class="page-heading"><div>
  <h1>${title}</h1><p>Privater Testbetrieb · keine echten Zahlungen</p></div>
  <a class="btn secondary" href="#market">Zum Marktplatz</a></div>${body}</section>`;
const steps = n => `<ol class="purchase-steps live-buyer-steps">${['Warenkorb','Bestellung','Bestätigung & Deal'].map((label,i)=>
  `<li ${i+1===n?'aria-current="step"':''}>${i+1} · ${label}</li>`).join('')}</ol>`;
const cashbackTotal = quote => quote.cashback_cents > 0;
const totals = (quote,confirmed = false) => `<dl class="purchase-totals"><div><dt>Warenwert</dt><dd>${amount(quote.goods_cents)}</dd></div>
  <div><dt>Versand</dt><dd>${quote.valid?amount(quote.shipping_cents):'–'}</dd></div>
  <div class="grand-total"><dt>Test-Gesamtbetrag</dt><dd>${quote.valid?amount(quote.total_cents):'–'}</dd></div>
  ${quote.valid&&cashbackTotal(quote)?`<div><dt>${confirmed?'Im BuyMe-Wallet gutgeschrieben':'Cashback nach Testbestellung (separate Gutschrift)'}</dt><dd>${amount(quote.cashback_cents)}</dd></div>`:''}</dl>`;
function splitPreview(q){
  const fee=cashbackFees(q.cashback_cents);
  const seller=q.total_cents-fee.total;
  if(q.items.length!==1||seller<=0||fee.gross<=0)return '<p>Für den Split-Test bitte eine einzelne Position mit ausreichendem Kaufpreis und Cashback wählen.</p>';
  return `<details open><summary>Aufteilung der Testzahlung</summary>
    <dl class="purchase-totals"><div><dt>Anbieter</dt><dd>${amount(seller)}</dd></div>
    <div><dt>Mitglied</dt><dd>${amount(q.cashback_cents)}</dd></div>
    <div><dt>BuyMe inkl. ${amount(fee.vat)} MwSt.</dt><dd>${amount(fee.gross)}</dd></div></dl>
    <p>Zwei fiktive Empfängerkonten, vor Stripe-Kosten. Sofortige Testfreigabe. Die Wallet zeigt denselben Bonus. Keine Bankauszahlung.</p>
    <form data-buyer-action="split"><button class="btn primary">Mit Stripe Connect testen</button></form></details>`;
}
const cartRows = (quote, editable) => quote.items.map(line => {
  const unavailable = typeof line.price_cents !== 'number';
  return `<article class="panel live-offer">
    <h3><a href="#offer/${esc(line.offer_id)}">${esc(line.title||'Angebot nicht verfügbar')}</a></h3>
    ${line.seller_name?'<p>'+esc(line.seller_name)+'</p>':''}
    ${line.description?'<p>'+esc(line.description)+'</p>':''}
    <p>${line.quantity} × ${unavailable?'–':amount(line.price_cents)}</p>
    ${line.cashback_total_cents>0?`<p><strong>${amount(line.cashback_total_cents)} Cashback</strong> (${amount(line.cashback_cents)} pro Stück)</p>`:''}${shippingDetails(line)}
    ${unavailable||line.shipping_cents==null?'<p>Für dieses Lieferland derzeit nicht verfügbar.</p>':''}
    ${editable?`<form data-buyer-action="quantity" data-id="${esc(line.offer_id)}">
      <label>Menge <input name="quantity" type="number" min="1" max="20" value="${line.quantity}" required ${unavailable?'disabled':''}></label>
      <button class="btn secondary" ${unavailable?'disabled':''}>Menge ändern</button>
      <button class="btn secondary" type="submit" value="remove" formnovalidate>Entfernen</button>
    </form>`:''}</article>`;
}).join('');

export function createMarketBuyer({refresh, go, demo = false}) {
  let config,client,user,profileReady,loading=!demo,cart=null,country=sessionStorage.getItem('bmStripeCountry')==='AT'?'AT':'DE',busy=false,request;
  let authGeneration=0;
  let providerAccess=false;
  const preview = () => config?.checkoutEnabled===true && !demo;
  const liveRoute = (route,localAuth) => !demo && (route.startsWith('offer/')||
    route==='checkout/live'||route.startsWith('order/')||(route==='cart'&&(preview())));

  async function rpc(action,payload={}) {
    const result = await client.rpc('bm_preview_buyer_checkout',{action,payload:{country,...payload}});
    if (result.error) {
      if (['22023','42501','40001'].includes(result.error.code)&&result.error.message) throw Error(result.error.message);
      throw Error('Der Testvorgang konnte nicht verarbeitet werden. Bitte versuche es erneut.');
    }
    return result.data;
  }

  async function sync(session) {
    const generation=++authGeneration;
    const before=user?.id;
    if (!session) {
      user=null; cart=null; request=null; profileReady=null;providerAccess=false;country=sessionStorage.getItem('bmStripeCountry')==='AT'?'AT':'DE';
    } else {
      const {data,error} = await client.auth.getUser(session.access_token);
      if (generation!==authGeneration) return;
      user = !error&&data.user?.email_confirmed_at&&!data.user?.is_anonymous ? data.user : null;
      if (user?.id!==before) {cart=null;request=null;profileReady=null;providerAccess=false;country=sessionStorage.getItem('bmStripeCountry')==='AT'?'AT':'DE';}
    }
    loading=false;
    refresh();
    if (preview()&&user) {
      try {
        await ensureProfile();
        void refreshProviderLink(generation);
        const quote=await rpc('cart');
        if(generation===authGeneration){cart=quote;updateBadge();}
      } catch { /* The cart page reports its own load error. */ }
    }
  }

  const providerLinkLabel = () => providerAccess ? 'Anbieterbereich' : 'Anbieter werden';
  const providerLinkHref = () => providerAccess ? './backend-preview.html' :
    preview() ? './account.html#provider' : './account.html#register-provider';

  async function refreshProviderLink(generation) {
    let access = false;
    try {
      access = hasPreviewProviderAccess(await previewProviderWorkflow(client,'state'));
    } catch { /* The account can retry the status check. */ }
    if (generation!==authGeneration) return;
    providerAccess=access;
    // Leave the active cart, checkout and search controls mounted during the lookup.
    const link=document.querySelector('[data-provider-entry]');
    if (link) {
      link.href=providerLinkHref();
      link.textContent=providerLinkLabel();
    }
  }

  async function ensureProfile() {
    if (!user) throw Error('Bitte zuerst anmelden.');
    if (!profileReady) {
      profileReady=client.rpc('bm_ensure_my_profile').then(({error})=>{
        if (error) throw Error('Dein Testprofil ist nicht verfügbar. Bitte prüfe deinen Kontostatus.');
      }).catch(error=>{profileReady=null;throw error;});
    }
    await profileReady;
  }

  function updateBadge() {
    const badge=document.querySelector('[data-live-cart-count]');
    if (badge) badge.textContent=cart ? cart.items.reduce((sum,line)=>sum+line.quantity,0) : '0';
  }

  async function boot() {
    if(demo)return;
    const configured=accountConfig.enabled&&location.origin===accountConfig.appOrigin;
    const fromPreview=await getPreviewConfig();
    config=fromPreview||(configured?accountConfig:null);
    if (!config) {loading=false;refresh();return;}
    try {
      client=createBuymeAuth(config);
      const {data}=await client.auth.getSession();
      await sync(data?.session);
      client.auth.onAuthStateChange((event,session)=>{
        if (['SIGNED_IN','SIGNED_OUT','USER_DELETED'].includes(event) && (session?.user?.id||null)!==(user?.id||null)) {
          setTimeout(()=>void sync(session),0);
        }
      });
      window.addEventListener('pageshow',event=>{
        if(event.persisted)void client.auth.getSession().then(({data})=>sync(data?.session)).catch(()=>sync(null));
      });
    } catch {loading=false;refresh();}
  }

  async function mount(root,route) {
    if (!root) return;
    const currentUser=user?.id;
    const current=()=>root.isConnected&&currentUser===user?.id;
    if (loading) {root.innerHTML=layout('BuyMe', '<p role="status">Die Sitzung wird geladen …</p>');return;}
    if (!preview()) {root.innerHTML=layout('Testvorschau', '<p>Öffne dieses Angebot in der Netlify-Testvorschau.</p>');return;}
    const id=route.slice(route.indexOf('/')+1);
    root.innerHTML=layout('BuyMe', '<p role="status">Daten aus Supabase werden geladen …</p>');
    try {
      if (route.startsWith('offer/')) {
        const [offer]=isOfferId(id)?await fetchLiveCatalog(config,id):[];
        if (!current()) return;
        if (!offer) {root.innerHTML=layout('Angebot nicht verfügbar','<p>Dieses Angebot ist derzeit nicht veröffentlicht.</p>');return;}
        root.innerHTML=layout(esc(offer.title),`<article class="panel live-offer">
          <h2>${esc(offer.seller_name)}</h2><p class="preview-price">${esc(offer.display_price)}</p>
          <p>${esc(offer.description)}</p><h3>Versand und Lieferzeit</h3>${shippingDetails(offer)||'<p>Keine Versandangaben hinterlegt.</p>'}
          <p><strong>${amount(offer.cashback_cents)} Cashback</strong> pro Stück nach bestätigter Testbestellung</p>
          ${user?`<form data-buyer-action="add" data-id="${esc(id)}"><button class="btn primary">In den Warenkorb</button></form>`:
            `<a class="btn primary" href="${buyerLoginLink(route)}">Anmelden und Deal starten</a>`}
          <p data-buyer-feedback role="alert"></p></article>`);
        return;
      }
      if(!user){root.innerHTML=layout('Dein Warenkorb',`<p>Bitte melde dich mit deinem BuyMe-Testkonto an.</p>
        <a class="btn primary" href="${buyerLoginLink('cart')}">Anmelden</a>
        <a class="btn secondary" href="./index.html#market">Zurück zum Marktplatz</a>`);return;}
      await ensureProfile();
      if(route.startsWith('order/')) {
        if(!isOfferId(id)) throw Error('Testbestellung nicht verfügbar.');
        const order=await rpc('receipt',{id});
        if(!current())return;
        root.innerHTML=layout('Testbestellung bestätigt',steps(3)+`<p>Bestellnummer: ${esc(order.id)}</p>${sessionStorage.getItem('bmSplit:'+order.id)==='ok'?'<p>Beide Stripe-Testtransfers bestätigt. Der BuyMe-Anteil verbleibt auf der Plattform.</p>':''}
          <p>Die Bestellung und die zugehörigen Deals wurden gespeichert.</p><ul>${order.deal_ids.map((id,index)=> {
            const reward=order.items[index]?.cashback_total_cents;
            return `<li>Deal ${esc(id)}${reward>0?' · '+amount(reward)+' Cashback':''}</li>`;
          }).join('')}</ul>
          <p>Lieferland: ${countryName[order.country]}</p><div class="live-buyer-grid">${cartRows(order,false)}</div>${totals(order,true)}
          <a class="btn secondary" href="./account.html#wallet">Zum BuyMe-Wallet</a>`);
        return;
      }
      const quote=await rpc('cart');
      if(!current())return;
      cart=quote;updateBadge();
      if(route==='checkout/live') {
        if(!quote.valid){go('cart');return;}
        if(request?.quote!==quote.quote)request={quote:quote.quote,id:crypto.randomUUID()};
        root.innerHTML=layout('Bestellung prüfen',steps(2)+`<p>Lieferland: ${countryName[country]}</p>
          <div class="live-buyer-grid">${cartRows(quote,false)}</div>${totals(quote)}
          <section class="panel"><h2>Stripe Connect · Testzahlung</h2>${config.stripeReady===false?'<p role="alert">Stripe-Testschlüssel für die Hauptadresse fehlt.</p>':splitPreview(quote)}
          <p>Nur Testkarten verwenden. Nach der Rückkehr bitte die Zahlung prüfen, um den Testkauf und die Wallet-Gutschrift abzuschließen.</p>
          ${sessionStorage.getItem('bmStripe:'+user.id)?'<form data-buyer-action="verify"><button class="btn primary">Zahlung prüfen und Testkauf abschließen</button></form>':''}
          <details><summary>Weitere Testoptionen</summary>
          <form data-buyer-action="stripe"><button class="btn secondary">Stripe ohne Aufteilung</button></form>
          <form data-buyer-action="checkout"><button class="btn secondary">Ohne Zahlung simulieren</button></form></details></section>
          <p data-buyer-feedback role="alert"></p><a href="#cart">Warenkorb bearbeiten</a>`);
        return;
      }
      root.innerHTML=layout('Dein Warenkorb',steps(1)+`<label class="shipping-destination">Lieferland
        <select data-buyer-country>${Object.entries(countryName).map(([v,name])=>`<option value="${v}" ${country===v?'selected':''}>${name}</option>`).join('')}</select>
        </label>${quote.items.length?`<div class="live-buyer-grid">${cartRows(quote,true)}</div>${totals(quote)}`:'<p>Dein Warenkorb ist leer.</p>'}
        ${quote.valid?'<a class="btn primary" href="#checkout/live">Weiter zur Bestellung</a>':''}<p data-buyer-feedback role="alert"></p>`);
    } catch(error) {
      if(current())root.innerHTML=layout('BuyMe',`<p role="alert">${esc(error.message)}</p><a href="#cart">Zum Warenkorb</a>`);
    }
  }

  function install(root) {
    root.addEventListener('change',event=>{
      if(event.target.matches('[data-buyer-country]')&&Object.hasOwn(countryName,event.target.value)){
        country=event.target.value;refresh();
      }
    });
    root.addEventListener('click',async event=>{
      const button=event.target.closest('[data-supabase-logout]');
      if(!button||button.disabled)return;
      button.disabled=true;
      try {
        const {error}=await client.auth.signOut({scope:'local'});
        if(error)throw error;
        await sync(null);
      } catch {const status=document.querySelector('#toast');if(status)status.textContent='Abmelden fehlgeschlagen.';button.disabled=false;}
    });
    root.addEventListener('submit',async event=>{
      const form=event.target;
      const action=form.dataset.buyerAction;
      if(!action)return;
      event.preventDefault();
      if(busy||!preview()||!user)return;
      const button=event.submitter||form.querySelector('button');
      const feedback=form.closest('.live-buyer').querySelector('[data-buyer-feedback]');
      const actor=user.id;
      busy=true;button.disabled=true;feedback.textContent='';
      try {
        await ensureProfile();
        if(user?.id!==actor)return;
        if(action==='split'||action==='stripe'||action==='verify'){
          const slot='bmStripe:'+actor;
          const session=action==='verify'?sessionStorage.getItem(slot):null;
          if(action==='verify'&&!session)throw Error('Keine Testzahlung gefunden.');
          const token=(await client.auth.getSession()).data.session?.access_token;
          const response=await fetch('/.netlify/functions/stripe-sandbox',{
            method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
            body:JSON.stringify({country,quote:request.quote,session,split:action==='split'})
          });
          const result=await response.json();
          if(user?.id!==actor)return;
          if(!response.ok)throw Error(result.error||'Bitte erneut anmelden.');
          if(result.url){
            sessionStorage.setItem(slot,result.id);
            sessionStorage.setItem('bmStripeCountry',country);
            location.assign(result.url);
          }else if(result.order){
            if(result.split)sessionStorage.setItem('bmSplit:'+result.order,'ok');
            sessionStorage.removeItem(slot);
            sessionStorage.removeItem('bmStripeCountry');
            cart=null;request=null;go('order/'+result.order);
          }
          return;
        }
        if(action==='checkout'){
          const order=await rpc(action,{quote:request.quote,request_id:request.id});
          if(user?.id!==actor)return;
          cart=null;request=null;go('order/'+order.id);
        }else{
          const quantity=button.value==='remove'?0:Number(new FormData(form).get('quantity'));
          const updated=await rpc(action,{offer_id:form.dataset.id,...(action==='quantity'?{quantity}:{})});
          if(user?.id!==actor)return;
          cart=updated;
          if(action==='add')go('cart');else refresh();
        }
      } catch(error){if(form.isConnected)feedback.textContent=error.message;}
      finally{busy=false;if(button.isConnected)button.disabled=false;}
    });
  }

  function header(localAuth) {
    if(demo||(!preview()&&localAuth&&!user))return null;
    if(!config&&!loading)return null;
    return `<a href="#cart" class="cart-header" aria-label="Warenkorb">${icon('cart')}<span>Warenkorb</span><b data-live-cart-count>${cart?.items.reduce((sum,line)=>sum+line.quantity,0)||0}</b></a>`+
      (loading?'':`<a class="btn secondary small" data-provider-entry href="${providerLinkHref()}">${providerLinkLabel()}</a>`)+
      (user?`${preview()?`<a class="wallet-chip live-wallet-link" href="./account.html#wallet">${icon('wallet')} Wallet <small>Test</small></a>`:''}
        <a class="btn secondary small" href="./account.html#profile">Mein Konto</a>
        <button type="button" class="btn secondary small" data-supabase-logout>Abmelden</button>`:
        loading?'':`<a class="btn secondary small" href="${buyerLoginLink('market')}">Anmelden</a>
        <a class="btn primary small" href="${esc(new URL('/account.html#register',accountConfig.appOrigin).href)}">Registrieren</a>`);
  }
  return {boot,liveRoute,mount,install,header};
}
