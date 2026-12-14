import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';
import { config } from '../server/config/env.js';
import { ensureAdminUser } from '../server/lib/admin.js';

let api, baseUrl, reset, close;
before(async () => ({ api, baseUrl, reset, close } = await startTestServer({ auth: false })));
after(() => close());
beforeEach(() => reset());

function extractCookie(headers) {
  const setCookie = headers.get('set-cookie');
  if (!setCookie) return '';
  return setCookie.split(';')[0];
}

async function apiWithCookie(method, path, body, cookie) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(baseUrl + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

describe('auth', () => {
  test('signup creates user with role "user", sets session cookie, and /me returns user', async () => {
    const res = await api('POST', '/api/auth/signup', {
      name: 'Ada Lovelace',
      email: 'Ada@Example.com',
      password: 'correct-horse-battery',
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.data.user.name, 'Ada Lovelace');
    assert.equal(res.body.data.user.email, 'ada@example.com');
    assert.equal(res.body.data.user.role, 'user');
    assert.equal(res.body.data.user.password_hash, undefined);

    const cookie = extractCookie(res.headers);
    assert.match(cookie, /^dr_session=/);
    assert.match(res.headers.get('set-cookie'), /HttpOnly/i);

    const me = await apiWithCookie('GET', '/api/auth/me', undefined, cookie);
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, 'ada@example.com');
    assert.equal(me.body.data.user.role, 'user');
  });

  test('signup rejects duplicate email (case-insensitive) and weak passwords', async () => {
    await api('POST', '/api/auth/signup', {
      name: 'Ada',
      email: 'ada@example.com',
      password: 'password123',
    });

    const dup = await api('POST', '/api/auth/signup', {
      name: 'Ada 2',
      email: 'ADA@example.com',
      password: 'password123',
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'EMAIL_TAKEN');
    assert.ok(dup.body.error.fields.email);

    const weak = await api('POST', '/api/auth/signup', {
      name: 'Bob',
      email: 'bob@example.com',
      password: 'short',
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error.code, 'VALIDATION_ERROR');
    assert.ok(weak.body.error.fields.password);
  });

  test('login, wrong password, and logout flow', async () => {
    await api('POST', '/api/auth/signup', {
      name: 'Grace Hopper',
      email: 'grace@example.com',
      password: 'compiler-1952',
    });

    const bad = await api('POST', '/api/auth/login', {
      email: 'grace@example.com',
      password: 'wrong-password',
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'INVALID_CREDENTIALS');

    const ok = await api('POST', '/api/auth/login', {
      email: 'GRACE@example.com',
      password: 'compiler-1952',
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.user.name, 'Grace Hopper');
    const cookie = extractCookie(ok.headers);
    assert.match(cookie, /^dr_session=/);

    const out = await apiWithCookie('POST', '/api/auth/logout', undefined, cookie);
    assert.equal(out.status, 204);

    const meAfter = await apiWithCookie('GET', '/api/auth/me', undefined, cookie);
    assert.equal(meAfter.status, 200);
    assert.equal(meAfter.body.data.user, null);
  });

  test('ensureAdminUser creates an admin user once and allows admin login', async () => {
    const admin = await ensureAdminUser();
    assert.ok(admin);
    assert.equal(admin.role, 'admin');
    assert.equal(admin.email, config.admin.email);

    // Calling again is a no-op
    assert.equal(await ensureAdminUser(), null);

    const login = await api('POST', '/api/auth/login', {
      email: config.admin.email,
      password: config.admin.password,
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.data.user.role, 'admin');
  });

  test('protected API routes reject unauthenticated requests with 401', async () => {
    assert.equal((await api('GET', '/api/health')).status, 200);
    for (const [method, path] of [
      ['GET', '/api/projects'],
      ['POST', '/api/projects'],
      ['GET', '/api/dashboard'],
      ['GET', '/api/scans/rules'],
      ['POST', '/api/scans/text'],
    ]) {
      const res = await api(method, path);
      assert.equal(res.status, 401, `${method} ${path}`);
      assert.equal(res.body.error.code, 'UNAUTHENTICATED');
    }
  });

  test('/me returns null when unauthenticated', async () => {
    const res = await api('GET', '/api/auth/me');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.user, null);
  });
});
