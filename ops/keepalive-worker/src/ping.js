// Pure and dependency-free so it can be tested in Node without the Workers runtime.

/**
 * Ask the server's /health endpoint if it is awake and healthy. Retries once, because the first
 * request to a sleeping Render instance often times out while the instance boots.
 *
 * @returns {{ok: boolean, status?: number, db?: string, attempts: number, error?: string}}
 */
export async function ping(serverUrl, { fetchFn = fetch, timeoutMs = 25000, attempts = 2 } = {}) {
  if (!serverUrl) return { ok: false, attempts: 0, error: 'SERVER_URL is not set' };
  const url = `${serverUrl.replace(/\/+$/, '')}/health`;

  let last = { ok: false, attempts: 0, error: 'no attempt made' };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'medimind-keepalive' } });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.status === 'ok') {
        return { ok: true, status: res.status, db: body.db, attempts: attempt };
      }
      last = { ok: false, status: res.status, db: body.db, attempts: attempt, error: `unexpected answer (${res.status})` };
    } catch (err) {
      last = { ok: false, attempts: attempt, error: String(err && err.message ? err.message : err) };
    }
  }
  return last;
}
