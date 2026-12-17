import {createClient} from '@supabase/supabase-js';

// These are public client identifiers for the isolated BuyMe Test project.
const supabaseUrl = 'https://xxbqrrkkndpjsupvhdmc.supabase.co';
const publishableKey = 'sb_publishable_s9LlMdoyo7CxrfU747MPDw_8BG-vHVk';
import {createHash,randomUUID} from 'node:crypto';

import {cashbackFees} from '../../js/cashback.js';

// One synthetic seller and one synthetic reward recipient per BuyMe sandbox.
// No bank payouts, real identities, user-supplied destinations or live keys.
async function connectTest(key){
  if(!/^(sk|rk)_test_/.test(key))throw Error();
  async function api(path,params,id){
    const res=await fetch('https://api.stripe.com/v1/'+path,{
      method:params?'POST':'GET',headers:{Authorization:'Bearer '+key,...(id?{'Idempotency-Key':id}:{})},
      body:params?new URLSearchParams(params):undefined
    });
    if(!res.ok)throw Error();
    const data=await res.json();
    if(data.livemode===true)throw Error();
    return data;
  }
  if((await api('account')).id!=='acct_1TnkNTARpbnvBEDt')throw Error();
  return api;
}

async function testRecipients(api){
  const list=await api('accounts?limit=100');
  if(list.has_more)throw Error();
  const ids={};
  for(const role of ['seller','reward']){
    const tag='buyme_fixture_v1_'+role;
    const matches=list.data.filter(a=>a.metadata?.buyme_fixture===tag);
    if(matches.length>1)throw Error();
    const account=matches[0]||await api('accounts',{
      type:'custom',country:'DE','capabilities[transfers][requested]':'true',
      'metadata[buyme_fixture]':tag
    },tag);
    if(!account.id||account.metadata?.buyme_fixture!==tag)throw Error();
    ids[role]=account.id;
  }
  if(ids.seller===ids.reward)throw Error();
  return ids;
}

async function sendTestSplit(api,s,parts){
  const charge=s.payment_intent?.latest_charge;
  if(!charge?.id||charge.livemode!==false||charge.status!=='succeeded'||charge.amount_refunded!==0||
    charge.disputed||!charge.captured||charge.currency!=='eur'||charge.amount_captured!==s.amount_total)throw Error();
  const group='bm_'+s.client_reference_id;
  if(charge.transfer_group!==group)throw Error();
  const prior=await api('transfers?limit=100&transfer_group='+encodeURIComponent(group));
  if(prior.has_more||prior.data.some(t=>!Object.hasOwn(parts,t.metadata?.role)))throw Error();
  for(const [role,cents] of Object.entries(parts)){
    const destination=s.metadata[role];
    const found=prior.data.filter(t=>t.metadata?.role===role);
    if(found.length>1||!/^acct_[a-zA-Z0-9]+$/.test(destination))throw Error();
    const t=found[0]||await api('transfers',{amount:String(cents),currency:'eur',destination,
      source_transaction:charge.id,transfer_group:group,'metadata[role]':role},group+'_'+role);
    if(!t.id||t.livemode!==false||t.reversed||t.amount_reversed!==0||t.amount!==cents||
       t.destination!==destination||t.source_transaction!==charge.id||t.currency!=='eur')throw Error();
  }
}

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export default async function handle(req,ctx){
  if(ctx.deploy?.context!=='production'||new URL(req.url).origin!=='https://luxury-lebkuchen-4e9d94.netlify.app'||req.method!=='POST')return reply({},404);
  const key=process.env.BUYME_STRIPE_TEST_KEY;
  if(!/^(sk|rk)_test_/.test(key||''))return reply({error:'Stripe-Testschlüssel fehlt in Netlify.'},503);
  const origin=new URL(req.url).origin;
  if(req.headers.get('origin')!==origin||!origin.startsWith('https://'))return reply({},403);
  const authorization=req.headers.get('authorization')||'';
  if(!authorization.startsWith('Bearer '))return reply({},401);
  try{
    const db=createClient(supabaseUrl,publishableKey,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data:{user}}=await db.auth.getUser(authorization.slice(7));
    if(!user?.email_confirmed_at||user.is_anonymous)return reply({},401);
    const {country,quote,session,split}=await req.json();
    if(!['DE','AT'].includes(country))return reply({},400);
    const rpc=async(action,fields={})=>{
      const {data,error}=await db.rpc('bm_preview_buyer_checkout',{action,payload:{country,...fields}});
      if(error)throw Error();
      return data;
    };
    const q=await rpc('cart');
    if(!q.valid||!q.quote||q.quote!==quote||!Number.isSafeInteger(q.total_cents)||q.total_cents<50||!(q.cashback_cents>0))
      return reply({error:'Warenkorb prüfen. Erforderlich sind Cashback und mindestens 0,50 € Gesamtbetrag.'},409);
    const digest=createHash('sha256').update(JSON.stringify([origin,user.id,country,q.quote,q.total_cents,q.cashback_cents])).digest('hex');
    const stripe=async(path,body)=>{
      const res=await fetch('https://api.stripe.com/v1/checkout/sessions'+path,{
        method:body?'POST':'GET',headers:{Authorization:'Bearer '+key},body});
      if(!res.ok)throw Error();
      const s=await res.json();
      if(s.livemode!==false)throw Error();
      return s;
    };
    const fee=cashbackFees(q.cashback_cents);
    const parts={seller:q.total_cents-fee.total,reward:q.cashback_cents};
    const eligible=q.items?.length===1&&Number.isSafeInteger(parts.reward)&&parts.seller>0&&fee.gross>0;
    if(session){
      if(!/^cs_test_[a-zA-Z0-9]+$/.test(session))return reply({},400);
      const s=await stripe('/'+session+'?expand[]=payment_intent.latest_charge');
      if(s.status!=='complete'||s.payment_status!=='paid'||s.currency!=='eur'||s.amount_total!==q.total_cents||
         s.metadata?.buyme!==digest||!s.client_reference_id)
        return reply({error:'Für diesen Warenkorb liegt keine bestätigte Testzahlung vor.'},409);
      if(s.metadata.split==='v1'){
        if(!eligible||s.metadata.seller===s.metadata.reward)return reply({},409);
        try{await sendTestSplit(await connectTest(key),s,parts);}
        catch{return reply({error:'Split nicht vollständig bestätigt. Keine neue Zahlung starten. Transfers prüfen und Prüfung wiederholen.'},409);}
      }
      const order=await rpc('checkout',{quote:q.quote,request_id:s.client_reference_id});
      return reply({order:order.id,split:s.metadata.split==='v1'});
    }
    const ref=randomUUID();
    let extra={};
    if(split===true){
      if(!eligible)return reply({error:'Für den Split eine Position mit ausreichendem Kaufpreis und Cashback wählen.'},409);
      try{
        const ids=await testRecipients(await connectTest(key));
        extra={'metadata[split]':'v1','metadata[seller]':ids.seller,'metadata[reward]':ids.reward,
          'metadata[fee_net_cents]':String(fee.net),'metadata[vat_cents]':String(fee.vat),
          'payment_intent_data[transfer_group]':'bm_'+ref};
      }catch{return reply({error:'Connect-Testkonten nicht verfügbar. Connect und Schlüsselrechte in der BuyMe Sandbox prüfen.'},503);}
    }
    const back=origin+'/#checkout/live';
    const s=await stripe('',new URLSearchParams({
      mode:'payment',customer_creation:'always','payment_method_types[0]':'card',
      success_url:back,cancel_url:back,client_reference_id:ref,...extra,
      'metadata[buyme]':digest,'metadata[cashback_cents]':String(q.cashback_cents),
      'line_items[0][price_data][currency]':'eur',
      'line_items[0][price_data][unit_amount]':String(q.total_cents),
      'line_items[0][price_data][product_data][name]':'BuyMe Testkauf inkl. Versand',
      'line_items[0][quantity]':'1'
    }));
    if(new URL(s.url).origin!=='https://checkout.stripe.com')throw Error();
    return reply({url:s.url,id:s.id});
  }catch{return reply({error:'Testvorgang fehlgeschlagen. Bitte zuerst Zahlungsstatus und Bestellungen prüfen.'},502);}
}
