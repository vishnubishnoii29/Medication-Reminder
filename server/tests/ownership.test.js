const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');
const Reminder = require('../models/Reminder');
const Medicine = require('../models/Medicine');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());
beforeEach(() => db.clear());

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const med = (user, extra = {}) =>
  Medicine.create({ user: user._id, name: 'Aspirin', dosage: '75 mg', type: 'tablet', ...extra });

describe('reminder ownership and validation', () => {
  test('update ignores a client-supplied user field', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const m = await med(a.user);
    const r = await Reminder.create({ user: a.user._id, medicine: m._id, title: 'Morning', time: '08:00 AM' });

    const res = await request(app).put(`/api/v1/reminders/${r._id}`)
      .set(auth(a.token)).send({ title: 'Renamed', user: b.user._id });

    expect(res.status).toBe(200);
    const after = await Reminder.findById(r._id);
    expect(String(after.user)).toBe(String(a.user._id));
    expect(after.title).toBe('Renamed');
  });

  test('cannot create a reminder for another user\'s medicine', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const bMed = await med(b.user);

    const res = await request(app).post('/api/v1/reminders')
      .set(auth(a.token)).send({ medicine: bMed._id, title: 'Sneaky', time: '08:00 AM' });

    expect([400, 404]).toContain(res.status);
    expect(await Reminder.countDocuments({ user: a.user._id })).toBe(0);
  });

  test.each(['8am', '25:00 PM', '13:00 PM', '08:60 AM', ''])('rejects malformed time %p', async (time) => {
    const a = await db.makeUser();
    const m = await med(a.user);
    const res = await request(app).post('/api/v1/reminders')
      .set(auth(a.token)).send({ medicine: m._id, title: 'Bad', time });
    expect(res.status).toBe(400);
  });

  test('accepts a well-formed time', async () => {
    const a = await db.makeUser();
    const m = await med(a.user);
    const res = await request(app).post('/api/v1/reminders')
      .set(auth(a.token)).send({ medicine: m._id, title: 'Good', time: '08:05 PM' });
    expect(res.status).toBe(201);
  });
});

describe('medicine ownership', () => {
  test('another user cannot read, update or delete it', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    const m = await med(a.user);

    expect((await request(app).get(`/api/v1/medicines/${m._id}`).set(auth(b.token))).status).toBe(404);
    expect((await request(app).put(`/api/v1/medicines/${m._id}`).set(auth(b.token)).send({ name: 'x' })).status).toBe(404);
    expect((await request(app).delete(`/api/v1/medicines/${m._id}`).set(auth(b.token))).status).toBe(404);
  });

  test('create/update drop unknown fields and ignore user', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();

    const created = await request(app).post('/api/v1/medicines').set(auth(a.token))
      .send({ name: 'Metformin', dosage: '500 mg', type: 'tablet', user: b.user._id, isAdmin: true });
    expect(created.status).toBe(201);
    expect(String(created.body.data.user)).toBe(String(a.user._id));
    expect(created.body.data.isAdmin).toBeUndefined();

    const updated = await request(app).put(`/api/v1/medicines/${created.body.data._id}`)
      .set(auth(a.token)).send({ notes: 'with water', user: b.user._id });
    expect(updated.status).toBe(200);
    expect(String((await Medicine.findById(created.body.data._id)).user)).toBe(String(a.user._id));
  });
});
