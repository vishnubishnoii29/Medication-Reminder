const request = require('supertest');
const axios = require('axios');
const db = require('./helpers/db');
const app = require('../app');
const Reminder = require('../models/Reminder');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');
const { dateKey, weekdayInTz } = require('../utils/timezone');

beforeAll(async () => {
  await db.connect();
  await AdherenceLog.init();
}, 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());
afterEach(() => jest.restoreAllMocks());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const reminderFor = async (user) => {
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  return Reminder.create({ user: user._id, medicine: medicine._id, title: 'Morning', time: '08:00 AM' });
};
const log = (user, reminder, date, status) =>
  AdherenceLog.create({ user: user._id, reminder: reminder._id, date, scheduledFor: date, status });

describe('GET /api/v1/analytics', () => {
  test('adherence_rate is taken / (taken + missed)', async () => {
    const { user, token } = await db.makeUser();
    const r = await reminderFor(user);
    const t = (h) => new Date(Date.now() - h * 3600 * 1000);
    await log(user, r, t(1), 'taken');
    await log(user, r, t(2), 'taken');
    await log(user, r, t(3), 'taken');
    await log(user, r, t(4), 'missed');

    const res = await request(app).get('/api/v1/analytics').set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data.adherence_rate).toBe(75);
    expect(res.body.data.missed_reminders).toBe(1);
  });

  test("weekly_trends buckets days by the user's timezone, not the server's", async () => {
    // UTC+14: a log at 00:30 local "today" falls on the previous day in any server zone west of it
    const tz = 'Pacific/Kiritimati';
    const { user, token } = await db.makeUser({ settings: { timezone: tz } });
    const r = await reminderFor(user);
    const todayKey = dateKey(new Date(), tz);
    await log(user, r, new Date(`${todayKey}T00:30:00+14:00`), 'taken');

    const res = await request(app).get('/api/v1/analytics').set(auth(token));
    const trends = res.body.data.weekly_trends;

    expect(trends).toHaveLength(7);
    expect(trends[6].name).toBe(DAYS[weekdayInTz(new Date(), tz)]);
    expect(trends[6].percentage).toBe(100);
    expect(trends.slice(0, 6).every(d => d.percentage === 0)).toBe(true);
  });
});

describe('POST /api/v1/analytics/predict', () => {
  test('sends three weekly adherence rates, defaulting to 0.9 for weeks without data', async () => {
    const { user, token } = await db.makeUser();
    const r = await reminderFor(user);
    const dayAgo = (d) => new Date(Date.now() - d * 24 * 3600 * 1000);
    await log(user, r, dayAgo(1), 'taken');
    await log(user, r, dayAgo(2), 'missed');

    const post = jest.spyOn(axios, 'post').mockResolvedValue({
      data: { success: true, prediction: { missed_dose_probability: 0.1, risk_level: 'Low', using_real_ai: true } }
    });

    const res = await request(app).post('/api/v1/analytics/predict').set(auth(token));

    expect(res.status).toBe(200);
    const body = post.mock.calls[0][1];
    expect(body.past_adherence_rates).toEqual([0.5, 0.9, 0.9]);
    expect(body).not.toHaveProperty('age');
    expect(res.body.data.prediction.using_real_ai).toBe(true);
  });

  test('flags the fallback when the AI service is unreachable', async () => {
    const { token } = await db.makeUser();
    jest.spyOn(axios, 'post').mockRejectedValue(new Error('ECONNREFUSED'));

    const res = await request(app).post('/api/v1/analytics/predict').set(auth(token));

    expect(res.status).toBe(200);
    expect(res.body.data.prediction.using_real_ai).toBe(false);
    expect(res.body.data.prediction.fallback).toBe(true);
  });
});
