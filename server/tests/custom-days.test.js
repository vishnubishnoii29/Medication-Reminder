const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const { isDue } = require('../services/schedule');

const IST = 'Asia/Kolkata';
const custom = (daysOfWeek) => ({
  time: '08:00 AM', frequency: 'custom', daysOfWeek, createdAt: new Date('2026-11-01T00:00:00Z')
});

describe('isDue with custom days', () => {
  // 2026-11-11 is a Wednesday (3), 2026-11-12 a Thursday (4); 02:30Z = 08:00 IST
  test('fires only on the chosen weekdays', () => {
    const r = custom([1, 3]); // Mon, Wed
    expect(isDue(r, new Date('2026-11-11T02:30:00Z'), IST)).toBe(true);
    expect(isDue(r, new Date('2026-11-12T02:30:00Z'), IST)).toBe(false);
  });

  test('uses the user timezone for the weekday', () => {
    // 2026-11-10T19:00Z is Tuesday in UTC but Wednesday 00:30 in IST
    const r = { ...custom([3]), time: '12:30 AM' };
    expect(isDue(r, new Date('2026-11-10T19:00:00Z'), IST)).toBe(true);
  });

  test('a legacy custom reminder without days keeps running daily', () => {
    expect(isDue(custom([]), new Date('2026-11-12T02:30:00Z'), IST)).toBe(true);
    expect(isDue(custom(undefined), new Date('2026-11-12T02:30:00Z'), IST)).toBe(true);
  });
});

describe('custom frequency API', () => {
  beforeAll(() => db.connect(), 120000);
  afterAll(() => db.disconnect());
  beforeEach(() => db.clear());

  const auth = (t) => ({ Authorization: `Bearer ${t}` });
  const create = async (token, medicine, extra) =>
    request(app).post('/api/v1/reminders').set(auth(token))
      .send({ medicine: medicine._id, title: 'T', time: '08:00 AM', ...extra });
  const med = (user) => Medicine.create({ user: user._id, name: 'A', dosage: '1 mg', type: 'tablet' });

  test('custom needs at least one day', async () => {
    const { user, token } = await db.makeUser();
    const m = await med(user);
    expect((await create(token, m, { frequency: 'custom' })).status).toBe(400);
    expect((await create(token, m, { frequency: 'custom', daysOfWeek: [] })).status).toBe(400);
  });

  test.each([[[7]], [[-1]], [[1.5]], [['mon']]])('rejects invalid days %p', async (days) => {
    const { user, token } = await db.makeUser();
    const m = await med(user);
    expect((await create(token, m, { frequency: 'custom', daysOfWeek: days })).status).toBe(400);
  });

  test('stores sorted, de-duplicated days', async () => {
    const { user, token } = await db.makeUser();
    const m = await med(user);
    const res = await create(token, m, { frequency: 'custom', daysOfWeek: [3, 1, 3] });
    expect(res.status).toBe(201);
    expect(res.body.data.daysOfWeek).toEqual([1, 3]);
  });

  test('updating to custom without days is rejected unless the reminder already has them', async () => {
    const { user, token } = await db.makeUser();
    const m = await med(user);
    const r = await Reminder.create({ user: user._id, medicine: m._id, title: 'T', time: '08:00 AM' });

    const bad = await request(app).put(`/api/v1/reminders/${r._id}`).set(auth(token)).send({ frequency: 'custom' });
    expect(bad.status).toBe(400);

    const ok = await request(app).put(`/api/v1/reminders/${r._id}`).set(auth(token))
      .send({ frequency: 'custom', daysOfWeek: [2] });
    expect(ok.status).toBe(200);

    const again = await request(app).put(`/api/v1/reminders/${r._id}`).set(auth(token)).send({ title: 'Renamed' });
    expect(again.status).toBe(200);
    expect(again.body.data.daysOfWeek).toEqual([2]);
  });
});
