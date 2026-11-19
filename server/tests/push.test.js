jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }));

const request = require('supertest');
const webpush = require('web-push');
const db = require('./helpers/db');
const app = require('../app');
const PushDevice = require('../models/PushDevice');
const pushService = require('../services/pushService');
const { shouldPush } = require('../services/notificationPolicy');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());
beforeEach(async () => {
  await db.clear();
  jest.clearAllMocks();
  webpush.sendNotification.mockResolvedValue({});
  process.env.VAPID_PUBLIC_KEY = 'test-public-key';
  process.env.VAPID_PRIVATE_KEY = 'test-private-key';
});

const auth = (t) => ({ Authorization: `Bearer ${t}` });
const sub = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc') => ({ endpoint, keys: { p256dh: 'p256', auth: 'authsecret' } });
const subscribe = (token, subscription) =>
  request(app).post('/api/v1/push/subscribe').set(auth(token)).send({ subscription });

describe('GET /api/v1/push/public-key', () => {
  test('reports the key when configured', async () => {
    const { token } = await db.makeUser();
    const res = await request(app).get('/api/v1/push/public-key').set(auth(token));
    expect(res.body.data).toEqual({ enabled: true, publicKey: 'test-public-key' });
  });

  test('reports disabled when keys are not set', async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    const { token } = await db.makeUser();
    const res = await request(app).get('/api/v1/push/public-key').set(auth(token));
    expect(res.body.data).toEqual({ enabled: false });
  });
});

describe('subscribe / unsubscribe', () => {
  test('stores a subscription for the caller, once per endpoint', async () => {
    const { user, token } = await db.makeUser();
    expect((await subscribe(token, sub())).status).toBe(201);
    expect((await subscribe(token, sub())).status).toBe(201);
    const docs = await PushDevice.find({});
    expect(docs).toHaveLength(1);
    expect(String(docs[0].user)).toBe(String(user._id));
  });

  test('an endpoint re-registered by another account moves to that account', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await subscribe(a.token, sub());
    await subscribe(b.token, sub());
    const docs = await PushDevice.find({});
    expect(docs).toHaveLength(1);
    expect(String(docs[0].user)).toBe(String(b.user._id));
  });

  test.each([[{}], [{ endpoint: 'https://x' }], [{ endpoint: 'https://x', keys: { p256dh: 'a' } }]])(
    'rejects malformed subscription %p', async (bad) => {
      const { token } = await db.makeUser();
      expect((await subscribe(token, bad)).status).toBe(400);
    });

  test('503 when push is not configured', async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    const { token } = await db.makeUser();
    expect((await subscribe(token, sub())).status).toBe(503);
  });

  test('unsubscribe removes only the caller\'s own endpoint', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await subscribe(a.token, sub('https://fcm.googleapis.com/fcm/send/a'));
    await subscribe(b.token, sub('https://fcm.googleapis.com/fcm/send/b'));

    const res = await request(app).post('/api/v1/push/unsubscribe').set(auth(a.token))
      .send({ endpoint: 'https://fcm.googleapis.com/fcm/send/b' });
    expect(res.status).toBe(204);
    expect(await PushDevice.countDocuments({})).toBe(2); // b's endpoint untouched

    await request(app).post('/api/v1/push/unsubscribe').set(auth(a.token)).send({ endpoint: 'https://fcm.googleapis.com/fcm/send/a' });
    expect(await PushDevice.countDocuments({})).toBe(1);
  });
});

describe('pushService.sendToUser', () => {
  const seed = async (user, endpoints) => {
    for (const e of endpoints) await PushDevice.create({ user: user._id, ...sub(e) });
  };

  test('delivers the payload to every subscription of the user only', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await seed(a.user, ['https://fcm.googleapis.com/fcm/send/1', 'https://fcm.googleapis.com/fcm/send/2']);
    await seed(b.user, ['https://fcm.googleapis.com/fcm/send/3']);

    const sent = await pushService.sendToUser(a.user._id, { title: 'T', body: 'B' });

    expect(sent).toBe(2);
    expect(webpush.sendNotification).toHaveBeenCalledTimes(2);
    const [subscription, body] = webpush.sendNotification.mock.calls[0];
    expect(subscription.keys).toEqual({ p256dh: 'p256', auth: 'authsecret' });
    expect(JSON.parse(body)).toEqual({ title: 'T', body: 'B' });
  });

  test('deletes subscriptions the push service reports as gone, and keeps the rest', async () => {
    const a = await db.makeUser();
    await seed(a.user, ['https://fcm.googleapis.com/fcm/send/gone', 'https://fcm.googleapis.com/fcm/send/ok']);
    webpush.sendNotification.mockImplementation(async (s) => {
      if (s.endpoint.endsWith('/gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      return {};
    });

    expect(await pushService.sendToUser(a.user._id, { title: 'T' })).toBe(1);
    const left = await PushDevice.find({});
    expect(left.map(d => d.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/ok']);
  });

  test('keeps a subscription after a transient failure and never throws', async () => {
    const a = await db.makeUser();
    await seed(a.user, ['https://fcm.googleapis.com/fcm/send/1']);
    webpush.sendNotification.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }));

    await expect(pushService.sendToUser(a.user._id, { title: 'T' })).resolves.toBe(0);
    expect(await PushDevice.countDocuments({})).toBe(1);
  });

  test('does nothing when VAPID keys are not set', async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    const a = await db.makeUser();
    await seed(a.user, ['https://fcm.googleapis.com/fcm/send/1']);
    expect(await pushService.sendToUser(a.user._id, { title: 'T' })).toBe(0);
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
});

describe('shouldPush', () => {
  test('respects the user\'s push setting, defaulting to on', () => {
    expect(shouldPush({ settings: { notifications: { push: false } } })).toBe(false);
    expect(shouldPush({ settings: { notifications: { push: true } } })).toBe(true);
    expect(shouldPush({ settings: {} })).toBe(true);
  });
});

describe('account deletion', () => {
  test('removes the user\'s push subscriptions too', async () => {
    const a = await db.makeUser();
    const b = await db.makeUser();
    await subscribe(a.token, sub('https://fcm.googleapis.com/fcm/send/a'));
    await subscribe(b.token, sub('https://fcm.googleapis.com/fcm/send/b'));

    await request(app).delete('/api/v1/auth/me').set(auth(a.token)).send({ password: 'password123' });

    const left = await PushDevice.find({});
    expect(left.map(d => d.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/b']);
  });
});
