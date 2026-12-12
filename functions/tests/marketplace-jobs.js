// Checks the scheduled jobs: food release timing and weekly store payouts.
// Run against the Firestore emulator (see store-e2e.js for the setup):
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/marketplace-jobs.js
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = 'abay-clone-project-36721';
const admin = require('firebase-admin');
const fns = require('../index.js');
const db = admin.firestore();
let failures = 0;
const check = (n, c, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${n} ${c ? '' : x}`); if (!c) failures++; };
(async () => {
  await fetch('http://127.0.0.1:8080/emulator/v1/projects/abay-clone-project-36721/databases/(default)/documents', { method: 'DELETE' });
  const now = Date.now();
  const soon = admin.firestore.Timestamp.fromMillis(now + 5 * 60000);   // ready in 5 min -> release (lead 10)
  const later = admin.firestore.Timestamp.fromMillis(now + 30 * 60000); // ready in 30 min -> keep waiting
  const a = await db.collection('orders').add({ status: 'PREPARING', readyAt: soon });
  const b = await db.collection('orders').add({ status: 'PREPARING', readyAt: later });
  await fns.releaseFoodOrders.run({});
  check('order ready within 10 min is released', (await a.get()).data().status === 'SEARCHING_DRIVER');
  check('order ready in 30 min is kept', (await b.get()).data().status === 'PREPARING');

  // Payouts: two delivered orders for one store, one not delivered (excluded).
  const storeUid = 'store-owner-9';
  const d1 = await db.collection('orders').add({ status: 'DELIVERED', storeId: storeUid, storeDocId: 'S1', subtotal: 500, storeCommission: 75, storePayout: 425, payoutStatus: 'UNPAID' });
  const d2 = await db.collection('orders').add({ status: 'DELIVERED', storeId: storeUid, storeDocId: 'S1', subtotal: 300, storeCommission: 45, storePayout: 255, payoutStatus: 'UNPAID' });
  const x = await db.collection('orders').add({ status: 'DECLINED', storeId: storeUid, storeDocId: 'S1', subtotal: 999, storeCommission: 0, storePayout: 0, payoutStatus: 'UNPAID' });
  await fns.createWeeklyStorePayouts.run({});
  const payouts = await db.collection('storePayouts').get();
  check('one payout created for the store', payouts.size === 1, `size=${payouts.size}`);
  const p = payouts.docs[0]?.data() || {};
  check('payout totals: gross 800, commission 120, net 680', p.grossSales === 800 && p.commission === 120 && p.netPayout === 680, JSON.stringify(p));
  check('declined order not paid out', !(p.orderIds || []).includes(x.id));
  check('delivered orders marked INCLUDED', (await d1.get()).data().payoutStatus === 'INCLUDED' && (await d2.get()).data().payoutStatus === 'INCLUDED');
  await fns.createWeeklyStorePayouts.run({});
  check('second run does not pay again', (await db.collection('storePayouts').get()).size === 1);
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(1); });
