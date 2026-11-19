const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./helpers/db');

jest.mock('../services/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ sent: true }) }));

const app = require('../app');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const ChatSession = require('../models/ChatSession');
const { sendEmail } = require('../services/emailService');
const { tick } = require('../services/cronService');
const { formatTime, minutesOfDay, sortByTime } = require('../utils/timezone');
const { userFromToken } = require('../utils/accessToken');
const clientUrl = require('../config/clientUrl');

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const io = { to: () => ({ emit: jest.fn() }) };

beforeAll(db.connect);
afterAll(db.disconnect);
beforeEach(async () => { await db.clear(); jest.clearAllMocks(); });
afterEach(() => jest.restoreAllMocks());

const makeReminder = async (user, overrides = {}) => {
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  const reminder = await Reminder.create({
    user: user._id, medicine: medicine._id, title: 'R', time: '08:00 AM', ...overrides
  });
  return { medicine, reminder };
};

describe('time-of-day ordering', () => {
  test('minutesOfDay reads 12-hour times, including 12 AM and 12 PM', () => {
    expect(minutesOfDay('12:00 AM')).toBe(0);
    expect(minutesOfDay('08:30 AM')).toBe(510);
    expect(minutesOfDay('12:30 PM')).toBe(750);
    expect(minutesOfDay('11:59 PM')).toBe(1439);
  });

  test('sortByTime puts AM before PM, not alphabetically', () => {
    const sorted = sortByTime(['01:00 PM', '06:00 AM', '12:30 PM', '11:00 PM', '12:15 AM'].map(time => ({ time })));
    expect(sorted.map(r => r.time)).toEqual(['12:15 AM', '06:00 AM', '12:30 PM', '01:00 PM', '11:00 PM']);
  });

  test('GET /reminders returns the list in clock order', async () => {
    const { user, token } = await db.makeUser();
    const med = await Medicine.create({ user: user._id, name: 'M', dosage: '1', type: 'tablet' });
    for (const time of ['01:00 PM', '06:00 AM', '11:00 PM', '12:30 PM']) {
      await Reminder.create({ user: user._id, medicine: med._id, title: time, time });
    }
    const res = await request(app).get('/api/v1/reminders').set(auth(token));
    expect(res.body.data.map(r => r.time)).toEqual(['06:00 AM', '12:30 PM', '01:00 PM', '11:00 PM']);
  });
});

describe('deleting a medicine', () => {
  test('also removes its reminders but keeps the adherence history', async () => {
    const { user, token } = await db.makeUser();
    const { medicine, reminder } = await makeReminder(user);
    const other = await makeReminder(user);
    await AdherenceLog.create({ user: user._id, reminder: reminder._id, date: new Date(), scheduledFor: new Date(), status: 'taken' });

    const res = await request(app).delete(`/api/v1/medicines/${medicine._id}`).set(auth(token));
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(await Reminder.findById(reminder._id)).toBeNull();
    expect(await Reminder.findById(other.reminder._id)).not.toBeNull();
    expect(await AdherenceLog.countDocuments({ reminder: reminder._id })).toBe(1);
  });
});

describe('reminders whose medicine no longer exists (legacy orphans)', () => {
  const orphan = async () => {
    const { user, token } = await db.makeUser();
    const now = new Date('2026-03-02T03:00:00Z');
    const { medicine, reminder } = await makeReminder(user, { time: formatTime(now, 'Asia/Kolkata') });
    await Medicine.deleteOne({ _id: medicine._id });
    await Reminder.updateOne({ _id: reminder._id }, { lastTriggered: now });
    return { user, token, reminder, now };
  };

  test('the scheduler deactivates them instead of firing', async () => {
    const { user } = await db.makeUser();
    const now = new Date('2026-03-02T03:00:00Z');
    const { medicine, reminder } = await makeReminder(user, { time: formatTime(now, 'Asia/Kolkata') });
    await Medicine.deleteOne({ _id: medicine._id });

    expect(await tick(io, now)).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await Reminder.findById(reminder._id)).status).toBe('inactive');
  });

  test('confirming a dose answers 409 instead of crashing', async () => {
    const { token, reminder } = await orphan();
    const res = await request(app).post('/api/v1/adherence').set(auth(token)).send({ reminderId: reminder._id });
    expect(res.status).toBe(409);
  });
});

describe('cron claims a dose atomically', () => {
  test('two overlapping ticks send the reminder once', async () => {
    const { user } = await db.makeUser();
    const now = new Date('2026-03-02T03:00:00Z');
    await makeReminder(user, { time: formatTime(now, 'Asia/Kolkata'), notificationMethod: 'email' });
    await User.updateOne({ _id: user._id }, { emailVerified: true });

    const [a, b] = await Promise.all([tick(io, now), tick(io, now)]);
    expect(a + b).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

describe('access tokens (shared by REST and sockets)', () => {
  test('accepts a valid token and returns the user and expiry', async () => {
    const { user, token } = await db.makeUser();
    const res = await userFromToken(token);
    expect(String(res.user._id)).toBe(String(user._id));
    expect(res.decoded.exp).toBeGreaterThan(Date.now() / 1000);
  });

  test('rejects garbage, deleted users and tokens revoked by logout', async () => {
    expect((await userFromToken('nope')).error).toBeTruthy();

    const { user, token } = await db.makeUser();
    await request(app).post('/api/v1/auth/logout').set(auth(token));
    expect((await userFromToken(token)).error).toMatch(/logged out/i);

    await User.deleteOne({ _id: user._id });
    expect((await userFromToken(token)).error).toBeTruthy();
  });

  test('rejects a deactivated account on login and on every request', async () => {
    const { user, token } = await db.makeUser();
    await User.updateOne({ _id: user._id }, { active: false });
    expect((await request(app).get('/api/v1/auth/me').set(auth(token))).status).toBe(401);
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'password123' });
    expect(login.status).toBe(401);
  });
});

describe('query sanitising on Express 5', () => {
  test('operator keys in the query string are stripped before controllers see them', async () => {
    const express = require('express');
    const probe = express();
    probe.use(require('../middleware/sanitize'));
    probe.get('/p', (req, res) => res.json({ first: req.query, second: req.query }));
    const res = await request(probe).get('/p?$ne=1&a.b=2&nested[$gt]=3&ok=yes');
    expect(res.body.first).toEqual({ ok: 'yes', 'nested[$gt]': '3' });
    expect(res.body.second).toEqual(res.body.first);
  });
});

describe('auth hardening', () => {
  test('non-string credentials are rejected with 400, not 500', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ['a@b.co'], password: { x: 1 } });
    expect(res.status).toBe(400);
    const reg = await request(app).post('/api/v1/auth/register').send({ name: 'N', email: 'n@example.com', password: ['12345678'] });
    expect(reg.status).toBe(400);
  });

  test('password reset emails are limited per address, not only per IP', async () => {
    await db.makeUser({ email: 'victim@example.com' });
    const send = () => request(app).post('/api/v1/auth/forgotpassword').send({ email: 'victim@example.com' });
    const statuses = [];
    for (let i = 0; i < 5; i++) statuses.push((await send()).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });
});

describe('chat session writes', () => {
  test('concurrent messages to one session are all stored (no version conflicts)', async () => {
    const { user, token } = await db.makeUser();
    const session = await ChatSession.create({ user: user._id });
    const send = (text) => request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text });
    const results = await Promise.all([send('a'), send('b'), send('c')]);
    expect(results.map(r => r.status)).toEqual([200, 200, 200]);
    const saved = await ChatSession.findById(session._id);
    expect(saved.messages.filter(m => m.sender === 'user')).toHaveLength(3);
    expect(saved.messages.filter(m => m.sender === 'ai')).toHaveLength(3);
  });
});

describe('indexes', () => {
  test('hot query paths are indexed', async () => {
    const has = (Model, key) => Model.schema.indexes().some(([fields]) => Object.keys(fields)[0] === key);
    expect(has(Reminder, 'status')).toBe(true);
    expect(has(Reminder, 'user')).toBe(true);
    expect(has(ChatSession, 'user')).toBe(true);
  });
});

describe('CLIENT_URL', () => {
  test('a trailing slash does not change the allowed origin', () => {
    process.env.CLIENT_URL = 'https://medimind-web.onrender.com/';
    expect(clientUrl()).toBe('https://medimind-web.onrender.com');
    delete process.env.CLIENT_URL;
    expect(clientUrl()).toBe('http://localhost:5173');
  });
});

describe('socket authentication', () => {
  test('a socket handshake is refused after logout', async () => {
    const attach = require('../sockets');
    const { token, user } = await db.makeUser();
    let middleware;
    attach({ use: (fn) => { middleware = fn; }, on: () => {} });
    const handshake = (t) => new Promise((resolve) => {
      const socket = { handshake: { auth: { token: t } }, on: jest.fn(), disconnect: jest.fn() };
      middleware(socket, (err) => resolve({ err, socket }));
    });

    const ok = await handshake(token);
    expect(ok.err).toBeUndefined();
    expect(ok.socket.user.id).toBe(String(user._id));

    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
    const refused = await handshake(token);
    expect(refused.err).toBeInstanceOf(Error);
    expect(jwt.decode(token).exp).toBeGreaterThan(0);
  });
});
