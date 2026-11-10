const request = require('supertest');
const db = require('./helpers/db');
const app = require('../app');

beforeAll(() => db.connect(), 120000);
afterAll(() => db.disconnect());

test('makeUser returns a token accepted by the API', async () => {
  const { user, token } = await db.makeUser();
  const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  expect(res.body.data.email).toBe(user.email);
});
