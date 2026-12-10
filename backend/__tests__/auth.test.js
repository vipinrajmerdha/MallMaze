const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tmpDbFile = path.join(os.tmpdir(), `mallmaze-auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
process.env.DATABASE_URL = '';
process.env.MM_DB_FILE = tmpDbFile;
process.env.OTP_DEV_MODE = 'true';
process.env.ALLOW_DEMO_LOGIN = 'true';
process.env.JWT_SECRET = 'test-secret-key';

const app = require('../server');

afterAll(() => {
  try {
    if (fs.existsSync(tmpDbFile)) fs.unlinkSync(tmpDbFile);
  } catch { /* ignore */ }
});

describe('Amazon/Flipkart Auth API', () => {
  let phoneToken = '';
  let emailToken = '';

  test('rejects invalid identifier on OTP request', async () => {
    const res = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '123' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/valid/i);
  });

  test('creates new shopper via 10-digit mobile OTP with optional password and verifies /api/auth/me', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9876543210', role: 'customer' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.ok).toBe(true);
    expect(reqRes.body.channel).toBe('phone');
    expect(reqRes.body.value).toBe('+919876543210');
    expect(reqRes.body.user_exists).toBe(false);
    expect(reqRes.body.dev_otp).toMatch(/^\d{6}$/);

    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Rahul Sharma',
        password: 'mypassword123',
        role: 'customer'
      });
    expect(verRes.status).toBe(200);
    expect(verRes.body.ok).toBe(true);
    expect(verRes.body.token).toBeTruthy();
    expect(verRes.body.user).toMatchObject({
      name: 'Rahul Sharma',
      phone: '+919876543210',
      role: 'user',
      has_password: true
    });
    expect(verRes.body.user.password_hash).toBeUndefined();
    phoneToken = verRes.body.token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${phoneToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(verRes.body.user.id);
    expect(meRes.body.user.has_password).toBe(true);
  });

  test('recognizes existing normalized phone user and signs in with password', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '+91 98765 43210', role: 'customer' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.user_exists).toBe(true);
    expect(reqRes.body.user_name).toBe('Rahul Sharma');
    expect(reqRes.body.has_password).toBe(true);

    const badPwRes = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9876543210', password: 'wrongpassword' });
    expect(badPwRes.status).toBe(401);

    const pwRes = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9876543210', password: 'mypassword123' });
    expect(pwRes.status).toBe(200);
    expect(pwRes.body.ok).toBe(true);
    expect(pwRes.body.user.name).toBe('Rahul Sharma');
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
        .send({ challenge_id: reqRes.body.challenge_id, otp: wrongOtp, name: 'Buyer' });
      expect(failRes.status).toBe(400);
    }

    const lockRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: wrongOtp, name: 'Buyer' });
    expect(lockRes.status).toBe(429);

    const retryCorrect = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, name: 'Buyer' });
    expect(retryCorrect.status).toBe(400);
  });

  test('passwordless email OTP user can later set password via /api/auth/password/set', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'priya@example.com', role: 'customer' });
    expect(reqRes.status).toBe(200);

    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, name: 'Priya Nair' });
    expect(verRes.status).toBe(200);
    expect(verRes.body.user.has_password).toBe(false);
    emailToken = verRes.body.token;

    const setRes = await request(app)
      .post('/api/auth/password/set')
      .set('Authorization', `Bearer ${emailToken}`)
      .send({ new_password: 'priyaSecret99' });
    expect(setRes.status).toBe(200);
    expect(setRes.body.user.has_password).toBe(true);
    expect(setRes.body.token).toBeTruthy();

    // Old token should be invalidated after password update
    const oldMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${emailToken}`);
    expect(oldMe.status).toBe(401);

    const loginRes = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'PRIYA@EXAMPLE.COM', password: 'priyaSecret99' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.name).toBe('Priya Nair');
  });

  test('blocks privilege escalation to admin or shop via OTP verify or password login', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: 'attacker@example.com', role: 'admin' });
    expect(reqRes.status).toBe(200);

    // Trying to sign into admin portal with non-admin email is rejected 403
    const escRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: reqRes.body.dev_otp,
        name: 'Attacker',
        password: 'password123',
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
        password: 'password123',
        role: 'shop'
      });
    expect(verRes2.status).toBe(200);
    expect(verRes2.body.user.role).toBe('user');

    // Admin endpoints reject non-admin user with 403 and unauthenticated with 401
    const unauthOverview = await request(app).get('/api/admin/overview');
    expect(unauthOverview.status).toBe(401);

    const userOverview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${verRes2.body.token}`);
    expect(userOverview.status).toBe(403);

    const userPayouts = await request(app)
      .get('/api/admin/payouts')
      .set('Authorization', `Bearer ${verRes2.body.token}`);
    expect(userPayouts.status).toBe(403);

    // Password login also refuses admin escalation
    const pwEsc = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'shopper2@example.com', password: 'password123', role: 'admin', portal: 'admin' });
    expect(pwEsc.status).toBe(403);
  });

  test('enforces session revocation on logout & logout-all and supports password reset via OTP', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9123456789' });
    const verRes = await request(app)
      .post('/api/auth/otp/verify')
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, name: 'Ananya Rao', password: 'oldPassword1' });
    expect(verRes.status).toBe(200);
    const tok1 = verRes.body.token;

    // Active sessions list includes current session
    const sessList = await request(app)
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${tok1}`);
    expect(sessList.status).toBe(200);
    expect(sessList.body.sessions.length).toBeGreaterThanOrEqual(1);

    // Logout revokes tok1
    const outRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tok1}`)
      .send({});
    expect(outRes.status).toBe(200);

    const afterOut = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tok1}`);
    expect(afterOut.status).toBe(401);

    // Forgot password -> reset via OTP
    const resetReq = await request(app)
      .post('/api/auth/otp/request')
      .send({ identifier: '9123456789', purpose: 'reset_password' });
    expect(resetReq.status).toBe(200);

    const resetRes = await request(app)
      .post('/api/auth/password/reset')
      .send({ challenge_id: resetReq.body.challenge_id, otp: resetReq.body.dev_otp, new_password: 'newPassword2' });
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.token).toBeTruthy();

    // Old password fails, new password succeeds
    const oldPwFail = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9123456789', password: 'oldPassword1' });
    expect(oldPwFail.status).toBe(401);

    const newPwOk = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: '9123456789', password: 'newPassword2' });
    expect(newPwOk.status).toBe(200);

    // Logout-all invalidates all tokens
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
      .send({ challenge_id: reqRes.body.challenge_id, otp: reqRes.body.dev_otp, name: 'Lock User', password: 'correctPassword' });
    expect(verRes.status).toBe(200);

    // Update profile name
    const profRes = await request(app)
      .post('/api/auth/profile')
      .set('Authorization', `Bearer ${verRes.body.token}`)
      .send({ name: 'Lock User Updated' });
    expect(profRes.status).toBe(200);
    expect(profRes.body.user.name).toBe('Lock User Updated');

    for (let i = 0; i < 4; i++) {
      const bad = await request(app)
        .post('/api/auth/password/login')
        .send({ identifier: 'lockuser@example.com', password: 'wrong' });
      expect(bad.status).toBe(401);
    }
    const locked = await request(app)
      .post('/api/auth/password/login')
      .send({ identifier: 'lockuser@example.com', password: 'wrong' });
    expect(locked.status).toBe(429);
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
