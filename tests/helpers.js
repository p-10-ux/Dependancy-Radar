import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { config } from '../server/config/env.js';
import { runMigrations } from '../server/db/migrate.js';
import { closePool, query } from '../server/db/pool.js';

if (!config.isTest) {
  throw new Error('Tests must run with NODE_ENV=test (use `npm test`) so they never touch the main database.');
}

/** Boot the app on a random port against the test database. */
export async function startTestServer() {
  await runMigrations({ log: () => {} });
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  /** Call the API. Returns { status, body, headers }. `body` may be an object or a raw string. */
  async function api(method, path, body) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(baseUrl + path, init);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  return {
    api,
    baseUrl,
    reset: () => query('TRUNCATE projects, dependencies, package_versions, scans, findings RESTART IDENTITY CASCADE'),
    async close() {
      server.closeAllConnections();
      server.close();
      await closePool();
    },
  };
}
