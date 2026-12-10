import test from 'node:test';
import assert from 'node:assert/strict';
import {createBackendProfileHandler} from '../netlify/functions/backend-profile.mjs';

const preview = {deploy: {context: 'deploy-preview'}};
const request = (method, authorization, body) => new Request('https://example.test/.netlify/functions/backend-profile', {
  method, headers: authorization ? {Authorization: authorization} : {}, body
});

test('only deploy previews can read config or invoke the function', async () => {
  const handler = createBackendProfileHandler(() => assert.fail('Unexpected auth request'));
  assert.equal((await handler(request('GET'), {deploy:{context:'production'}})).status,404);
  const response = await handler(request('GET'),preview);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.match((await response.json()).publishableKey,/^sb_publishable_/);
  assert.equal((await handler(request('POST'),preview)).status,401);
  assert.equal((await handler(request('PUT'),preview)).status,405);
});

test('provisioning uses the verified caller token and accepts no account ID from the request', async () => {
  const handler = createBackendProfileHandler((url,key,options) => {
    assert.match(url,/^https:\/\/xxbqrrkkndpjsupvhdmc\./);
    assert.match(key,/^sb_publishable_/);
    assert.equal(options.global.headers.Authorization,'Bearer user.token');
    return {
      auth: {getUser(token){assert.equal(token,'user.token');return {data:{user:{email_confirmed_at:'confirmed'}}};}},
      rpc: (...args) => {assert.deepEqual(args,['bm_ensure_my_profile']);return {error:null};}
    };
  });
  const response = await handler(request('POST','Bearer user.token','{"account_id":"other-account","role":"admin"}'),preview);
  assert.deepEqual(await response.json(),{ready:true});
});

test('unconfirmed and anonymous callers never reach provisioning and a blocked profile stays blocked', async () => {
  for (const user of [{}, {email_confirmed_at:'confirmed',is_anonymous:true}]) {
    const handler = createBackendProfileHandler(() => ({
      auth:{getUser:()=>({data:{user}})}, rpc:()=>assert.fail('Unverified user reached provisioning')
    }));
    assert.equal((await handler(request('POST','Bearer user.token'),preview)).status,403);
  }
  const blocked = createBackendProfileHandler(() => ({
    auth:{getUser:()=>({data:{user:{email_confirmed_at:'confirmed'}}})},
    rpc:()=>({error:{code:'42501'}})
  }));
  assert.equal((await blocked(request('POST','Bearer user.token'),preview)).status,403);
});
