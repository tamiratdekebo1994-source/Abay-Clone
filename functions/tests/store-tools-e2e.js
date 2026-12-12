// Checks opening hours (validation, open/closed, blocking orders) and the bulk catalog import.
// Run against the Firestore emulator and a local copy of the API (see store-e2e.js for setup):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 API_BASE=http://127.0.0.1:5001 node tests/store-tools-e2e.js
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

// Same weekday keys and +3h Addis offset as the backend.
const todayKey = () => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(Date.now() + 3 * 3600 * 1000).getUTCDay()];
const allDay = (closedDay) => Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map((d) => [d, d === closedDay ? { closed: true } : { closed: false, open: '00:00', close: '23:59' }]));

(async () => {
  await fetch('http://127.0.0.1:8080/emulator/v1/projects/abay-clone-project-36721/databases/(default)/documents', { method: 'DELETE' });
  const STORE_UID = 'store-owner-2', CUSTOMER_UID = 'customer-2';
  const storeToken = sign({ uid: STORE_UID }), customerToken = sign({ uid: CUSTOMER_UID });
  await db.collection('users').doc(STORE_UID).set({ role: 'STORE', phone: '+251922000002', fullName: 'Owner' });
  await db.collection('users').doc(CUSTOMER_UID).set({ role: 'CUSTOMER', phone: '+251911000002', fullName: 'Customer' });
  const storeRef = await db.collection('stores').add({ userId: STORE_UID, storeName: 'Carrefour Test', storeType: 'GROCERY', category: 'GROCERY', status: 'ACTIVE', city: 'Addis Ababa', address: 'Bole', lat: 9.0, lng: 38.76 });
  const storeId = storeRef.id;

  // ── Opening hours ────────────────────────────────────────────────────────
  let r = await api('PATCH', '/store/profile', { token: storeToken, body: { openingHours: { mon: { closed: false, open: '8:00', close: '22:00' } } } });
  check('incomplete or badly formatted hours rejected', r.status === 400, JSON.stringify(r.body));
  r = await api('PATCH', '/store/profile', { token: storeToken, body: { openingHours: allDay('none') } });
  check('valid hours saved', r.status === 200, JSON.stringify(r.body));
  r = await api('GET', '/store/profile', { token: storeToken });
  check('profile returns the hours', r.body?.data?.openingHours?.mon?.open === '00:00', JSON.stringify(r.body).slice(0, 200));

  // Catalog item to order
  r = await api('POST', '/store/catalog', { token: storeToken, body: { name: 'Milk', price: 60 } });
  const milkId = r.body?.data?.id;

  // Open today: browsing says open, ordering works
  r = await api('GET', '/marketplace/stores?category=GROCERY');
  check('listing shows open now', r.body?.data?.stores?.[0]?.isOpenNow === true, JSON.stringify(r.body).slice(0, 200));
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: milkId, quantity: 1 }] } });
  check('open store accepts a basket', r.status === 200, JSON.stringify(r.body));

  // Closed today: browsing says closed, basket and checkout refuse
  await api('PATCH', '/store/profile', { token: storeToken, body: { openingHours: allDay(todayKey()) } });
  r = await api('GET', '/marketplace/stores?category=GROCERY');
  check('listing shows closed now', r.body?.data?.stores?.[0]?.isOpenNow === false);
  r = await api('PUT', '/cart', { token: customerToken, body: { storeId, lines: [{ itemId: milkId, quantity: 2 }] } });
  check('closed store refuses the basket', r.status === 400 && r.body?.code === 'STORE_CLOSED', JSON.stringify(r.body));
  r = await api('POST', '/customer/checkout', { token: customerToken, body: { deliveryAddress: 'Kazanchis', deliveryLat: 9.01, deliveryLng: 38.77, paymentMethod: 'CASH' } });
  check('closed store refuses checkout', r.status === 400 && r.body?.code === 'STORE_CLOSED', JSON.stringify(r.body));

  // ── Bulk import ──────────────────────────────────────────────────────────
  await api('PATCH', '/store/profile', { token: storeToken, body: { openingHours: allDay('none') } });
  // give the existing milk a sku, plus an option, to check an import keeps options
  await db.collection('stores').doc(storeId).collection('catalogItems').doc(milkId).update({ sku: 'MILK-1', options: [{ name: 'Size', required: false, choices: [{ name: 'Big', priceDelta: 20 }] }] });

  r = await api('POST', '/store/catalog/import', { token: storeToken, body: { rows: [
    { sku: 'MILK-1', name: 'Milk 1L', price: 65, section: 'Dairy', available: 'yes' },
    { sku: 'BREAD-1', name: 'Bread', price: 25, section: 'Bakery', description: 'Fresh, daily' },
    { name: 'Water', price: 15, section: 'Drinks', available: 'no' },
    { name: 'Broken', price: 'abc' },
    { sku: 'BREAD-1', name: 'Bread again', price: 30 },
  ] } });
  check('import reports created and updated counts', r.body?.data?.created === 2 && r.body?.data?.updated === 1, JSON.stringify(r.body));
  check('import reports bad rows and duplicate sku', r.body?.data?.errors?.length === 2 && r.body.data.errors[0].row === 4 && r.body.data.errors[1].row === 5, JSON.stringify(r.body?.data?.errors));

  const items = (await db.collection('stores').doc(storeId).collection('catalogItems').get()).docs.map((d) => d.data());
  const milk = items.find((i) => i.sku === 'MILK-1');
  check('sku update changed the price and kept options', milk?.price === 65 && milk?.options?.[0]?.name === 'Size', JSON.stringify(milk));
  check('water is created unavailable', items.find((i) => i.name === 'Water')?.available === false);

  r = await api('GET', '/marketplace/stores/' + storeId + '/catalog');
  check('public catalog shows the imported items', r.body?.data?.items?.length === 3, JSON.stringify(r.body).slice(0, 200));

  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
