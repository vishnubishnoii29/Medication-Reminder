const db = require('./helpers/db');
const Reminder = require('../models/Reminder');
const Medicine = require('../models/Medicine');
const AdherenceLog = require('../models/AdherenceLog');
const { markMissed } = require('../services/missedDoseService');

beforeAll(async () => {
  await db.connect();
  await AdherenceLog.init();
}, 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());

const NOW = new Date('2026-11-12T12:00:00Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60000);

const fired = async (user, minutes, over = {}) => {
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  return Reminder.create({
    user: user._id, medicine: medicine._id, title: 'Morning', time: '08:00 AM',
    lastTriggered: minutesAgo(minutes), ...over
  });
};

describe('markMissed', () => {
  test('logs one missed dose after the grace period, and only once', async () => {
    const { user } = await db.makeUser();
    const r = await fired(user, 61);

    expect(await markMissed(NOW)).toBe(1);
    expect(await markMissed(NOW)).toBe(0);

    const logs = await AdherenceLog.find({ reminder: r._id });
    expect(logs).toHaveLength(1);
    expect(logs[0].status).toBe('missed');
    expect(logs[0].scheduledFor.getTime()).toBe(r.lastTriggered.getTime());
    expect(String(logs[0].user)).toBe(String(user._id));
  });

  test('waits out the grace period', async () => {
    const { user } = await db.makeUser();
    await fired(user, 30);
    expect(await markMissed(NOW)).toBe(0);
    expect(await markMissed(NOW, 20)).toBe(1); // custom grace
  });

  test('does not touch a dose that was already taken', async () => {
    const { user } = await db.makeUser();
    const r = await fired(user, 90);
    await AdherenceLog.create({
      user: user._id, reminder: r._id, scheduledFor: r.lastTriggered, date: r.lastTriggered,
      status: 'taken', takenAt: minutesAgo(80)
    });

    expect(await markMissed(NOW)).toBe(0);
    expect((await AdherenceLog.findOne({ reminder: r._id })).status).toBe('taken');
  });

  test('ignores inactive reminders and reminders that never fired', async () => {
    const { user } = await db.makeUser();
    await fired(user, 90, { status: 'inactive' });
    await fired(user, 90, { lastTriggered: undefined });
    expect(await markMissed(NOW)).toBe(0);
  });

  test('ignores firings older than 48 hours (no retroactive noise)', async () => {
    const { user } = await db.makeUser();
    await fired(user, 49 * 60);
    expect(await markMissed(NOW)).toBe(0);
  });
});
