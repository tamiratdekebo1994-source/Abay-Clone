// Checks customer cancellation: allowed before the store accepts, refused after, and only for the customer
// who placed the order. Run against the local emulator (see store-e2e.js for setup).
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
  const storeToken = sign({ uid: 'store-owner-5' }), customerToken = sign({ uid: 'customer-5' }), otherToken = sign({ uid: 'customer-6' });
  await db.collection('users').doc('store-owner-5').set({ role: 'STORE', phone: '+251922000005', fullName: 'Owner' });
  await db.collection('users').doc('customer-5').set({ role: 'CUSTOMER', phone: '+251911000005', fullName: 'Customer' });
  await db.collection('users').doc('customer-6').set({ role: 'CUSTOMER', phone: '+251911000006', fullName: 'Other' });
  const storeRef = await db.collection('stores').add({ userId: 'store-owner-5', storeName: 'Cancel Kitchen', storeType: 'RESTAURANT', category: 'FOOD', status: 'ACTIVE', city: 'Addis Ababa', address: 'Bole', lat: 9.0, lng: 38.76 });
  const storeId = storeRef.id;
  let r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Pasta', price: 180 } });
  const pasta = r.body.data.id;

  const place = async () => {
    await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: pasta, quantity: 1 }] } });
    const o = await api('POST', '/customer/checkout', { token: customerToken, body: { deliveryAddress: 'Kazanchis', deliveryLat: 9.01, deliveryLng: 38.77, paymentMethod: 'CASH' } });
    return o.body.data.id;
  };

  // Before the store accepts: cancellable
  const first = await place();
  r = await api('POST', `/customer/orders/${first}/cancel`, { token: otherToken });
  check('another customer cannot cancel', r.status === 403, JSON.stringify(r.body));
  r = await api('POST', `/customer/orders/${first}/cancel`, { token: customerToken, body: { reason: 'Changed my mind' } });
  check('customer cancels before the store accepts', r.status === 200 && r.body?.data?.status === 'CANCELLED', JSON.stringify(r.body));
  const saved = (await db.collection('orders').doc(first).get()).data();
  check('cancellation is recorded with who did it', saved.status === 'CANCELLED' && saved.cancelledBy === 'customer-5' && saved.cancelReason === 'Changed my mind');
  r = await api('POST', `/customer/orders/${first}/cancel`, { token: customerToken });
  check('cannot cancel twice', r.status === 400, JSON.stringify(r.body));

  // After the store accepts: refused
  const second = await place();
  await api('POST', `/store/orders/${second}/accept`, { token: storeToken, body: { prepMinutes: 15 } });
  r = await api('POST', `/customer/orders/${second}/cancel`, { token: customerToken });
  check('cannot cancel once the store has accepted', r.status === 400 && r.body?.code === 'CANNOT_CANCEL', JSON.stringify(r.body));
  check('accepted order stays as it was', (await db.collection('orders').doc(second).get()).data().status === 'PREPARING');

  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
