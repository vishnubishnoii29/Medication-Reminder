const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const User = require('../models/User');
const Medicine = require('../models/Medicine');
const Reminder = require('../models/Reminder');
const AdherenceLog = require('../models/AdherenceLog');
const ChatSession = require('../models/ChatSession');

beforeAll(async () => {
  await db.connect();
  await AdherenceLog.init();
}, 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());

const auth = (t) => ({ Authorization: `Bearer ${t}` });

// One of everything for a user.
const seedData = async (user) => {
  const medicine = await Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet' });
  const reminder = await Reminder.create({
    user: user._id, medicine: medicine._id, title: 'Morning', time: '08:00 AM', lastTriggered: new Date()
  });
  await AdherenceLog.create({
    user: user._id, reminder: reminder._id, scheduledFor: reminder.lastTriggered, status: 'taken'
  });
  await ChatSession.create({ user: user._id, title: 'Hi', messages: [{ text: 'hello', sender: 'user' }] });
};
const counts = async (user) => ({
  medicines: await Medicine.countDocuments({ user: user._id }),
  reminders: await Reminder.countDocuments({ user: user._id }),
  logs: await AdherenceLog.countDocuments({ user: user._id }),
  chats: await ChatSession.countDocuments({ user: user._id })
});

describe('GET /api/v1/auth/export', () => {
  test('returns only the caller\'s data, without secrets, as a download', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await seedData(a.user);
    await seedData(b.user);
    await User.updateOne({ _id: a.user._id }, { passwordResetToken: 'secret-hash' });

    const res = await request(app).get('/api/v1/auth/export').set(auth(a.token));

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="medimind-export\.json"/);
    const body = JSON.parse(res.text);
    expect(body.user.email).toBe(a.user.email);
    expect(body.medicines).toHaveLength(1);
    expect(body.reminders).toHaveLength(1);
    expect(body.adherenceLogs).toHaveLength(1);
    expect(body.chatSessions).toHaveLength(1);
    expect(String(body.medicines[0].user)).toBe(String(a.user._id));
    expect(res.text).not.toMatch(/secret-hash|passwordResetToken|"password"/);
  });

  test('requires authentication', async () => {
    expect((await request(app).get('/api/v1/auth/export')).status).toBe(401);
  });
});

describe('DELETE /api/v1/auth/me', () => {
  const del = (token, body) => request(app).delete('/api/v1/auth/me').set(auth(token)).send(body);

  test('requires the password', async () => {
    const a = await db.makeUser();
    expect((await del(a.token, {})).status).toBe(400);
    expect(await User.countDocuments({ _id: a.user._id })).toBe(1);
  });

  test('a wrong password deletes nothing', async () => {
    const a = await db.makeUser();
    await seedData(a.user);

    const res = await del(a.token, { password: 'not-the-password' });

    expect(res.status).toBe(401);
    expect(await User.countDocuments({ _id: a.user._id })).toBe(1);
    expect(await counts(a.user)).toEqual({ medicines: 1, reminders: 1, logs: 1, chats: 1 });
  });

  test('removes the account and all its data, and nobody else\'s', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await seedData(a.user);
    await seedData(b.user);

    const res = await del(a.token, { password: 'password123' });

    expect(res.status).toBe(204);
    expect(await User.countDocuments({ _id: a.user._id })).toBe(0);
    expect(await counts(a.user)).toEqual({ medicines: 0, reminders: 0, logs: 0, chats: 0 });
    expect(await counts(b.user)).toEqual({ medicines: 1, reminders: 1, logs: 1, chats: 1 });
    expect((await request(app).get('/api/v1/auth/me').set(auth(a.token))).status).toBe(401);
  });
});
