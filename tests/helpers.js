import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { config } from '../server/config/env.js';
import { runMigrations } from '../server/db/migrate.js';
import { closePool, query } from '../server/db/pool.js';

if (!config.isTest) {
  throw new Error('Tests must run with NODE_ENV=test (use `npm test`) so they never touch the main database.');
}

/** Boot the app on a random port against the test database. */
export async function startTestServer({ auth = true } = {}) {
  await runMigrations({ log: () => {} });
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let sessionCookie = '';

  async function rawApi(method, path, body, cookie = '') {
    const init = { method, headers: {} };
    if (cookie) init.headers.cookie = cookie;
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(baseUrl + path, init);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  /** Call the API (automatically sending the test session cookie when `auth: true`). */
  function api(method, path, body) {
    return rawApi(method, path, body, sessionCookie);
  }

  async function reset() {
    await query('TRUNCATE projects, dependencies, package_versions, scans, findings, users, sessions RESTART IDENTITY CASCADE');
    sessionCookie = '';
    if (auth) {
      const res = await rawApi('POST', '/api/auth/signup', {
        name: 'Test User',
        email: 'tester@example.com',
        password: 'test-password-123',
      });
      const setCookie = res.headers.get('set-cookie');
      sessionCookie = setCookie ? setCookie.split(';')[0] : '';
    }
  }

  return {
    api,
    unauthApi: (method, path, body) => rawApi(method, path, body),
    getCookie: () => sessionCookie,
    baseUrl,
    reset,
    async close() {
      server.closeAllConnections();
      server.close();
      await closePool();
    },
  };
}
