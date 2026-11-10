const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const Reminder = require('../models/Reminder');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');

beforeAll(async () => {
  await db.connect();
  await AdherenceLog.init(); // build the unique (reminder, scheduledFor) index
}, 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());

const auth = (token) => ({ Authorization: `Bearer ${token}` });

// A medicine plus a reminder that has already fired (lastTriggered set).
const setup = async (user, { inventory = { totalQuantity: 30, currentQuantity: 20, alertThreshold: 5 }, fired = true } = {}) => {
  const medicine = await Medicine.create({
    user: user._id, name: 'Metformin', dosage: '500 mg', type: 'tablet', inventory
  });
  const reminder = await Reminder.create({
    user: user._id, medicine: medicine._id, title: 'Morning', time: '08:00 AM',
    lastTriggered: fired ? new Date() : undefined
  });
  return { medicine, reminder };
};

const take = (token, reminderId) =>
  request(app).post('/api/v1/adherence').set(auth(token)).send({ reminderId });

const stock = async (medicine) => (await Medicine.findById(medicine._id)).inventory.currentQuantity;

describe('POST /api/v1/adherence', () => {
  test('records a taken dose and decrements stock', async () => {
    const { user, token } = await db.makeUser();
    const { medicine, reminder } = await setup(user);

    const res = await take(token, reminder._id);

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('taken');
    expect(await AdherenceLog.countDocuments({ reminder: reminder._id, status: 'taken' })).toBe(1);
    expect(await stock(medicine)).toBe(19);
  });

  test('is idempotent: a second tap changes nothing', async () => {
    const { user, token } = await db.makeUser();
    const { medicine, reminder } = await setup(user);

    await take(token, reminder._id);
    const again = await take(token, reminder._id);

    expect(again.status).toBe(200);
    expect(await AdherenceLog.countDocuments({ reminder: reminder._id })).toBe(1);
    expect(await stock(medicine)).toBe(19);
  });

  test('flips an auto-missed log to taken and decrements once', async () => {
    const { user, token } = await db.makeUser();
    const { medicine, reminder } = await setup(user);
    await AdherenceLog.create({
      user: user._id, reminder: reminder._id, scheduledFor: reminder.lastTriggered,
      date: reminder.lastTriggered, status: 'missed'
    });

    const res = await take(token, reminder._id);

    expect(res.status).toBe(200);
    const logs = await AdherenceLog.find({ reminder: reminder._id });
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe('taken');
    expect(await stock(medicine)).toBe(19);
  });

  test('409 when the reminder has never fired', async () => {
    const { user, token } = await db.makeUser();
    const { reminder } = await setup(user, { fired: false });
    const res = await take(token, reminder._id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Nothing to confirm yet');
  });

  test("404 for another user's reminder", async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const { reminder } = await setup(a.user);
    expect((await take(b.token, reminder._id)).status).toBe(404);
  });

  test('flags low stock when the threshold is reached', async () => {
    const { user, token } = await db.makeUser();
    const { reminder } = await setup(user, { inventory: { totalQuantity: 30, currentQuantity: 6, alertThreshold: 5 } });
    const res = await take(token, reminder._id);
    expect(res.body.inventory).toEqual({ currentQuantity: 5, lowStock: true });
  });

  test('never drops stock below zero, and untracked stock is not flagged', async () => {
    const { user, token } = await db.makeUser();
    const empty = await setup(user, { inventory: { totalQuantity: 30, currentQuantity: 0, alertThreshold: 5 } });
    const res = await take(token, empty.reminder._id);
    expect(res.status).toBe(200);
    expect(await stock(empty.medicine)).toBe(0);

    const untracked = await setup(user, { inventory: { totalQuantity: 0, currentQuantity: 0, alertThreshold: 5 } });
    const res2 = await take(token, untracked.reminder._id);
    expect(res2.body.inventory.lowStock).toBe(false);
  });
});

describe('POST /api/v1/adherence edge cases', () => {
  test('400 when reminderId is missing', async () => {
    const { token } = await db.makeUser();
    const res = await request(app).post('/api/v1/adherence').set(auth(token)).send({});
    expect(res.status).toBe(400);
  });

  test('409 for a firing older than 48 hours', async () => {
    const { user, token } = await db.makeUser();
    const { reminder } = await setup(user);
    await Reminder.updateOne({ _id: reminder._id }, { lastTriggered: new Date(Date.now() - 49 * 3600 * 1000) });
    const res = await take(token, reminder._id);
    expect(res.status).toBe(409);
    expect(await AdherenceLog.countDocuments({ reminder: reminder._id })).toBe(0);
  });
});

describe('GET /api/v1/adherence/today', () => {
  test('pending after firing, taken after confirming, upcoming if never fired', async () => {
    const { user, token } = await db.makeUser();
    const fired = await setup(user);
    const notFired = await setup(user, { fired: false });

    const statusOf = async (id) => {
      const res = await request(app).get('/api/v1/adherence/today').set(auth(token));
      expect(res.status).toBe(200);
      return res.body.data.find(r => String(r.reminderId) === String(id))?.status;
    };

    expect(await statusOf(fired.reminder._id)).toBe('pending');
    expect(await statusOf(notFired.reminder._id)).toBe('upcoming');

    await take(token, fired.reminder._id);
    expect(await statusOf(fired.reminder._id)).toBe('taken');
  });

  test('does not list inactive reminders or other users\' reminders', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const { reminder } = await setup(a.user);
    await Reminder.findByIdAndUpdate(reminder._id, { status: 'inactive' });
    await setup(b.user);

    const res = await request(app).get('/api/v1/adherence/today').set(auth(a.token));
    expect(res.body.data).toEqual([]);
  });

  test('hides weekly reminders that do not run today, shows daily ones', async () => {
    const { user, token } = await db.makeUser();
    const medicine = await Medicine.create({ user: user._id, name: 'X', dosage: '1 mg', type: 'tablet' });
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    const weekly = await Reminder.create({
      user: user._id, medicine: medicine._id, title: 'Weekly', time: '08:00 AM',
      frequency: 'weekly', createdAt: threeDaysAgo
    });
    const daily = await Reminder.create({
      user: user._id, medicine: medicine._id, title: 'Daily', time: '08:00 AM', frequency: 'daily'
    });

    const res = await request(app).get('/api/v1/adherence/today').set(auth(token));
    const ids = res.body.data.map(r => String(r.reminderId));
    expect(ids).toContain(String(daily._id));
    expect(ids).not.toContain(String(weekly._id));
  });
});
