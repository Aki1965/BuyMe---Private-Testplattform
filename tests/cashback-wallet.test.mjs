import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../js/model.js';
import {simulateFeePayment} from '../js/invoice-model.js';
import {createOffer,moderateOffer,acceptOffer} from '../js/platform-model.js';
import {cashbackFees,offerAmountCents} from '../js/cashback.js';

test('seller fees show the full 100 euro example in integer cents', () => {
  assert.deepEqual(cashbackFees(offerAmountCents('100,00')), {
    net:1500,vat:285,gross:1785,total:11785
  });
});

test('fees round half up and VAT uses the rounded fee per deal, including quantities', () => {
  assert.deepEqual(cashbackFees(10),{net:2,vat:0,gross:2,total:12});
  assert.deepEqual(cashbackFees(3),{net:0,vat:0,gross:0,total:3});
  assert.equal(cashbackFees(500).vat,14);
  assert.equal(cashbackFees(500 * 2).vat,29);
});

test('offer cashback must be positive, bounded and exact to the cent', () => {
  for (const invalid of ['',null,'0','-0.01','1.001','1e2','100000.01']) {
    assert.throws(() => offerAmountCents(invalid));
  }
  assert.equal(offerAmountCents('0.01'),1);
  assert.equal(offerAmountCents('9,9'),990);
  assert.equal(offerAmountCents('100000'),10000000);
});

test('the demo invoice splits the stored service fee and excludes the buyer cashback', () => {
  const state=createSeed();
  const providerId='A-101';
  const offer=createOffer(state,providerId,{
    title:'Mobilfunk-Testangebot',category:'Telekommunikation',subcategory:'Mobilfunkverträge',
    cashback:100,budget:2000,price:'29,99 € / Monat',description:'Ein vollständiges Testangebot.',
    conditions:'Im Test bestätigt.',region:'Deutschland',validUntil:'2099-12-31',payoutDays:14
  });
  moderateOffer(state,offer.id,true,'');
  const deal=acceptOffer(state,offer.id,state.members[0].id);
  deal.status='completed';
  const invoice=simulateFeePayment(state,{role:'provider',id:providerId},deal.id);
  assert.deepEqual(invoice.lines.map(line=>line.totalCents),[1500,285]);
  assert.equal(invoice.totalCents,1785);
  assert.equal(deal.reserved,117.85);
});
