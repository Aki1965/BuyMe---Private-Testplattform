import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hasPreviewProviderAccess,previewProviderRequest,previewProviderWorkflow} from '../js/provider-access.js';

test('only active organization permissions give direct access to the provider area', () => {
  for (const status of ['pending','blocked','active']) {
    assert.equal(hasPreviewProviderAccess({
      organizations:[],billing_enabled:false,moderator:true,provider_request:{status},requested_role:'provider'
    }),false);
  }
  assert.equal(hasPreviewProviderAccess({organizations:[{id:'my-organization'}]}),true);
  assert.equal(hasPreviewProviderAccess({organizations:[],billing_enabled:true}),true);
});

test('provider requests use the existing server workflow and escape status details', async () => {
  const calls = [];
  const client = {rpc:async (...args) => { calls.push(args);return {data:{status:'pending'}}; }};
  const result = await previewProviderWorkflow(client,'request_provider',{name:'Testanbieter'});
  assert.equal(result.status,'pending');
  assert.deepEqual(calls,[['bm_preview_offer_workflow',{action:'request_provider',payload:{name:'Testanbieter'}}]]);
  const rejected = previewProviderRequest({display_name:'<Testanbieter>',status:'blocked',reason:'<img onerror=alert(1)>'});
  assert.match(rejected,/Abgelehnt/);
  assert.match(rejected,/&lt;Testanbieter&gt;/);
  assert.doesNotMatch(rejected,/<img/);
});
