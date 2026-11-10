const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const Reminder = require('../models/Reminder');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');

beforeAll(async () => {
  await db.connect();
  await AdherenceLog.init();
}, 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const make = async (user) => {
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  return Reminder.create({
    user: user._id, medicine: medicine._id, title: 'Morning', time: '08:00 AM', lastTriggered: new Date()
  });
};
const snooze = (token, id, minutes) =>
  request(app).post(`/api/v1/reminders/${id}/snooze`).set(auth(token)).send({ minutes });

describe('POST /api/v1/reminders/:id/snooze', () => {
  test.each([5, 10, 15])('accepts %i minutes and sets snoozedUntil', async (minutes) => {
    const { user, token } = await db.makeUser();
    const r = await make(user);
    const before = Date.now();

    const res = await snooze(token, r._id, minutes);

    expect(res.status).toBe(200);
    const until = (await Reminder.findById(r._id)).snoozedUntil.getTime();
    expect(until).toBeGreaterThanOrEqual(before + minutes * 60000 - 1000);
    expect(until).toBeLessThanOrEqual(Date.now() + minutes * 60000 + 1000);
  });

  test.each([7, 0, -5, '10', null, undefined])('rejects minutes=%p', async (minutes) => {
    const { user, token } = await db.makeUser();
    const r = await make(user);
    expect((await snooze(token, r._id, minutes)).status).toBe(400);
  });

  test("404 for another user's reminder", async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const r = await make(a.user);
    expect((await snooze(b.token, r._id, 10)).status).toBe(404);
  });

  test('confirming the dose cancels a pending snooze', async () => {
    const { user, token } = await db.makeUser();
    const r = await make(user);
    await snooze(token, r._id, 10);

    await request(app).post('/api/v1/adherence').set(auth(token)).send({ reminderId: r._id });

    expect((await Reminder.findById(r._id)).snoozedUntil).toBeUndefined();
  });

  test('409 when the current dose is already taken', async () => {
    const { user, token } = await db.makeUser();
    const r = await make(user);
    await request(app).post('/api/v1/adherence').set(auth(token)).send({ reminderId: r._id });

    const res = await snooze(token, r._id, 10);

    expect(res.status).toBe(409);
    expect((await Reminder.findById(r._id)).snoozedUntil).toBeUndefined();
  });
});
