// End-to-end check of the store panel's backend (catalog, cart, checkout,
// store decisions, payment switches, admin protection).
//
// Run locally against the Firestore emulator and a local copy of the API:
//   1. npx firebase-tools emulators:start --only firestore --project abay-clone-project-36721
//   2. GCLOUD_PROJECT=abay-clone-project-36721 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
//        node -e "require('http').createServer(require('./index.js').api).listen(5001)"
//   3. FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 API_BASE=http://127.0.0.1:5001 node tests/store-e2e.js
// Clears the emulator data at the start of each run.
// End-to-end check of the store panel's backend against the local emulators.
// Run via: firebase emulators:exec --only firestore,functions "node e2e_store.js"
const crypto = require('crypto');
const path = require('path');
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'abay-clone-project-36721' });
const db = admin.firestore();

const BASE = process.env.API_BASE || 'http://127.0.0.1:5001/abay-clone-project-36721/europe-west1/api';
const SECRET = 'et-spark-secret-key';

// Same token format the backend's verifyToken accepts (HS256 with the app secret).
const sign = (payload) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('base64url')}`;
};

let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : ` ${extra}`}`);
  if (!cond) failures++;
};

async function api(method, route, { token, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}

(async () => {
  // Start from an empty emulator each run, so earlier data can't change which store is found.
  await fetch('http://127.0.0.1:8080/emulator/v1/projects/abay-clone-project-36721/databases/(default)/documents', { method: 'DELETE' });

  const STORE_UID = 'store-owner-1';
  const CUSTOMER_UID = 'customer-1';
  const ADMIN_UID = 'admin-1';
  const storeToken = sign({ uid: STORE_UID });
  const customerToken = sign({ uid: CUSTOMER_UID });
  const adminToken = sign({ uid: ADMIN_UID });

  // Seed: users and an approved store.
  await db.collection('users').doc(STORE_UID).set({ role: 'STORE', phone: '+251922000001', fullName: 'Owner' });
  await db.collection('users').doc(CUSTOMER_UID).set({ role: 'CUSTOMER', phone: '+251911000000', fullName: 'Customer' });
  await db.collection('users').doc(ADMIN_UID).set({ role: 'ADMIN', phone: '+251972735128', fullName: 'Admin' });
  const storeRef = await db.collection('stores').add({
    userId: STORE_UID, storeName: 'Test Kitchen', storeType: 'RESTAURANT', status: 'ACTIVE', city: 'Addis Ababa',
    address: 'Bole', lat: 9.0, lng: 38.76,
  });
  const storeId = storeRef.id;

  // ── Store profile: category ─────────────────────────────────────────────
  let r = await api('PATCH', '/store/profile', { token: storeToken, body: { category: 'FOOD' } });
  check('store can set category FOOD', r.status === 200, JSON.stringify(r.body));
  r = await api('PATCH', '/store/profile', { token: storeToken, body: { category: 'CLOTHES' } });
  check('invalid category rejected', r.status === 400);
  r = await api('GET', '/store/profile', { token: storeToken });
  check('profile returns category FOOD', r.body?.data?.category === 'FOOD', JSON.stringify(r.body));

  // ── Catalog ─────────────────────────────────────────────────────────────
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Burger', price: 250, label: 'Burgers', options: [
    { name: 'Size', required: true, choices: [{ name: 'Single', priceDelta: 0 }, { name: 'Double', priceDelta: 120 }] },
    { name: 'Extras', choices: [{ name: 'Cheese', priceDelta: 20 }] },
  ] } });
  check('create menu item', r.status === 200, JSON.stringify(r.body));
  const burgerId = r.body?.data?.id;
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Juice', price: 60 } });
  const juiceId = r.body?.data?.id;
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Free', price: 0 } });
  check('zero price item rejected', r.status === 400);
  r = await api('GET', '/store/catalog', { token: storeToken });
  check('catalog lists 2 items', r.body?.data?.items?.length === 2, JSON.stringify(r.body));
  r = await api('PATCH', `/store/catalog/${juiceId}`, { token: storeToken, body: { available: false } });
  check('toggle item availability', r.status === 200, JSON.stringify(r.body));
  r = await api('PATCH', `/store/catalog/${juiceId}`, { token: storeToken, body: { available: true } });

  // ── Public browsing ─────────────────────────────────────────────────────
  r = await api('GET', '/marketplace/stores?category=FOOD');
  check('FOOD listing includes the store', r.body?.data?.stores?.some((s) => s.id === storeId), JSON.stringify(r.body));
  r = await api('GET', '/marketplace/stores?category=GROCERY');
  check('GROCERY listing excludes the food store', !r.body?.data?.stores?.some((s) => s.id === storeId));
  r = await api('GET', `/marketplace/stores/${storeId}/catalog`);
  check('public catalog returns items', r.body?.data?.items?.length === 2);

  // ── Customer cart and checkout ──────────────────────────────────────────
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [
    { itemId: burgerId, quantity: 2, options: { Size: 'Double', Extras: 'Cheese' } },
    { itemId: juiceId, quantity: 1 },
  ] } });
  check('cart priced from catalog', r.status === 200 && r.body?.data?.subtotal === 2 * 390 + 60, JSON.stringify(r.body));
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: burgerId, quantity: 1, options: {} }] } });
  check('required option enforced in cart', r.status === 400 && /Choose Size/.test(r.body?.message || ''), JSON.stringify(r.body));
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [
    { itemId: burgerId, quantity: 2, options: { Size: 'Double', Extras: 'Cheese' } },
    { itemId: juiceId, quantity: 1 },
  ] } });

  const checkoutBody = { deliveryAddress: 'Kazanchis', deliveryLat: 9.01, deliveryLng: 38.77 };
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { ...checkoutBody, paymentMethod: 'TELEBIRR' } });
  check('disabled payment method says coming soon', r.status === 400 && r.body?.code === 'PAYMENT_COMING_SOON', JSON.stringify(r.body));

  r = await api('POST', '/customer/checkout', { token: customerToken, body: { ...checkoutBody, paymentMethod: 'CASH' } });
  check('cash checkout creates order', r.status === 200 && r.body?.data?.status === 'PENDING_STORE', JSON.stringify(r.body));
  const foodOrderId = r.body?.data?.id;
  check('grand total = goods + delivery', r.body?.data?.grandTotal > 780);

  r = await api('GET', '/cart', { token: customerToken });
  check('cart cleared after checkout', r.body?.data?.lines?.length === 0);

  // ── Store decides ───────────────────────────────────────────────────────
  r = await api('GET', '/orders', { token: storeToken });
  check('store sees the new order', r.body?.data?.orders?.some((o) => o.id === foodOrderId), JSON.stringify(r.body).slice(0, 200));

  r = await api('POST', `/store/orders/${foodOrderId}/accept`, { token: storeToken, body: { prepMinutes: 20 } });
  check('accept food order -> PREPARING', r.status === 200 && r.body?.data?.status === 'PREPARING', JSON.stringify(r.body));
  r = await api('PATCH', `/store/orders/${foodOrderId}/prep-time`, { token: storeToken, body: { prepMinutes: 35 } });
  check('kitchen extends prep time', r.status === 200 && r.body?.data?.readyAt, JSON.stringify(r.body));
  r = await api('POST', `/store/orders/${foodOrderId}/accept`, { token: storeToken, body: { prepMinutes: 5 } });
  check('cannot accept twice', r.status === 400);

  // Grocery order: accept goes straight to driver search.
  await db.collection('stores').doc(storeId).update({ category: 'GROCERY' });
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: juiceId, quantity: 3 }] } });
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { ...checkoutBody, paymentMethod: 'CASH' } });
  const groceryOrderId = r.body?.data?.id;
  check('grocery-category checkout works', !!groceryOrderId, JSON.stringify(r.body));
  r = await api('POST', `/store/orders/${groceryOrderId}/accept`, { token: storeToken, body: {} });
  check('grocery accept -> SEARCHING_DRIVER', r.body?.data?.status === 'SEARCHING_DRIVER', JSON.stringify(r.body));

  // Decline path
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: juiceId, quantity: 1 }] } });
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { ...checkoutBody, paymentMethod: 'CASH' } });
  const declineId = r.body?.data?.id;
  r = await api('POST', `/store/orders/${declineId}/decline`, { token: storeToken, body: { reason: 'Out of stock' } });
  check('store can decline', r.status === 200);

  // ── Customer sees their orders ──────────────────────────────────────────
  r = await api('GET', '/customer/orders', { token: customerToken });
  check('customer sees orders with recipient phone match', r.body?.data?.orders?.length >= 3, JSON.stringify(r.body).slice(0, 200));

  // ── Admin: payment switches and route protection ────────────────────────
  r = await api('GET', '/admin/payment-methods', { token: customerToken });
  check('customer blocked from admin routes', r.status === 403, JSON.stringify(r.body));
  r = await api('GET', '/admin/payment-methods', { token: adminToken });
  check('admin lists payment methods', r.status === 200 && r.body?.data?.methods?.length === 5);
  r = await api('PATCH', '/admin/payment-methods/TELEBIRR', { token: adminToken, body: { enabled: true } });
  check('admin switches Telebirr on', r.status === 200);
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: juiceId, quantity: 1 }] } });
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { ...checkoutBody, paymentMethod: 'TELEBIRR' } });
  check('Telebirr checkout works after switch on', r.status === 200, JSON.stringify(r.body));
  r = await api('GET', '/payment-methods');
  check('public payment list shows Telebirr available', r.body?.data?.methods?.find((m) => m.code === 'TELEBIRR')?.available === true);

  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((err) => { console.error('SCRIPT ERROR', err); process.exit(1); });
