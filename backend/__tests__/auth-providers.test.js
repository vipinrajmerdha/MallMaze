const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

const tmpDbFile = path.join(os.tmpdir(), `mallmaze-auth-providers-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
const originalFetch = global.fetch;

describe('Live OTP providers & Render production origin checks', () => {
  let app;
  let fetchCalls = [];

  beforeAll(() => {
    jest.resetModules();
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = '';
    process.env.MM_DB_FILE = tmpDbFile;
    process.env.OTP_DEV_MODE = 'false';
    process.env.ALLOW_DEMO_LOGIN = 'false';
    process.env.JWT_SECRET = 'prod-test-secret-key-at-least-32-chars-long';
    process.env.APP_ORIGIN = 'https://mallmaze-old.onrender.com';
    process.env.RENDER_EXTERNAL_URL = 'https://mallmaze-h0nr.onrender.com';
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    process.env.BREVO_API_KEY = 'xkeysib-test-brevo-key';
    process.env.TWILIO_ACCOUNT_SID = 'AC00000000000000000000000000000000';
    process.env.TWILIO_AUTH_TOKEN = 'twilio-test-auth-token';
    process.env.TWILIO_VERIFY_SERVICE_SID = 'VA00000000000000000000000000000000';
    process.env.ADMIN_EMAILS = 'admin@mallmaze.in';

    global.fetch = jest.fn(async (url, opts = {}) => {
      fetchCalls.push({ url: String(url), method: opts.method || 'GET', body: String(opts.body || '') });
      if (String(url).includes('/Verifications')) {
        return new Response(JSON.stringify({ sid: 'VE123', status: 'pending' }), { status: 201 });
      }
      if (String(url).includes('/VerificationCheck')) {
        const params = new URLSearchParams(String(opts.body || ''));
        const approved = params.get('Code') === '654321';
        return new Response(JSON.stringify({ status: approved ? 'approved' : 'pending' }), { status: 200 });
      }
      return new Response(JSON.stringify({ messageId: 'msg-123' }), { status: 201 });
    });

    app = require('../server');
  });

  afterAll(() => {
    global.fetch = originalFetch;
    jest.resetModules();
    try {
      if (fs.existsSync(tmpDbFile)) fs.unlinkSync(tmpDbFile);
    } catch { /* ignore */ }
  });

  beforeEach(() => {
    fetchCalls = [];
  });

  test('reports configured email_otp_enabled, sms_otp_enabled, google_enabled without dev mode in prod', async () => {
    const res = await request(app).get('/api/auth/config');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      google_enabled: true,
      email_otp_enabled: true,
      sms_otp_enabled: true,
      otp_dev_mode: false
    });
  });

  test('dispatches live email OTP via Brevo without leaking dev_otp', async () => {
    const res = await request(app)
      .post('/api/auth/otp/request')
      .set('Origin', 'https://mallmaze-h0nr.onrender.com')
      .send({ identifier: 'vipin@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.dev_otp).toBeUndefined();
    expect(res.body.delivery).toMatchObject({ delivered: true, provider: 'brevo' });
    expect(fetchCalls.some((c) => c.url === 'https://api.brevo.com/v3/smtp/email')).toBe(true);
  });

  test('dispatches live SMS OTP via Twilio Verify and validates code through VerificationCheck', async () => {
    const reqRes = await request(app)
      .post('/api/auth/otp/request')
      .set('Origin', 'https://mallmaze-h0nr.onrender.com')
      .send({ identifier: '9876543210' });
    expect(reqRes.status).toBe(200);
    expect(reqRes.body.dev_otp).toBeUndefined();
    expect(reqRes.body.delivery).toMatchObject({ delivered: true, provider: 'twilio_verify' });
    expect(fetchCalls.some((c) => c.url.includes('/Verifications'))).toBe(true);

    // Wrong OTP should fail VerificationCheck
    const badVerify = await request(app)
      .post('/api/auth/otp/verify')
      .set('Origin', 'https://mallmaze-h0nr.onrender.com')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: '000000',
        name: 'SMS Buyer',
        username: 'sms.buyer',
        password: 'SmsBuyerPassword123!'
      });
    expect(badVerify.status).toBe(400);

    // Approved code from Twilio Verify succeeds and sets __Host-mm_session cookie
    const okVerify = await request(app)
      .post('/api/auth/otp/verify')
      .set('Origin', 'https://mallmaze-h0nr.onrender.com')
      .send({
        challenge_id: reqRes.body.challenge_id,
        otp: '654321',
        name: 'SMS Buyer',
        username: 'sms.buyer',
        password: 'SmsBuyerPassword123!'
      });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.token).toBeUndefined();
    expect(okVerify.headers['set-cookie']?.[0]).toContain('__Host-mm_session=');
    expect(okVerify.body.user).toMatchObject({
      username: 'sms.buyer',
      phone: '+919876543210',
      phone_verified: true
    });

    // Cross-site cookie request should be blocked 403, trusted RENDER_EXTERNAL_URL should succeed
    const cookieHeader = okVerify.headers['set-cookie'][0].split(';')[0];
    const evilLogout = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader)
      .set('Origin', 'https://evil.example')
      .send({});
    expect(evilLogout.status).toBe(403);

    const trustedSess = await request(app)
      .get('/api/auth/session')
      .set('Cookie', cookieHeader);
    expect(trustedSess.status).toBe(200);
    expect(trustedSess.body.authenticated).toBe(true);

    const validLogout = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookieHeader)
      .set('Origin', 'https://mallmaze-h0nr.onrender.com')
      .send({});
    expect(validLogout.status).toBe(200);
  });
});
