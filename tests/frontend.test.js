import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';

let close, baseUrl;
before(async () => ({ close, baseUrl } = await startTestServer()));
after(() => close());

describe('static frontend', () => {
  for (const [path, script] of [['/', '/js/projects.js'], ['/project.html', '/js/project.js'], ['/demo.html', '/demo.js'], ['/scan.html', '/js/scan-text.js'], ['/dashboard.html', '/js/dashboard.js']]) {
    test(`${path} is served and loads its script from a file (no inline JS)`, async () => {
      const res = await fetch(baseUrl + path);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes(`src="${script}`), `expected ${script}`);
      assert.doesNotMatch(html, /<script>(?!<\/script>)|onclick=/i);
    });
  }

  test('shared assets are served with the right types', async () => {
    for (const [path, type] of [['/css/styles.css', 'text/css'], ['/js/api.js', 'javascript'], ['/js/ui.js', 'javascript']]) {
      const res = await fetch(baseUrl + path);
      assert.equal(res.status, 200, path);
      assert.match(res.headers.get('content-type'), new RegExp(type));
    }
  });
});
