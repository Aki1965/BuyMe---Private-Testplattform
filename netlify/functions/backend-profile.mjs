import {createClient} from '@supabase/supabase-js';

// These are public client identifiers for the isolated BuyMe Test project.
const supabaseUrl = 'https://xxbqrrkkndpjsupvhdmc.supabase.co';
const publishableKey = 'sb_publishable_s9LlMdoyo7CxrfU747MPDw_8BG-vHVk';
const offerId = 'fc900506-663e-423e-ad6f-ccd54a095cb0';

function reply(payload, status = 200, headers = {}) {
  return Response.json(payload, {status, headers: {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers
  }});
}

export function createBackendProfileHandler(connect = createClient) {
  return async (request, context) => {
    const primary = context?.deploy?.context === 'production' && new URL(request.url).origin === 'https://luxury-lebkuchen-4e9d94.netlify.app';
    if (primary && request.method === 'GET') return reply({supabaseUrl,publishableKey,offerId,checkoutEnabled:true,stripeReady:/^(sk|rk)_test_/.test(process.env.BUYME_STRIPE_TEST_KEY||'')});
    if (context?.deploy?.context !== 'deploy-preview') return reply({code: 'preview_only'}, 404);
    if (request.method === 'GET') return reply({supabaseUrl, publishableKey, offerId, checkoutEnabled: true});
    if (request.method !== 'POST') return reply({code: 'method_not_allowed'}, 405, {Allow: 'GET, POST'});

    const bearer = /^Bearer ([A-Za-z0-9._-]{1,8192})$/i.exec(request.headers.get('authorization') || '');
    if (!bearer) return reply({code: 'sign_in_required'}, 401);
    const token = bearer[1];
    try {
      const client = connect(supabaseUrl, publishableKey, {
        auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
        global: {headers: {Authorization: 'Bearer ' + token}}
      });
      const {data, error} = await client.auth.getUser(token);
      if (error || !data?.user) {
        return error?.status >= 500 ? reply({code: 'backend_unavailable'}, 503) : reply({code: 'sign_in_required'}, 401);
      }
      if (!data.user.email_confirmed_at || data.user.is_anonymous) return reply({code: 'confirmed_account_required'}, 403);

      // The database identifies the caller from the same user token, even if the request supplies a body.
      const provision = await client.rpc('bm_ensure_my_profile');
      if (provision.error?.code === '42501') return reply({code: 'profile_unavailable'}, 403);
      if (provision.error) return reply({code: 'backend_unavailable'}, 503);
      return reply({ready: true});
    } catch {
      return reply({code: 'backend_unavailable'}, 503);
    }
  };
}

export default createBackendProfileHandler();
