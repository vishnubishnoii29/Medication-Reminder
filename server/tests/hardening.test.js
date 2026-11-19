// Chat limit is read when the limiter is created, so set it before the app loads
process.env.CHAT_MESSAGES_PER_HOUR = '3';

jest.mock('../services/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ sent: true }) }));
jest.mock('../services/pushService', () => ({ sendToUser: jest.fn().mockResolvedValue(undefined) }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./helpers/db');
const app = require('../app');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const ChatSession = require('../models/ChatSession');
const { sendEmail } = require('../services/emailService');
const { tick } = require('../services/cronService');
const { hourInTz, formatTime } = require('../utils/timezone');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());
beforeEach(async () => { await db.clear(); sendEmail.mockClear(); });
afterEach(() => jest.restoreAllMocks());

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('rate limits', () => {
  test('signed-in routes such as /auth/me are not counted against the login limit', async () => {
    const { token } = await db.makeUser();
    for (let i = 0; i < 30; i++) {
      const res = await request(app).get('/api/v1/auth/me').set(auth(token));
      expect(res.status).toBe(200);
    }
  });

  test('chat messages are limited per account', async () => {
    const { user, token } = await db.makeUser();
    const session = await ChatSession.create({ user: user._id });
    const send = () => request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text: 'hi' });
    for (let i = 0; i < 3; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);

    // another account is not affected
    const other = await db.makeUser();
    const otherSession = await ChatSession.create({ user: other.user._id });
    const res = await request(app).post(`/api/v1/chat/${otherSession._id}/messages`).set(auth(other.token)).send({ text: 'hi' });
    expect(res.status).toBe(200);
  });
});

describe('chat input limits', () => {
  test('rejects empty, non-string and over-long messages and full sessions', async () => {
    const { user, token } = await db.makeUser();
    const session = await ChatSession.create({ user: user._id });
    const post = (body) => request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send(body);

    expect((await post({ text: '   ' })).status).toBe(400);
    expect((await post({ text: { $gt: '' } })).status).toBe(400);
    expect((await post({ text: 'x'.repeat(2001) })).status).toBe(400);

    // a separate account, because the three requests above used this one's chat allowance
    const other = await db.makeUser();
    const full = await ChatSession.create({
      user: other.user._id,
      messages: Array.from({ length: 200 }, () => ({ text: 'm', sender: 'user' }))
    });
    const res = await request(app).post(`/api/v1/chat/${full._id}/messages`).set(auth(other.token)).send({ text: 'one more' });
    expect(res.status).toBe(409);
  });
});

describe('tokens', () => {
  test('login sets no cookie and the token expires in about 7 days', async () => {
    await db.makeUser({ email: 'cookie@example.com' });
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'cookie@example.com', password: 'password123' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    const { iat, exp } = jwt.decode(res.body.token);
    expect(exp - iat).toBe(7 * 24 * 3600);
  });

  test('a cookie alone does not authenticate', async () => {
    const { token } = await db.makeUser();
    const res = await request(app).get('/api/v1/auth/me').set('Cookie', `jwt=${token}`);
    expect(res.status).toBe(401);
  });

  test('logout revokes earlier tokens, and logging straight back in works (even in the same second)', async () => {
    const { user, token } = await db.makeUser();
    expect((await request(app).get('/api/v1/auth/me').set(auth(token))).status).toBe(200);

    expect((await request(app).post('/api/v1/auth/logout').set(auth(token))).status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set(auth(token))).status).toBe(401);

    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'password123' });
    expect(login.status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set(auth(login.body.token))).status).toBe(200);
  });

  test('an already-revoked token cannot sign out the newer session', async () => {
    const { user, token } = await db.makeUser();
    await request(app).post('/api/v1/auth/logout').set(auth(token));
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'password123' });

    await request(app).post('/api/v1/auth/logout').set(auth(token)); // the stale token again
    expect((await request(app).get('/api/v1/auth/me').set(auth(login.body.token))).status).toBe(200);
  });

  test('tokens issued before versions existed are still honoured, and revoked by the old timestamp', async () => {
    const { user } = await db.makeUser();
    await User.collection.updateOne({ _id: user._id }, { $unset: { tokenVersion: 1 } }); // legacy account
    const old = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    expect((await request(app).get('/api/v1/auth/me').set(auth(old))).status).toBe(200);

    await User.collection.updateOne({ _id: user._id }, { $set: { tokensInvalidBefore: new Date(Date.now() + 5000) } });
    expect((await request(app).get('/api/v1/auth/me').set(auth(old))).status).toBe(401);
  });

  test('logout with a bad token still answers 200 and revokes nothing', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set(auth('not-a-token'));
    expect(res.status).toBe(200);
  });

  test('revocation and account-state fields are never sent to the client', async () => {
    const { user } = await db.makeUser();
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'password123' });
    for (const body of [login.body.data, (await request(app).get('/api/v1/auth/me').set(auth(login.body.token))).body.data]) {
      for (const field of ['tokenVersion', 'tokensInvalidBefore', 'active', 'password']) {
        expect(body).not.toHaveProperty(field);
      }
    }
  });
});

describe('registration', () => {
  test('a duplicate email gets a generic message that does not echo the address', async () => {
    await db.makeUser({ email: 'taken@example.com' });
    const res = await request(app).post('/api/v1/auth/register')
      .send({ name: 'Dup', email: 'taken@example.com', password: 'password123' });
    expect(res.status).toBe(400);
    expect(res.body.message).not.toContain('taken@example.com');
    expect(res.body.message).toMatch(/already have one/i);
  });

  test('passwords over 72 bytes are rejected instead of silently truncated', async () => {
    const res = await request(app).post('/api/v1/auth/register')
      .send({ name: 'Long', email: 'long@example.com', password: 'a'.repeat(73) });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/72 bytes/);

    const ok = await request(app).post('/api/v1/auth/register')
      .send({ name: 'Edge', email: 'edge@example.com', password: 'a'.repeat(72) });
    expect(ok.status).toBe(201);
  });
});

describe('GET /api/v1/medicines query handling', () => {
  test('filters only on allowed fields, survives repeated sort params and caps the page size', async () => {
    const { user, token } = await db.makeUser();
    await Medicine.create({ user: user._id, name: 'B-med', dosage: '1 mg', type: 'tablet', priority: 'high' });
    await Medicine.create({ user: user._id, name: 'A-med', dosage: '1 mg', type: 'tablet', priority: 'low' });

    const sorted = await request(app).get('/api/v1/medicines?sort=name').set(auth(token));
    expect(sorted.body.data.map(m => m.name)).toEqual(['A-med', 'B-med']);

    expect((await request(app).get('/api/v1/medicines?sort=name&sort=priority').set(auth(token))).status).toBe(200);
    expect((await request(app).get('/api/v1/medicines?sort=password').set(auth(token))).status).toBe(200);

    const filtered = await request(app).get('/api/v1/medicines?priority=high').set(auth(token));
    expect(filtered.body.data.map(m => m.name)).toEqual(['B-med']);

    // unknown fields are ignored rather than used as filters
    const ignored = await request(app).get('/api/v1/medicines?notAField=zzz').set(auth(token));
    expect(ignored.body.results).toBe(2);

    const capped = await request(app).get('/api/v1/medicines?limit=100000&page=-4').set(auth(token));
    expect(capped.status).toBe(200);
    expect(capped.body.results).toBe(2);
  });
});

describe('hourInTz', () => {
  test('gives the local hour, including midnight', () => {
    expect(hourInTz(new Date('2026-01-01T03:00:00Z'), 'Asia/Kolkata')).toBe(8);
    expect(hourInTz(new Date('2026-01-01T00:00:00Z'), 'UTC')).toBe(0);
    expect(hourInTz(new Date('2026-01-01T18:30:00Z'), 'Asia/Kolkata')).toBe(0);
  });
});

describe('cron tick', () => {
  const makeDue = async (count = 1) => {
    const now = new Date('2026-03-02T03:00:00Z'); // 08:30 AM in Asia/Kolkata
    const out = [];
    for (let i = 0; i < count; i++) {
      const { user } = await db.makeUser();
      const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
      const reminder = await Reminder.create({
        user: user._id, medicine: medicine._id, title: `R${i}`, time: formatTime(now, 'Asia/Kolkata'),
        notificationMethod: 'email'
      });
      out.push(reminder);
    }
    return { now, reminders: out };
  };
  const io = { to: () => ({ emit: jest.fn() }) };

  test('marks the dose fired and sends the email', async () => {
    const { now, reminders } = await makeDue(1);
    const fired = await tick(io, now);
    expect(fired).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((await Reminder.findById(reminders[0]._id)).lastTriggered.getTime()).toBe(now.getTime());
  });

  test('sends nothing when marking the dose fails, so a save error cannot cause a repeat every minute', async () => {
    const { now } = await makeDue(1);
    jest.spyOn(Reminder, 'updateOne').mockRejectedValue(new Error('db write failed'));
    await tick(io, now);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('handles more reminders than one batch and one failing email does not stop the rest', async () => {
    const { now } = await makeDue(13);
    sendEmail.mockRejectedValueOnce(new Error('smtp down'));
    const fired = await tick(io, now);
    expect(fired).toBe(13);
    expect(sendEmail).toHaveBeenCalledTimes(13);
    expect(await Reminder.countDocuments({ lastTriggered: now })).toBe(13);
  }, 30000); // seeds 13 users (password hashing), which can pass 5s when the whole suite runs in parallel
});
