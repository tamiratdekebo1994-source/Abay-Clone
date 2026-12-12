// Checks reordering a past order: keeps available items, skips removed items and changed options,
// and refuses another customer's order. Run against the local emulator (see store-e2e.js for setup).
const crypto = require('crypto');
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'abay-clone-project-36721' });
const db = admin.firestore();
const BASE = process.env.API_BASE || 'http://127.0.0.1:5001';

const sign = (payload) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${crypto.createHmac('sha256', 'et-spark-secret-key').update(body).digest('base64url')}`;
};
let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`); if (!cond) failures++; };
async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
}

(async () => {
  await fetch('http://127.0.0.1:8080/emulator/v1/projects/abay-clone-project-36721/databases/(default)/documents', { method: 'DELETE' });
  const storeToken = sign({ uid: 'store-owner-3' });
  const customerToken = sign({ uid: 'customer-3' });
  const otherToken = sign({ uid: 'customer-4' });
  await db.collection('users').doc('store-owner-3').set({ role: 'STORE', phone: '+251922000003', fullName: 'Owner' });
  await db.collection('users').doc('customer-3').set({ role: 'CUSTOMER', phone: '+251911000003', fullName: 'Customer' });
  await db.collection('users').doc('customer-4').set({ role: 'CUSTOMER', phone: '+251911000004', fullName: 'Other' });
  const storeRef = await db.collection('stores').add({ userId: 'store-owner-3', storeName: 'Reorder Kitchen', storeType: 'RESTAURANT', category: 'FOOD', status: 'ACTIVE', city: 'Addis Ababa', address: 'Bole', lat: 9.0, lng: 38.76 });
  const storeId = storeRef.id;

  let r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Burger', price: 250, options: [{ name: 'Size', required: false, choices: [{ name: 'Single', priceDelta: 0 }, { name: 'Double', priceDelta: 120 }] }] } });
  const burger = r.body.data.id;
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Juice', price: 60 } });
  const juice = r.body.data.id;
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Fries', price: 90 } });
  const fries = r.body.data.id;

  await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: burger, quantity: 2, options: { Size: 'Double' } }, { itemId: juice, quantity: 1 }, { itemId: fries, quantity: 1 }] } });
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { deliveryAddress: 'Kazanchis', deliveryLat: 9.01, deliveryLng: 38.77, paymentMethod: 'CASH' } });
  const orderId = r.body.data.id;

  // Later: the juice is removed from the menu, and the burger's Double option is removed.
  await db.collection('stores').doc(storeId).collection('catalogItems').doc(juice).update({ available: false });
  await db.collection('stores').doc(storeId).collection('catalogItems').doc(burger).update({ options: [{ name: 'Size', required: false, choices: [{ name: 'Single', priceDelta: 0 }] }] });

  r = await api('POST', `/customer/orders/${orderId}/reorder`, { token: otherToken });
  check('another customer cannot reorder', r.status === 403, JSON.stringify(r.body));

  r = await api('POST', `/customer/orders/${orderId}/reorder`, { token: customerToken });
  check('reorder succeeds with the items still sold', r.status === 200, JSON.stringify(r.body));
  check('fries kept, burger with removed Double option skipped', r.body?.data?.lines?.length === 1 && r.body.data.lines[0].name === 'Fries', JSON.stringify(r.body?.data?.lines));
  check('skipped items are reported', r.body?.data?.skipped?.length === 2, JSON.stringify(r.body?.data?.skipped));
  r = await api('GET', '/cart', { token: customerToken });
  check('basket now holds only the kept items', r.body?.data?.lines?.length === 1 && r.body.data.subtotal === 90, JSON.stringify(r.body));

  // Everything gone: nothing to reorder
  await db.collection('stores').doc(storeId).collection('catalogItems').doc(fries).update({ available: false });
  r = await api('POST', `/customer/orders/${orderId}/reorder`, { token: customerToken });
  check('nothing available gives a clear error', r.status === 400 && /None of the items/.test(r.body?.message || ''), JSON.stringify(r.body));

  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
