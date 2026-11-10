import test from 'node:test';
import assert from 'node:assert/strict';
import { ping } from '../src/ping.js';

const answer = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('healthy server: one attempt, reports the database state', async () => {
  const r = await ping('https://x.example/', { fetchFn: answer(200, { status: 'ok', db: 'connected' }) });
  assert.deepEqual(r, { ok: true, status: 200, db: 'connected', attempts: 1 });
});

test('asks for /health without doubling slashes', async () => {
  let asked;
  await ping('https://x.example///', { fetchFn: async (u) => { asked = u; return answer(200, { status: 'ok' })(); } });
  assert.equal(asked, 'https://x.example/health');
});

test('retries once when the first request fails (a sleeping instance), then succeeds', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; if (calls === 1) throw new Error('timeout'); return answer(200, { status: 'ok', db: 'connected' })(); };
  const r = await ping('https://x.example', { fetchFn });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
});

test('gives up after two failures and says why', async () => {
  const r = await ping('https://x.example', { fetchFn: async () => { throw new Error('boom'); } });
  assert.equal(r.ok, false);
  assert.equal(r.attempts, 2);
  assert.equal(r.error, 'boom');
});

test('a non-ok or unexpected answer is a failure', async () => {
  assert.equal((await ping('https://x.example', { fetchFn: answer(503, {}) })).ok, false);
  assert.equal((await ping('https://x.example', { fetchFn: answer(200, { hello: 'world' }) })).ok, false);
});

test('a missing SERVER_URL is reported, not thrown', async () => {
  assert.deepEqual(await ping(undefined), { ok: false, attempts: 0, error: 'SERVER_URL is not set' });
});
