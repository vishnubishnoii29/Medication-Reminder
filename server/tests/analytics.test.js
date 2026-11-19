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
  test('predicts in-process from the pooled recent adherence rate and the next dose time', async () => {
    const { user, token } = await db.makeUser();
    const r = await reminderFor(user);
    const dayAgo = (d) => new Date(Date.now() - d * 24 * 3600 * 1000);
    for (const [i, status] of ['taken', 'missed', 'taken', 'taken', 'missed', 'taken'].entries()) {
      await log(user, r, dayAgo(i + 1), status);
    }
    const post = jest.spyOn(axios, 'post');

    const res = await request(app).post('/api/v1/analytics/predict').set(auth(token));

    expect(res.status).toBe(200);
    expect(post).not.toHaveBeenCalled(); // no HTTP call to another service
    const p = res.body.data.prediction;
    expect(p.using_real_ai).toBe(true);
    expect(p.fallback).toBeUndefined();
    expect(p.features_used.avg_rate).toBeCloseTo(4 / 6, 2);
    expect(p.features_used.hour).toBe(8); // the reminder is at 08:00 AM
    expect(p.missed_dose_probability).toBeGreaterThanOrEqual(0);
    expect(p.missed_dose_probability).toBeLessThanOrEqual(1);
    expect(['Low', 'Medium', 'High']).toContain(p.risk_level);
    expect(['real', 'synthetic']).toContain(p.trained_on);
  });

  test('flags the fallback when the model cannot be used', async () => {
    const { user, token } = await db.makeUser();
    const r = await reminderFor(user);
    for (let i = 1; i <= 6; i++) await log(user, r, new Date(Date.now() - i * 24 * 3600 * 1000), 'taken');
    jest.spyOn(require('../services/riskModel'), 'isLoaded').mockReturnValue(false);

    const res = await request(app).post('/api/v1/analytics/predict').set(auth(token));

    expect(res.status).toBe(200);
    expect(res.body.data.prediction.using_real_ai).toBe(false);
    expect(res.body.data.prediction.fallback).toBe(true);
    expect(res.body.data.prediction.risk_level).toBe('Unavailable');
    expect(res.body.data.prediction.missed_dose_probability).toBeNull();
  });
});
