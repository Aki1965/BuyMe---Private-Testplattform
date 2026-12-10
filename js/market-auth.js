import {createClient} from '@supabase/supabase-js';
import {accountConfig} from './account-config.js';

export function createBuymeAuth(config, detectSessionInUrl = false) {
  return createClient(config.supabaseUrl,config.publishableKey,{auth:{
    flowType:'pkce',detectSessionInUrl,autoRefreshToken:true,persistSession:true,
    storage:sessionStorage,storageKey:'buyme-test-account-auth'
  }});
}

let previewConfig;
export function getPreviewConfig() {
  previewConfig ??= fetch('/.netlify/functions/backend-profile',{cache:'no-store'}).then(async response =>
    response.ok && response.headers.get('content-type')?.includes('application/json') ? response.json() : null
  ).catch(()=>null);
  return previewConfig;
}

export const isOfferId = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id||'');
export function buyerReturnRoute(route) {
  if (route==='market'||route==='cart') return route;
  return route?.startsWith('offer/')&&isOfferId(route.slice(6)) ? route : null;
}
export function buyerLoginLink(route) {
  return './account.html?return='+encodeURIComponent(buyerReturnRoute(route)||'market')+'#login';
}
export {accountConfig};
