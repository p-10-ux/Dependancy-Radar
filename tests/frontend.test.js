import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';

let api, baseUrl, reset, close;
before(async () => ({ api, baseUrl, reset, close } = await startTestServer({ auth: false })));
beforeEach(() => reset());
after(() => close());

describe('static frontend', () => {
  test('/ serves the login/signup landing page with no inline JS', async () => {
    const res = await fetch(baseUrl + '/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('src="/js/auth.js"'), 'expected /js/auth.js');
    assert.doesNotMatch(html, /<script>(?!<\/script>)|onclick=/i);
  });

  test('protected pages redirect unauthenticated visitors to /', async () => {
    for (const path of ['/projects.html', '/project.html', '/scan.html', '/dashboard.html']) {
      const res = await fetch(baseUrl + path, { redirect: 'manual' });
      assert.equal(res.status, 302, path);
      assert.ok(res.headers.get('location').startsWith('/?next='), path);
    }
  });

  test('removed API demo page returns 404', async () => {
    const res = await fetch(baseUrl + '/demo.html');
    assert.equal(res.status, 404);
  });

  test('authenticated visitors can load protected pages and / redirects to /projects.html', async () => {
    const signup = await api('POST', '/api/auth/signup', {
      name: 'Ada',
      email: 'ada@example.com',
      password: 'password123',
    });
    const cookie = signup.headers.get('set-cookie').split(';')[0];

    const rootRes = await fetch(baseUrl + '/', { headers: { cookie }, redirect: 'manual' });
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.get('location'), '/projects.html');

    for (const [path, script] of [['/projects.html', '/js/projects.js'], ['/project.html', '/js/project.js'], ['/scan.html', '/js/scan-text.js'], ['/dashboard.html', '/js/dashboard.js']]) {
      const res = await fetch(baseUrl + path, { headers: { cookie }, redirect: 'manual' });
      assert.equal(res.status, 200, path);
      const html = await res.text();
      assert.ok(html.includes(`src="${script}`), `expected ${script}`);
      assert.doesNotMatch(html, /<script>(?!<\/script>)|onclick=/i);
    }
  });

  test('shared assets are served with the right types', async () => {
    for (const [path, type] of [['/css/styles.css', 'text/css'], ['/js/api.js', 'javascript'], ['/js/ui.js', 'javascript']]) {
      const res = await fetch(baseUrl + path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type'), new RegExp(type));
    }
  });
});
