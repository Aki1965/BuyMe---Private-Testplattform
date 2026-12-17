import {createClient} from '@supabase/supabase-js';

// These are public client identifiers for the isolated BuyMe Test project.
const supabaseUrl = 'https://xxbqrrkkndpjsupvhdmc.supabase.co';
const publishableKey = 'sb_publishable_s9LlMdoyo7CxrfU747MPDw_8BG-vHVk';
import {createHash,randomUUID} from 'node:crypto';

const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
export default async function handle(req,ctx){
  if(ctx.deploy?.context!=='deploy-preview'||req.method!=='POST')return reply({},404);
  const key=process.env.BUYME_STRIPE_TEST_KEY;
  if(!/^(sk|rk)_test_/.test(key||''))return reply({error:'Stripe-Testschlüssel fehlt in Netlify.'},503);
  const origin=new URL(req.url).origin;
  if(req.headers.get('origin')!==origin||!origin.startsWith('https://'))return reply({},403);
  const authorization=req.headers.get('authorization')||'';
  if(!authorization.startsWith('Bearer '))return reply({},401);
  try{
    const db=createClient(supabaseUrl,publishableKey,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
    const {data:{user}}=await db.auth.getUser(authorization.slice(7));
    if(!user)return reply({},401);
    const {country,quote,session}=await req.json();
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
    if(session){
      if(!/^cs_test_[a-zA-Z0-9]+$/.test(session))return reply({},400);
      const s=await stripe('/'+session);
      if(s.status!=='complete'||s.payment_status!=='paid'||s.currency!=='eur'||s.amount_total!==q.total_cents||
         s.metadata?.buyme!==digest||!s.client_reference_id)
        return reply({error:'Für diesen Warenkorb liegt keine bestätigte Testzahlung vor.'},409);
      const order=await rpc('checkout',{quote:q.quote,request_id:s.client_reference_id});
      return reply({order:order.id});
    }
    const back=origin+'/#checkout/live';
    const s=await stripe('',new URLSearchParams({
      mode:'payment',customer_creation:'always','payment_method_types[0]':'card',
      success_url:back,cancel_url:back,client_reference_id:randomUUID(),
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
