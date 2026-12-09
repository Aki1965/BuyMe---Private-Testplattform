import test from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../js/model.js';
import {createOffer,moderateOffer,cancelMemberDeal} from '../js/platform-model.js';
import {addToCart,cartSummary,checkout,ordersFor} from '../js/commerce.js';
import {cartPage,checkoutPage} from '../js/commerce-ui.js';
import {demoInvoices} from '../js/invoice-model.js';

const member = 'U-2108';
const seller = 'A-101';
const user = {role:'member',id:member};
const tablet = 'OF-SHOP-TABLET';
const purchase = {token:'test-shipping-quote',name:'Lena Muster',email:'lena@example.test',
  address:'Demostraße 12',postalCode:'1010',city:'Wien',country:'AT',method:'card',
  outcome:'success',accepted:true};
const offerForm = state => ({...state.offers.find(offer => offer.id === tablet),purchaseKind:'product',
  purchaseUnitPrice:'49.90',title:'Muster-Tablet für Versandtest',validUntil:'2099-12-31',
  shipping_DE:'free',shipping_AT:'paid',shippingPrice_AT:'6.90',deliveryTime:'Lieferung in 2–4 Werktagen'});

function add(state, id) {
  const offer = state.offers.find(candidate => candidate.id === id);
  addToCart(state, member, id, offer.purchase.variants[0]);
}

test('creating a direct-purchase listing requires a seller price for at least one destination and preserves cent accuracy', () => {
  const state = createSeed();
  const form = offerForm(state);
  const before = JSON.stringify(state);
  for (const invalid of [{shipping_AT:'off',shipping_DE:'off'},{shippingPrice_AT:''},{shippingPrice_AT:'6.901'},{shippingPrice_AT:'0'}]) {
    assert.throws(() => createOffer(state,seller,{...form,...invalid}));
    assert.equal(JSON.stringify(state),before);
  }
  const listing = createOffer(state,seller,{...form,shippingPrice_AT:'6,90'});
  assert.equal(listing.status,'pending');
  assert.deepEqual(listing.purchase.shippingRates,{DE:0,AT:690});
  assert.equal(listing.purchase.unitCents,4990);
});

test('grouped tariffs, destination restrictions and changed prices are checked across cart, checkout and receipt', () => {
  const state = createSeed();
  const listing = createOffer(state,seller,offerForm(state));
  moderateOffer(state,listing.id,true,'');
  add(state,tablet);
  add(state,listing.id);
  add(state,'OF-SHOP-SCHUHE');
  const initial = cartSummary(state,member,'AT');
  assert.equal(initial.shipments.length,2);
  assert.equal(initial.shippingCents,1180);
  assert.equal(initial.totalCents,54060);
  assert.equal(cartSummary(state,member,'DE').shippingCents,0);
  assert.match(cartPage(state,member,{country:'AT'}),/540,60/);
  assert.match(checkoutPage(state,member,{country:'AT'}),/540,60/);
  listing.purchase.shippingRates.AT = 790;
  assert.throws(() => checkout(state,member,{...purchase,shippingQuote:initial.quote}),/Konditionen geändert/);
  listing.purchase.shippingRates.AT = 690;
  assert.throws(() => checkout(state,member,{...purchase,postalCode:'70173'}),/Postleitzahl/);

  const order = checkout(state,member,{...purchase,shippingQuote:initial.quote});
  listing.purchase.shippingRates.AT = 1790;
  assert.equal(order.shippingCents,1180);
  assert.equal(order.totalCents,54060);
  assert.equal(ordersFor(state,'provider',seller)[0].totalCents,45580);
  assert.equal(demoInvoices(state,user).reduce((sum,invoice) => sum + invoice.totalCents,0),54060);
  const items = order.items.filter(item => item.providerId === seller);
  cancelMemberDeal(state,items[0].dealId,member,'Erster Artikel im Test storniert.');
  assert.equal(order.shipments[0].refundDealId,undefined);
  cancelMemberDeal(state,items[1].dealId,member,'Zweiter Artikel im Test storniert.');
  assert.equal(order.shipments[0].refundDealId,items[1].dealId);
  const corrections = demoInvoices(state,user).filter(invoice => invoice.title === 'Rechnungskorrektur');
  assert.equal(corrections.reduce((sum,invoice) => sum + invoice.totalCents,0),-45580);
});

test('checkout is blocked for an unsupported delivery country and digital purchases need no shipment', () => {
  const state = createSeed();
  add(state,'OF-SHOP-EBIKE');
  const blocked = cartSummary(state,member,'AT');
  assert.equal(blocked.valid,false);
  assert.equal(blocked.shippingComplete,false);
  assert.match(cartPage(state,member,{country:'AT'}),/keinen Versand an/);
  assert.throws(() => checkout(state,member,purchase),/Lieferbedingungen/);
  assert.equal(state.orders.length,0);
  state.carts[member]=[];
  add(state,'OF-SHOP-MENUE');
  const order = checkout(state,member,{...purchase,address:'',postalCode:'',city:''});
  assert.equal(order.totalCents,6900);
  assert.deepEqual(order.shipments,[]);
  assert.equal(order.contact.country,undefined);
});
