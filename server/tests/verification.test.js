jest.mock('../services/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ sent: true }) }));

// eslint-disable-next-line no-redeclare
const crypto = require('crypto');
const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const User = require('../models/User');
const { sendEmail } = require('../services/emailService');
const { shouldEmail } = require('../services/notificationPolicy');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());
beforeEach(async () => { await db.clear(); sendEmail.mockClear(); sendEmail.mockResolvedValue({ sent: true }); });

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const register = (email = 'new@example.com') =>
  request(app).post('/api/v1/auth/register').send({ name: 'New', email, password: 'password123' });
const tokenFromLastEmail = () => {
  const text = sendEmail.mock.calls.at(-1)[0].text;
  return text.match(/verify-email\/([a-f0-9]{64})/)[1];
};

describe('registration', () => {
  test('creates an unverified user, stores only a hash, and emails a link', async () => {
    const res = await register();
    expect(res.status).toBe(201);
    expect(res.body.data.emailVerified).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/emailVerificationToken/);

    const raw = tokenFromLastEmail();
    const user = await User.findOne({ email: 'new@example.com' }).select('+emailVerificationToken +emailVerificationExpires');
    expect(user.emailVerificationToken).toBe(crypto.createHash('sha256').update(raw).digest('hex'));
    expect(user.emailVerificationToken).not.toBe(raw);
    expect(user.emailVerificationExpires.getTime()).toBeGreaterThan(Date.now() + 23 * 3600 * 1000);
    expect(sendEmail.mock.calls[0][0].to).toBe('new@example.com');
  });

  test('still succeeds if the email cannot be sent', async () => {
    sendEmail.mockRejectedValue(new Error('smtp down'));
    expect((await register()).status).toBe(201);
  });
});

describe('POST /api/v1/auth/verify-email/:token', () => {
  test('verifies once, then the link is spent', async () => {
    await register();
    const raw = tokenFromLastEmail();

    const ok = await request(app).post(`/api/v1/auth/verify-email/${raw}`);
    expect(ok.status).toBe(200);
    const user = await User.findOne({ email: 'new@example.com' }).select('+emailVerificationToken');
    expect(user.emailVerified).toBe(true);
    expect(user.emailVerificationToken).toBeUndefined();

    expect((await request(app).post(`/api/v1/auth/verify-email/${raw}`)).status).toBe(400);
  });

  test('rejects unknown and expired tokens', async () => {
    expect((await request(app).post(`/api/v1/auth/verify-email/${'a'.repeat(64)}`)).status).toBe(400);

    await register();
    const raw = tokenFromLastEmail();
    await User.updateOne({ email: 'new@example.com' }, { emailVerificationExpires: new Date(Date.now() - 1000) });
    expect((await request(app).post(`/api/v1/auth/verify-email/${raw}`)).status).toBe(400);
  });
});

describe('POST /api/v1/auth/resend-verification', () => {
  test('sends a fresh link that replaces the old one', async () => {
    const reg = await register();
    const oldRaw = tokenFromLastEmail();

    const res = await request(app).post('/api/v1/auth/resend-verification').set(auth(reg.body.token));
    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(2);

    const newRaw = tokenFromLastEmail();
    expect(newRaw).not.toBe(oldRaw);
    expect((await request(app).post(`/api/v1/auth/verify-email/${oldRaw}`)).status).toBe(400);
    expect((await request(app).post(`/api/v1/auth/verify-email/${newRaw}`)).status).toBe(200);
  });

  test('refuses when already verified, and requires login', async () => {
    const reg = await register();
    await request(app).post(`/api/v1/auth/verify-email/${tokenFromLastEmail()}`);
    expect((await request(app).post('/api/v1/auth/resend-verification').set(auth(reg.body.token))).status).toBe(400);
    expect((await request(app).post('/api/v1/auth/resend-verification')).status).toBe(401);
  });
});

describe('shouldEmail', () => {
  const settings = (email) => ({ notifications: { email } });

  test('unverified addresses never get reminder emails', () => {
    expect(shouldEmail({ emailVerified: false, settings: settings(true) }, { notificationMethod: 'email' })).toBe(false);
  });

  test('verified users get email when the reminder or their settings ask for it', () => {
    expect(shouldEmail({ emailVerified: true, settings: settings(false) }, { notificationMethod: 'email' })).toBe(true);
    expect(shouldEmail({ emailVerified: true, settings: settings(true) }, { notificationMethod: 'browser' })).toBe(true);
    expect(shouldEmail({ emailVerified: true, settings: settings(false) }, { notificationMethod: 'browser' })).toBe(false);
  });

  test('legacy users without the field count as verified', () => {
    expect(shouldEmail({ settings: settings(true) }, { notificationMethod: 'browser' })).toBe(true);
  });
});
