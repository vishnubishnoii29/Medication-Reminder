const request = require('supertest');
const db = require('./helpers/db');

jest.mock('../services/emailService', () => ({ sendEmail: jest.fn().mockResolvedValue({ sent: true }) }));
// This file makes far more than 20 credential requests from one address; switch off only the shared
// per-IP limiter so the per-account limiters under test are the ones that answer.
jest.mock('../middleware/rateLimiters', () => ({
  ...jest.requireActual('../middleware/rateLimiters'),
  credentialLimiter: (req, res, next) => next()
}));

const app = require('../app');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const ChatSession = require('../models/ChatSession');
const PushDevice = require('../models/PushDevice');
const { sendEmail } = require('../services/emailService');
const { tick } = require('../services/cronService');
const { isDue } = require('../services/schedule');
const { formatTime } = require('../utils/timezone');
const aiService = require('../services/aiService');
const { markMissed } = require('../services/missedDoseService');

// Several tests here make many bcrypt (cost 12) hashes or comparisons; 5 s is too tight when the whole
// suite runs in parallel
jest.setTimeout(30000);

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const io = { to: () => ({ emit: jest.fn() }) };
const MIN = 60 * 1000;
const waitFor = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 25)); }
  return check();
};

beforeAll(db.connect, 120000);
afterAll(db.disconnect);
beforeEach(async () => { await db.clear(); jest.clearAllMocks(); });
afterEach(() => jest.restoreAllMocks());

const makeMedicine = (user, extra = {}) =>
  Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet', ...extra });

describe('requests without a usable body', () => {
  test.each([
    ['/api/v1/auth/register'], ['/api/v1/auth/login'], ['/api/v1/auth/forgotpassword']
  ])('POST %s with no body is a client error, not a 500', async (path) => {
    const res = await request(app).post(path);
    expect(res.status).toBeLessThan(500); // register/login: 400; forgotpassword answers its generic 200
  });

  test('POST /adherence with no body is 400', async () => {
    const { token } = await db.makeUser();
    expect((await request(app).post('/api/v1/adherence').set(auth(token))).status).toBe(400);
  });

  test('malformed JSON is 400 and an oversized body is 413', async () => {
    const bad = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect(bad.status).toBe(400);
    const big = await request(app).post('/api/v1/auth/login').send({ email: 'a@b.co', password: 'x'.repeat(20000) });
    expect(big.status).toBe(413);
  });
});

describe('logging out and in again', () => {
  test('a login immediately after logout always works (no same-second race)', async () => {
    const { user, token } = await db.makeUser();
    for (let i = 0; i < 5; i++) {
      const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'password123' });
      expect((await request(app).get('/api/v1/auth/me').set(auth(login.body.token))).status).toBe(200);
      await request(app).post('/api/v1/auth/logout').set(auth(login.body.token));
    }
    // the token from before all those logouts was revoked by the first one
    expect((await request(app).get('/api/v1/auth/me').set(auth(token))).status).toBe(401);
  });
});

describe('password reset', () => {
  test('closes the account\'s open sockets and ends older sessions', async () => {
    const { user, token } = await db.makeUser({ email: 'reset@example.com' });
    const disconnectSockets = jest.fn();
    app.set('io', { in: jest.fn(() => ({ disconnectSockets })), to: io.to });

    await request(app).post('/api/v1/auth/forgotpassword').send({ email: 'reset@example.com' });
    expect(await waitFor(() => sendEmail.mock.calls.length === 1)).toBe(true);
    const link = /reset-password\/([a-f0-9]+)/.exec(sendEmail.mock.calls[0][0].text)[1];

    await new Promise(r => setTimeout(r, 2100)); // passwordChangedAt is compared in whole seconds
    const res = await request(app).patch(`/api/v1/auth/resetpassword/${link}`).send({ password: 'brand-new-pass-1' });
    expect(res.status).toBe(200);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    expect((await request(app).get('/api/v1/auth/me').set(auth(token))).status).toBe(401);
    expect(user.email).toBe('reset@example.com');
    app.set('io', undefined);
  });

  test('replies before doing the slow work, with the same answer for unknown addresses', async () => {
    await db.makeUser({ email: 'known@example.com' });
    let finishMail;
    sendEmail.mockImplementationOnce(() => new Promise(r => { finishMail = r; }));

    const known = await request(app).post('/api/v1/auth/forgotpassword').send({ email: 'known@example.com' });
    // the reply arrived although the mail service has not answered yet
    expect(known.status).toBe(200);
    expect(await waitFor(() => finishMail !== undefined)).toBe(true);
    finishMail({ sent: true });

    const unknown = await request(app).post('/api/v1/auth/forgotpassword').send({ email: 'nobody@example.com' });
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
  });
});

describe('names that end up in emails', () => {
  test('links and control characters are stripped, and the length is capped', async () => {
    const res = await request(app).post('/api/v1/auth/register')
      .send({ name: 'Ann\nVisit https://evil.example/login now', email: 'ann@example.com', password: 'password123' });
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Ann Visit now');
    const long = await request(app).post('/api/v1/auth/register')
      .send({ name: 'x'.repeat(81), email: 'long@example.com', password: 'password123' });
    expect(long.status).toBe(400);
  });
});

describe('failed logins are limited per account', () => {
  test('the 11th wrong password for one address is refused, other accounts are unaffected', async () => {
    const { user } = await db.makeUser({ email: 'target@example.com' });
    const other = await db.makeUser({ email: 'other@example.com' });
    const attempt = (email, password) => request(app).post('/api/v1/auth/login').send({ email, password });
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await attempt('target@example.com', 'wrong-password')).status);
    expect(codes.slice(0, 10).every(c => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    expect((await attempt(other.user.email, 'password123')).status).toBe(200);
    expect(user.email).toBe('target@example.com');
  });
});

describe('scheduling: new reminders, stale snoozes and daylight saving', () => {
  const base = (over = {}) => ({
    time: '08:00 AM', frequency: 'daily', createdAt: new Date('2026-01-01T00:00:00Z'), ...over
  });
  const KOLKATA = 'Asia/Kolkata';

  test('a reminder made after its time today does not fire as "late"', () => {
    const now = new Date('2026-03-02T02:35:00Z'); // 08:05 in Kolkata
    expect(isDue(base({ scheduleStartsAt: now }), now, KOLKATA)).toBe(false);
    // ...but a legacy reminder without the field keeps the old catch-up behaviour
    expect(isDue(base(), now, KOLKATA)).toBe(true);
  });

  test('a reminder made in the same minute as its time still fires', () => {
    const madeAt = new Date('2026-03-02T02:30:30Z'); // 08:00:30 in Kolkata
    expect(isDue(base({ scheduleStartsAt: madeAt }), new Date('2026-03-02T02:30:45Z'), KOLKATA)).toBe(true);
  });

  test('the API starts the schedule on create and when the time changes', async () => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user);
    const created = await request(app).post('/api/v1/reminders').set(auth(token))
      .send({ medicine: med._id, title: 'T', time: '08:00 AM', scheduleStartsAt: '2000-01-01' });
    expect(created.status).toBe(201);
    const first = new Date(created.body.data.scheduleStartsAt).getTime();
    expect(Math.abs(first - Date.now())).toBeLessThan(10000); // client cannot set it

    await new Promise(r => setTimeout(r, 15));
    const updated = await request(app).patch(`/api/v1/reminders/${created.body.data._id}`).set(auth(token)).send({ time: '09:00 AM' });
    expect(new Date(updated.body.data.scheduleStartsAt).getTime()).toBeGreaterThan(first);
  });

  test('a snooze older than the catch-up window is dropped and the normal schedule applies', () => {
    const now = new Date('2026-03-02T05:00:00Z');
    const stale = base({ time: '10:30 AM', snoozedUntil: new Date(now.getTime() - 30 * MIN) });
    expect(isDue(stale, now, KOLKATA)).toBe(true); // 10:30 IST is due now; the old snooze must not block it
    const fresh = base({ time: '09:00 AM', snoozedUntil: new Date(now.getTime() - 3 * MIN) });
    expect(isDue(fresh, now, KOLKATA)).toBe(true);
    const waiting = base({ time: '10:30 AM', snoozedUntil: new Date(now.getTime() + 3 * MIN) });
    expect(isDue(waiting, now, KOLKATA)).toBe(false);
    const staleOnly = base({ time: '07:00 AM', snoozedUntil: new Date(now.getTime() - 30 * MIN) });
    expect(isDue(staleOnly, now, KOLKATA)).toBe(false);
  });

  test('snooze needs a recent dose', async () => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user);
    const r = await Reminder.create({ user: user._id, medicine: med._id, title: 'T', time: '08:00 AM' });
    const snooze = () => request(app).post(`/api/v1/reminders/${r._id}/snooze`).set(auth(token)).send({ minutes: 5 });

    expect((await snooze()).status).toBe(409); // never fired
    await Reminder.updateOne({ _id: r._id }, { lastTriggered: new Date(Date.now() - 3 * 24 * 3600 * 1000) });
    expect((await snooze()).status).toBe(409); // fired long ago
    await Reminder.updateOne({ _id: r._id }, { lastTriggered: new Date(Date.now() - 5 * MIN) });
    expect((await snooze()).status).toBe(200);
  });

  test('fall-back night: a 01:30 reminder fires once, not twice', () => {
    // US Eastern, 2026-11-01: 01:30 happens at 05:30Z (EDT) and again at 06:30Z (EST)
    const reminder = base({ time: '01:30 AM' });
    const firstPass = new Date('2026-11-01T05:30:00Z');
    expect(isDue(reminder, firstPass, 'America/New_York')).toBe(true);
    const afterFirst = { ...reminder, lastTriggered: firstPass };
    expect(isDue(afterFirst, new Date('2026-11-01T06:30:00Z'), 'America/New_York')).toBe(false);
    // and the next day it fires again
    expect(isDue(afterFirst, new Date('2026-11-02T06:30:00Z'), 'America/New_York')).toBe(true);
  });

  test('spring-forward night: a 02:30 reminder fires when the clock jumps past it', () => {
    // US Eastern, 2026-03-08: 02:00 EST jumps to 03:00 EDT at 07:00Z, so 02:30 never exists
    const reminder = base({ time: '02:30 AM' });
    expect(isDue(reminder, new Date('2026-03-08T06:59:00Z'), 'America/New_York')).toBe(false); // 01:59
    expect(isDue(reminder, new Date('2026-03-08T07:00:00Z'), 'America/New_York')).toBe(true);  // 03:00
    // an ordinary day is untouched
    expect(isDue(reminder, new Date('2026-03-09T06:30:00Z'), 'America/New_York')).toBe(true);  // 02:30 EDT
    expect(isDue(reminder, new Date('2026-03-09T06:00:00Z'), 'America/New_York')).toBe(false);
  });
});

describe('medicines that are not active', () => {
  test('their reminders stay but do not fire', async () => {
    const { user } = await db.makeUser();
    const now = new Date('2026-03-02T03:00:00Z');
    const med = await makeMedicine(user, { status: 'completed' });
    const r = await Reminder.create({ user: user._id, medicine: med._id, title: 'T', time: formatTime(now, 'Asia/Kolkata') });

    expect(await tick(io, now)).toBe(0);
    expect((await Reminder.findById(r._id)).status).toBe('active');

    await Medicine.updateOne({ _id: med._id }, { status: 'active' });
    expect(await tick(io, now)).toBe(1);
  });
});

describe('the missed-dose sweep', () => {
  test('still logs missed doses (lean query, no medicine lookup)', async () => {
    const { user } = await db.makeUser();
    const med = await makeMedicine(user);
    const fired = new Date('2026-03-02T03:00:00Z');
    const r = await Reminder.create({ user: user._id, medicine: med._id, title: 'T', time: '08:30 AM' });
    await Reminder.updateOne({ _id: r._id }, { lastTriggered: fired });

    const now = new Date(fired.getTime() + 61 * MIN);
    expect(await markMissed(now, 60)).toBe(1);
    expect(await markMissed(now, 60)).toBe(0);
    const log = await AdherenceLog.findOne({ reminder: r._id });
    expect(String(log.user)).toBe(String(user._id));
    expect(log.status).toBe('missed');
  });
});

describe('inventory validation and partial updates', () => {
  test('rejects negative and absurd quantities', async () => {
    const { token } = await db.makeUser();
    const create = (inventory) => request(app).post('/api/v1/medicines').set(auth(token))
      .send({ name: 'M', dosage: '1', type: 'tablet', inventory });
    expect((await create({ totalQuantity: -5 })).status).toBe(400);
    expect((await create({ currentQuantity: 10000000 })).status).toBe(400);
    expect((await create({ totalQuantity: 30, currentQuantity: 30 })).status).toBe(201);
  });

  test('updating one inventory field leaves the others alone', async () => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user, { inventory: { totalQuantity: 30, currentQuantity: 30, alertThreshold: 7 } });
    const res = await request(app).put(`/api/v1/medicines/${med._id}`).set(auth(token)).send({ inventory: { currentQuantity: 3 } });
    expect(res.status).toBe(200);
    expect(res.body.data.inventory).toMatchObject({ totalQuantity: 30, currentQuantity: 3, alertThreshold: 7 });
    expect((await request(app).put(`/api/v1/medicines/${med._id}`).set(auth(token)).send({ inventory: { currentQuantity: -1 } })).status).toBe(400);
  });
});

describe('limits on what one account can store', () => {
  test('field lengths', async () => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user);
    expect((await request(app).post('/api/v1/reminders').set(auth(token))
      .send({ medicine: med._id, title: 'x'.repeat(101), time: '08:00 AM' })).status).toBe(400);
    expect((await request(app).post('/api/v1/medicines').set(auth(token))
      .send({ name: 'M', dosage: 'x'.repeat(51), type: 'tablet' })).status).toBe(400);
    expect((await request(app).post('/api/v1/medicines').set(auth(token))
      .send({ name: 'M', dosage: '1', type: 'tablet', notes: 'n'.repeat(501) })).status).toBe(400);
    expect((await request(app).post('/api/v1/chat').set(auth(token)).send({ title: 't'.repeat(101) })).status).toBe(400);
  });

  test('counts per account', async () => {
    const { user, token } = await db.makeUser();
    await Medicine.insertMany(Array.from({ length: 200 }, () => ({ user: user._id, name: 'M', dosage: '1', type: 'tablet' })));
    expect((await request(app).post('/api/v1/medicines').set(auth(token)).send({ name: 'M', dosage: '1', type: 'tablet' })).status).toBe(409);

    await ChatSession.insertMany(Array.from({ length: 100 }, () => ({ user: user._id })));
    expect((await request(app).post('/api/v1/chat').set(auth(token)).send({})).status).toBe(409);
  });
});

describe('push endpoints', () => {
  const sub = (endpoint) => ({ subscription: { endpoint, keys: { p256dh: 'p', auth: 'a' } } });
  beforeEach(() => { process.env.VAPID_PUBLIC_KEY = 'pub'; process.env.VAPID_PRIVATE_KEY = 'priv'; process.env.VAPID_SUBJECT = 'mailto:a@example.com'; });
  afterEach(() => { delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; delete process.env.VAPID_SUBJECT; });

  test.each([
    ['https://fcm.googleapis.com/fcm/send/abc', 201],
    ['https://updates.push.services.mozilla.com/wpush/v2/abc', 201],
    ['https://wns2-par02p.notify.windows.com/w/?token=x', 201],
    ['https://web.push.apple.com/abc', 201],
    ['https://internal.example/hook', 400],
    ['https://169.254.169.254/latest/meta-data', 400],
    ['https://fcm.googleapis.com.evil.example/x', 400],
    ['https://user:pw@fcm.googleapis.com/x', 400],
    ['http://fcm.googleapis.com/x', 400]
  ])('%s -> %i', async (endpoint, status) => {
    const { token } = await db.makeUser();
    const res = await request(app).post('/api/v1/push/subscribe').set(auth(token)).send(sub(endpoint));
    expect(res.status).toBe(status);
  });

  test('at most 10 devices per account', async () => {
    const { user, token } = await db.makeUser();
    await PushDevice.insertMany(Array.from({ length: 10 }, (_, i) => ({
      user: user._id, endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, keys: { p256dh: 'p', auth: 'a' }
    })));
    expect((await request(app).post('/api/v1/push/subscribe').set(auth(token)).send(sub('https://fcm.googleapis.com/fcm/send/new'))).status).toBe(409);
    expect((await request(app).post('/api/v1/push/subscribe').set(auth(token)).send(sub('https://fcm.googleapis.com/fcm/send/3'))).status).toBe(201);
  });
});

describe('chat history', () => {
  test('the canned "AI unavailable" reply is kept for the user but never fed back to the model', async () => {
    const { user, token } = await db.makeUser();
    const session = await ChatSession.create({ user: user._id });
    const res = await request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text: 'hello' });
    expect(res.status).toBe(200);

    const saved = await ChatSession.findById(session._id);
    expect(saved.messages.at(-1)).toMatchObject({ sender: 'ai', fallback: true });

    const spy = jest.spyOn(require('axios'), 'post').mockResolvedValue({
      data: { candidates: [{ content: { parts: [{ text: 'real answer' }] } }] }
    });
    process.env.GEMINI_API_KEY = 'test-key';
    await request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text: 'second' });
    delete process.env.GEMINI_API_KEY;
    const sent = spy.mock.calls[0][1].contents.flatMap(c => c.parts.map(p => p.text)).join('\n');
    expect(sent).not.toContain("I'm having trouble connecting");
    expect(sent).toContain('second');
  });

  test('the reply may use the one slot above the cap, never more', async () => {
    const { user, token } = await db.makeUser();
    const session = await ChatSession.create({
      user: user._id,
      messages: Array.from({ length: 199 }, (_, i) => ({ text: `m${i}`, sender: i % 2 ? 'ai' : 'user' }))
    });
    const res = await request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text: 'last one' });
    expect(res.status).toBe(200);
    expect((await ChatSession.findById(session._id)).messages).toHaveLength(201); // 199 + question + reply
    // now at the limit: the next question is refused and nothing more is stored
    expect((await request(app).post(`/api/v1/chat/${session._id}/messages`).set(auth(token)).send({ text: 'again' })).status).toBe(409);
    expect((await ChatSession.findById(session._id)).messages).toHaveLength(201);
  });
});

describe('risk prediction', () => {
  const dayAgo = (d) => new Date(Date.now() - d * 24 * 3600 * 1000);
  const setup = async (statuses) => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user);
    const reminder = await Reminder.create({ user: user._id, medicine: med._id, title: 'T', time: '08:00 AM' });
    for (const [i, status] of statuses.entries()) {
      await AdherenceLog.create({ user: user._id, reminder: reminder._id, date: dayAgo(i + 1), scheduledFor: dayAgo(i + 1), status });
    }
    return { user, token };
  };
  const predict = (token) => request(app).post('/api/v1/analytics/predict').set(auth(token));

  test('says "unavailable" instead of inventing numbers when there is too little history', async () => {
    const { token } = await setup(['taken', 'missed']);
    const p = (await predict(token)).body.data.prediction;
    expect(p).toMatchObject({ risk_level: 'Unavailable', fallback: true, insufficient_data: true, missed_dose_probability: null });
    expect(p.recommendation).toMatch(/at least 5/);

    const none = await db.makeUser();
    expect((await predict(none.token)).body.data.prediction.insufficient_data).toBe(true);
  });

  test('uses the pooled 21-day rate and the next scheduled dose, as in training', async () => {
    const { token } = await setup(['taken', 'taken', 'taken', 'missed', 'taken', 'taken']);
    const p = (await predict(token)).body.data.prediction;
    expect(p.using_real_ai).toBe(true);
    expect(p.features_used.avg_rate).toBeCloseTo(5 / 6, 2);
    expect(p.features_used.hour).toBe(8); // the only reminder is at 08:00 AM
    expect(p.features_used.day_of_week).toBeGreaterThanOrEqual(0);
    expect(p.features_used.day_of_week).toBeLessThanOrEqual(6);
  });

  test('ignores history older than 21 days', async () => {
    const { user, token } = await setup(['taken', 'taken', 'taken', 'taken']);
    const reminder = await Reminder.findOne({ user: user._id });
    for (let i = 0; i < 10; i++) {
      await AdherenceLog.create({ user: user._id, reminder: reminder._id, date: dayAgo(30 + i), scheduledFor: dayAgo(30 + i), status: 'missed' });
    }
    expect((await predict(token)).body.data.prediction.insufficient_data).toBe(true); // only 4 recent doses
  });

  test('getPrediction treats null rates as "not enough history"', async () => {
    const out = await aiService.getPrediction({ past_adherence_rates: null, hour: 8, day_of_week: 1 });
    expect(out.prediction.insufficient_data).toBe(true);
  });
});

describe('dashboard statistics', () => {
  test('best and worst time are null without history, and computed from the last 90 days with it', async () => {
    const { user, token } = await db.makeUser();
    const empty = await request(app).get('/api/v1/analytics').set(auth(token));
    expect(empty.body.data.best_time).toBeNull();
    expect(empty.body.data.worst_time).toBeNull();

    const med = await makeMedicine(user);
    const morning = await Reminder.create({ user: user._id, medicine: med._id, title: 'M', time: '08:00 AM' });
    const evening = await Reminder.create({ user: user._id, medicine: med._id, title: 'E', time: '09:00 PM' });
    const at = (d) => new Date(Date.now() - d * 24 * 3600 * 1000);
    await AdherenceLog.create({ user: user._id, reminder: morning._id, date: at(1), scheduledFor: at(1), status: 'taken' });
    await AdherenceLog.create({ user: user._id, reminder: evening._id, date: at(1), scheduledFor: at(1.01), status: 'missed' });
    await AdherenceLog.create({ user: user._id, reminder: evening._id, date: at(200), scheduledFor: at(200), status: 'taken' }); // too old

    const res = await request(app).get('/api/v1/analytics').set(auth(token));
    expect(res.body.data.best_time).toBe('08:00 AM');
    expect(res.body.data.worst_time).toBe('09:00 PM');
    expect(res.body.data.weekly_trends).toHaveLength(7);
    expect(res.body.data.weekly_trends.every(d => typeof d.logs === 'number')).toBe(true);
  });
});

describe('small API behaviours', () => {
  test('deleting answers 204 with no body', async () => {
    const { user, token } = await db.makeUser();
    const med = await makeMedicine(user);
    const res = await request(app).delete(`/api/v1/medicines/${med._id}`).set(auth(token));
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
  });
});
