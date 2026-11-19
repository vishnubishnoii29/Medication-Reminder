const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');

beforeAll(db.connect, 120000);
afterAll(db.disconnect);

describe('account export and deletion', () => {
  test('share the credential limiter, so a stolen token cannot hammer them', async () => {
    const { token } = await db.makeUser();
    const get = () => request(app).get('/api/v1/auth/export').set({ Authorization: `Bearer ${token}` });

    const first = await get();
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('20'); // the credential limiter, not the general 1000

    for (let i = 1; i < 20; i++) await get();
    expect((await get()).status).toBe(429);
  });
});
