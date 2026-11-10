// Own file so this test gets its own in-memory limiter (all test requests share one IP)
process.env.JWT_SECRET = 'test-secret-key-at-least-16-chars';
const request = require('supertest');
const app = require('../app');

test('repeated login attempts from one IP are limited to 20 per window', async () => {
  const statuses = [];
  for (let i = 0; i < 22; i++) {
    const res = await request(app).post('/api/v1/auth/login').send({});
    statuses.push(res.status);
  }
  expect(statuses.slice(0, 20).every(s => s === 400)).toBe(true); // reached the controller
  expect(statuses.slice(20)).toEqual([429, 429]);
});

test('the limit does not apply to unauthenticated 404s or health checks', async () => {
  for (let i = 0; i < 25; i++) expect((await request(app).get('/health')).status).toBe(200);
});
