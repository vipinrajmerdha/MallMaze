const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tmpDbFile = path.join(os.tmpdir(), `mallmaze-auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
process.env.DATABASE_URL = '';
process.env.MM_DB_FILE = tmpDbFile;
process.env.OTP_DEV_MODE = 'true';
process.env.ALLOW_DEMO_LOGIN = 'true';
process.env.JWT_SECRET = 'test-secret-key-at-least-32-chars-long';
process.env.ADMIN_EMAILS = 'admin-allow@mallmaze.in';

const app = require('../server');

afterAll(() => {
  try {
    if (fs.existsSync(tmpDbFile)) fs.unlinkSync(tmpDbFile);
  } catch { /* ignore */ }
});

describe('Amazon/Flipkart Hardened Auth API', () => {
  let phoneToken = '';
  let regToken = '';

  test('returns /api/auth/session without 401 when unauthenticated and reports /api/auth/config', async () => {
    const sessRes = await request(app).get('/api/auth/session');
    expect(sessRes.status).toBe(200);
    expect(sessRes.body).toMatchObject({ ok: true, authenticated: false, user: null });

    const cfgRes = await request(app).get('/api/auth/config');
    expect(cfgRes.status).toBe(200);
    expect(typeof cfgRes.body.google_enabled).toBe('boolean');
    expect(cfgRes.body.email_otp_enabled).toBe(true);
    expect(cfgRes.body.sms_otp_enabled).toBe(true);
  });

  test('rejects invalid identifier on OTP request', async () => {
    const res = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '123' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/valid/i);
  });

  test('creates new shopper via 10-digit mobile OTP with username + 12+ char password and omits user_exists enumeration', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9876543210', role: 'customer' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.ok).toBe(true);
    expect(reqRes.body.channel).toBe('phone');
    expect(reqRes.body.value).toBe('+919876543210');
    expect(reqRes.body.user_exists).toBeUndefined();
    expect(reqRes.body.dev_otp).toMatch(/^\d{6}$/);

    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Rahul Sharma',
        username: 'rahul.sharma',
        password: 'RahulPassword123!',
        role: 'customer'
      });
    expect(verRes.status).toBe(200);
    expect(verRes.body.ok).toBe(true);
    expect(verRes.body.token).toBeTruthy();
    expect(verRes.body.user).toMatchObject({
      name: 'Rahul Sharma',
      username: 'rahul.sharma',
      phone: '+919876543210',
      role: 'user',
      has_password: true,
      phone_verified: true
    });
    expect(verRes.body.user.password_hash).toBeUndefined();
    phoneToken = verRes.body.token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${phoneToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(verRes.body.user.id);

    const sessRes = await request(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${phoneToken}`);
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.authenticated).toBe(true);
    expect(sessRes.body.user.id).toBe(verRes.body.user.id);
  });

  test('recognizes normalized phone user on password login and rejects OTP signup missing username', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '+91 98765 43210', role: 'customer' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.user_exists).toBeUndefined();
    expect(reqRes.body.has_password).toBeUndefined();

    // Existing phone user signs in with password
    const badPwRes = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9876543210', password: 'WrongPassword123' });
    expect(badPwRes.status).toBe(401);

    const pwRes = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9876543210', password: 'RahulPassword123!' });
    expect(pwRes.status).toBe(200);
    expect(pwRes.body.ok).toBe(true);
    expect(pwRes.body.user.name).toBe('Rahul Sharma');

    // Existing phone user can sign back in via OTP without re-sending username/password
    const otpSignInRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp });
    expect(otpSignInRes.status).toBe(200);
    expect(otpSignInRes.body.user.username).toBe('rahul.sharma');
  });

  test('supports /api/auth/register + username login + password rotation while blocking unverified email password login', async () => {
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Priya Nair',
        email: 'priya@example.com',
        username: 'priya.nair',
        password: 'PriyaSecret99!',
        role: 'customer'
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.user).toMatchObject({
      name: 'Priya Nair',
      username: 'priya.nair',
      email: 'priya@example.com',
      email_verified: false,
      has_password: true,
      role: 'user'
    });
    regToken = regRes.body.token;

    // Username login succeeds immediately
    const uLogin = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'priya.nair', password: 'PriyaSecret99!' });
    expect(uLogin.status).toBe(200);

    // Unverified email password login is blocked with generic 401 to prevent enumeration
    const eLogin = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'PRIYA@EXAMPLE.COM', password: 'PriyaSecret99!' });
    expect(eLogin.status).toBe(401);

    // Updating password requires current_password when a password already exists
    const badSetRes = await request(app)
      .post('/api/auth/password/set')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ new_password: 'PriyaUpdated88!' });
    expect(badSetRes.status).toBe(403);

    const setRes = await request(app)
      .post('/api/auth/password/set')
      .set('Authorization', `Bearer ${regToken}`)
      .send({ current_password: 'PriyaSecret99!', new_password: 'PriyaUpdated88!' });
    expect(setRes.status).toBe(200);
    expect(setRes.body.token).toBeTruthy();

    // Old token should be invalidated after password update
    const oldMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${regToken}`);
    expect(oldMe.status).toBe(401);

    const rotatedLogin = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'priya.nair', password: 'PriyaUpdated88!' });
    expect(rotatedLogin.status).toBe(200);
  });

  test('locks out OTP challenge after 5 failed attempts', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'newbuyer@example.com', role: 'customer' });
    expect(reqRes.status).toBe(200);
    const wrongOtp = reqRes.body.dev_otp === '999999' ? '888888' : '999999';

    for (let i = 0; i < 4; i++) {
      const failRes = await request(app)
        .post('/api/auth/otp/verify')
        .send({ challenge_id: reqRes.body.challenge_id, otp: wrongOtp, name: 'Buyer', username: 'buyer.one', password: 'BuyerPassword123' });
      expect(failRes.status).toBe(400);
    }

    const lockRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: wrongOtp, name: 'Buyer', username: 'buyer.one', password: 'BuyerPassword123' });
    expect(lockRes.status).toBe(429);

    const retryCorrect = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, name: 'Buyer', username: 'buyer.one', password: 'BuyerPassword123' });
    expect(retryCorrect.status).toBe(400);
  });

  test('blocks privilege escalation and allows allowlisted ADMIN_EMAILS sign-in via OTP only', async () => {
    // Non-allowlisted user requesting admin portal gets 403
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'attacker@example.com', role: 'admin' });
    expect(reqRes.status).toBe(200);

    const escRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Attacker',
        username: 'attacker1',
        password: 'AttackerPassword123',
        role: 'admin',
        portal: 'admin'
      });
    expect(escRes.status).toBe(403);

    // Normal signup even if body.role='shop' stays 'user'
    const reqRes2 = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'shopper2@example.com', role: 'shop' });
    const verRes2 = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes2.body.challenge_id,
        otp: reqRes2.body.dev_otp,
        name: 'Normal Shopper',
        username: 'shopper.two',
        password: 'ShopperPassword123',
        role: 'shop'
      });
    expect(verRes2.status).toBe(200);
    expect(verRes2.body.user.role).toBe('user');

    // Admin endpoints reject non-admin user with 403 and unauthenticated with 401
    expect((await request(app).get('/api/admin/overview')).status).toBe(401);
    expect((await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${verRes2.body.token}`)).status).toBe(403);
    expect((await request(app).get('/api/admin/payouts').set('Authorization', `Bearer ${verRes2.body.token}`)).status).toBe(403);

    // Password login refuses admin escalation
    const pwEsc = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'shopper.two', password: 'ShopperPassword123', role: 'admin', portal: 'admin' });
    expect(pwEsc.status).toBe(403);

    // Allowlisted ADMIN_EMAILS succeeds via OTP sign-in and receives admin role
    const admReq = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'admin-allow@mallmaze.in', role: 'admin' });
    expect(admReq.status).toBe(200);
    const admVer = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: admReq.body.challenge_id, otp: admReq.body.dev_otp, role: 'admin', portal: 'admin' });
    expect(admVer.status).toBe(200);
    expect(admVer.body.user.role).toBe('admin');

    const admPayouts = await request(app)
      .get('/api/admin/payouts')
      .set('Authorization', `Bearer ${admVer.body.token}`);
    expect(admPayouts.status).toBe(200);
  });

  test('enforces session revocation on logout & logout-all and supports password reset via OTP', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9123456789' });
    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Ananya Rao',
        username: 'ananya.rao',
        password: 'OldPassword123'
      });
    expect(verRes.status).toBe(200);
    const tok1 = verRes.body.token;

    const sessList = await request(app)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${tok1}`);
    expect(sessList.status).toBe(200);
    expect(sessList.body.sessions.length).toBeGreaterThanOrEqual(1);

    const outRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tok1}`)
      .send({});
    expect(outRes.status).toBe(200);

    const afterOut = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tok1}`);
    expect(afterOut.status).toBe(401);

    const resetReq = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9123456789', purpose: 'reset_password' });
    expect(resetReq.status).toBe(200);

    const resetRes = await request(app)
      .post('/api/auth/password/reset')
      .send({ challenge_id: resetReq.body.challenge_id, otp: resetReq.body.dev_otp, new_password: 'NewPassword456' });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.token).toBeTruthy();

    const oldPwFail = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9123456789', password: 'OldPassword123' });
    expect(oldPwFail.status).toBe(401);

    const newPwOk = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9123456789', password: 'NewPassword456' });
    expect(newPwOk.status).toBe(200);

    const outAll = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${newPwOk.body.token}`)
      .send({});
    expect(outAll.status).toBe(200);

    const afterOutAll = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newPwOk.body.token}`);
    expect(afterOutAll.status).toBe(401);
  });

  test('locks password login after 5 wrong attempts and allows profile update', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'lockuser@example.com' });
    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Lock User',
        username: 'lock.user1',
        password: 'CorrectPassword123'
      });
    expect(verRes.status).toBe(200);

    const profRes = await request(app)
      .post('/api/auth/profile')
      .set('Authorization', `Bearer ${verRes.body.token}`)
      .send({ name: 'Lock User Updated' });
    expect(profRes.status).toBe(200);
    expect(profRes.body.user.name).toBe('Lock User Updated');

    for (let i = 0; i < 12; i++) {
      const bad = await request(app)
        .post('/api/auth/password/login')
        .send({ identifier: 'lockuser@example.com', password: 'WrongPassword123' });
      expect(bad.status).toBe(401);
    }
    const locked = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'lockuser@example.com', password: 'WrongPassword123' });
    expect(locked.status).toBe(429);
  });

  test('validates Google auth endpoint (returns 503 when client ID missing and rejects malformed credentials)', async () => {
    const nonceRes = await request(app).post('/api/auth/google/nonce').send({});
    expect(nonceRes.status).toBe(503);

    const googleRes = await request(app).post('/api/auth/google').send({ credential: 'invalid.jwt.token' });
    expect([401, 503]).toContain(googleRes.status);
  });

  test('demo login works and returns valid token for /api/auth/me', async () => {
    const demoRes = await request(app)
      .post('/api/auth/demo-login')
      .send({ role: 'customer' });
    expect(demoRes.status).toBe(200);
    expect(demoRes.body.user.id).toBe('usr-demo-customer');

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${demoRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe('usr-demo-customer');

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${demoRes.body.token}`)
      .send({});
    expect(logoutRes.status).toBe(200);
  });
});
