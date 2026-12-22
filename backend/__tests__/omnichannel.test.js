const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tmpDbFile = path.join(os.tmpdir(), `mallmaze-omnichannel-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
process.env.DATABASE_URL = '';
process.env.MM_DB_FILE = tmpDbFile;
process.env.OTP_DEV_MODE = 'true';
process.env.ALLOW_DEMO_LOGIN = 'true';
process.env.JWT_SECRET = 'omnichannel-test-secret-key-at-least-32-chars';
process.env.ADMIN_EMAILS = 'omni-admin@mallmaze.in';

const app = require('../server');

async function registerCustomer(name, email, username) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name, email, username, password: 'OmniPassword123!', role: 'customer' });
  expect(res.status).toBe(201);
  return { token: res.body.token, user: res.body.user };
}

async function loginAdmin() {
  const reqRes = await request(app)
    .post('/api/auth/otp/request')
    .send({ identifier: 'omni-admin@mallmaze.in', role: 'admin' });
  const verRes = await request(app)
    .post('/api/auth/otp/verify')
    .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, role: 'admin', portal: 'admin' });
  expect(verRes.status).toBe(200);
  return verRes.body.token;
}

afterAll(() => {
  try {
    if (fs.existsSync(tmpDbFile)) fs.unlinkSync(tmpDbFile);
  } catch { /* ignore */ }
});

describe('Real-Time Omnichannel Store Operations', () => {
  let shopperA;
  let shopperB;
  let adminToken;
  const storeId = 'store-omni-1';
  const prodId = 'prod-last-unit-1';

  beforeAll(async () => {
    shopperA = await registerCustomer('Shopper A', 'shoppera@example.com', 'shopper.a');
    shopperB = await registerCustomer('Shopper B', 'shopperb@example.com', 'shopper.b');
    adminToken = await loginAdmin();

    // Seed verified store + 1-unit product in live DB
    const db = JSON.parse(fs.readFileSync(tmpDbFile, 'utf8'));
    db.stores = [
      {
        id: storeId,
        name: 'Luxe Flagship Store',
        verification_status: 'verified',
        status: 'active',
        payout_account_ref: 'acc_test_123',
        payout_status: 'active',
        bank: { account_number_masked: '••••1234', ifsc_code: 'HDFC0001234' },
        created_at: new Date().toISOString()
      }
    ];
    db.products = [
      {
        id: prodId,
        store_id: storeId,
        name: 'Limited Edition Sneakers',
        category: 'Fashion',
        price_inr: 2999,
        price_paise: 299900,
        stock_qty: 1,
        is_active: true,
        created_at: new Date().toISOString()
      }
    ];
    fs.writeFileSync(tmpDbFile, JSON.stringify(db, null, 2));
  });

  test('last-unit Scan & Go purchase drops online stock to 0, blocks 2nd shopper across all channels, appears in My Orders, and restocks on cross-channel return', async () => {
    // 1. Shopper A buys the last unit via Scan & Go (even if client tampers price to Rs 1, server uses canonical Rs 2999)
    const scanRes = await request(app)
      .post('/api/scan/receipts')
      .set('Authorization', `Bearer ${shopperA.token}`)
      .send({
        store_id: storeId,
        items: [{ product_id: prodId, code: prodId, name: 'Limited Edition Sneakers', price: 1, qty: 1 }]
      });
    expect(scanRes.status).toBe(200);
    expect(scanRes.body.receipt.total_inr).toBe(2999);

    // 2. Verify live stock dropped to 0 and stock_event was recorded
    const dbAfterScan = JSON.parse(fs.readFileSync(tmpDbFile, 'utf8'));
    const prodAfterScan = dbAfterScan.products.find((p) => p.id === prodId);
    expect(prodAfterScan.stock_qty).toBe(0);
    expect(dbAfterScan.stock_events.some((e) => e.product_id === prodId && e.event_type === 'scan_go_sale' && e.stock_after === 0)).toBe(true);

    // 3. Shopper A sees the Scan & Go purchase in unified My Orders
    const ordersA = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${shopperA.token}`);
    expect(ordersA.status).toBe(200);
    expect(ordersA.body.orders.some((o) =>
      o.id === scanRes.body.receipt.id &&
      o.channel === 'scan_and_go' &&
      o.return_eligible === true
    )).toBe(true);

    // 4. Shopper B is BLOCKED from buying the same item via Scan & Go
    const scanB = await request(app)
      .post('/api/scan/receipts')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ store_id: storeId, items: [{ product_id: prodId, qty: 1 }] });
    expect(scanB.status).toBe(409);

    // 5. Shopper B is BLOCKED from reserving the same item
    const reserveB = await request(app)
      .post('/api/reservations')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ product_id: prodId, store_id: storeId, qty: 1 });
    expect(reserveB.status).toBe(409);

    // 6. Shopper B is BLOCKED from online checkout
    const onlineB = await request(app)
      .post('/api/payments/razorpay/order')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ items: [{ product_id: prodId, store_id: storeId, qty: 1 }] });
    expect(onlineB.status).toBe(400);
    expect(onlineB.body.error).toMatch(/0 available/i);

    // 7. POS counter is also BLOCKED from overselling the 0-stock unit
    const posFail = await request(app)
      .post('/api/pos/sale')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ store_id: storeId, items: [{ product_id: prodId, qty: 1 }] });
    expect(posFail.status).toBe(409);

    // 8. Shopper A submits a cross-channel return (bought via Scan & Go, returning via pickup/in-store)
    const retReq = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${shopperA.token}`)
      .send({
        order_id: scanRes.body.receipt.id,
        store_id: storeId,
        type: 'return',
        preferred_channel: 'in_store',
        reason: 'Wrong size'
      });
    expect(retReq.status).toBe(200);
    expect(retReq.body.return_request.source_channel).toBe('scan_and_go');
    expect(retReq.body.return_request.preferred_channel).toBe('in_store');

    // 9. Store/Admin completes the return -> stock is automatically restored to 1
    const retProc = await request(app)
      .post('/api/returns/process')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ id: retReq.body.return_request.id, status: 'completed' });
    expect(retProc.status).toBe(200);
    expect(retProc.body.return_request.restocked).toBe(true);

    // 10. Shopper B can now reserve the restocked unit (and cancelling is idempotent)
    const reserveB2 = await request(app)
      .post('/api/reservations')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ product_id: prodId, store_id: storeId, qty: 1 });
    expect(reserveB2.status).toBe(200);

    const cancel1 = await request(app)
      .post('/api/reservations/cancel')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ id: reserveB2.body.reservation.id });
    expect(cancel1.status).toBe(200);

    const cancel2 = await request(app)
      .post('/api/reservations/cancel')
      .set('Authorization', `Bearer ${shopperB.token}`)
      .send({ id: reserveB2.body.reservation.id });
    expect(cancel2.status).toBe(200);
    expect(cancel2.body.already_cancelled).toBe(true);

    const dbFinal = JSON.parse(fs.readFileSync(tmpDbFile, 'utf8'));
    expect(dbFinal.products.find((p) => p.id === prodId).stock_qty).toBe(1);
  });

  test('syncs cart and wishlist across devices via /api/cart and /api/wishlist', async () => {
    const putCart = await request(app)
      .put('/api/cart')
      .set('Authorization', `Bearer ${shopperA.token}`)
      .send({ items: [{ id: prodId, name: 'Limited Edition Sneakers', price: 2999, quantity: 1 }] });
    expect(putCart.status).toBe(200);

    const getCart = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${shopperA.token}`);
    expect(getCart.status).toBe(200);
    expect(getCart.body.items).toHaveLength(1);
    expect(getCart.body.items[0].id).toBe(prodId);

    const putWl = await request(app)
      .put('/api/wishlist')
      .set('Authorization', `Bearer ${shopperA.token}`)
      .send({ items: [{ id: prodId, name: 'Limited Edition Sneakers', price: 2999 }] });
    expect(putWl.status).toBe(200);

    const getWl = await request(app)
      .get('/api/wishlist')
      .set('Authorization', `Bearer ${shopperA.token}`);
    expect(getWl.status).toBe(200);
    expect(getWl.body.items).toHaveLength(1);
  });
});
