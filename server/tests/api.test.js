process.env.JWT_SECRET = 'test-secret-key-at-least-16-chars';
const request = require('supertest');
const app = require('../app');

describe('API smoke tests (no database needed)', () => {
  test('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test('GET /health reports the database state without failing when it is down', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(['connected', 'disconnected']).toContain(res.body.db);
  });

  test('protected routes reject unauthenticated requests', async () => {
    for (const path of ['/api/v1/analytics', '/api/v1/medicines', '/api/v1/reminders', '/api/v1/admin/stats']) {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
    }
  });

  test('login without credentials returns 400', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    expect(res.status).toBe(400);
  });

  test('unknown routes return 404', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
  });
});

describe('timezone helper', () => {
  const { formatTime, isValidTimezone } = require('../utils/timezone');
  test('formats time per timezone', () => {
    const d = new Date('2026-01-01T03:00:00Z');
    expect(formatTime(d, 'Asia/Kolkata')).toBe('08:30 AM');
    expect(formatTime(d, 'UTC')).toBe('03:00 AM');
  });
  test('validates IANA names', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('Mars/Base')).toBe(false);
  });
});
