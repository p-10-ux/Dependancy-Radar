import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';

let api, reset, close;
before(async () => ({ api, reset, close } = await startTestServer()));
beforeEach(() => reset());
after(() => close());

const createProject = (body) => api('POST', '/api/projects', body);

describe('health', () => {
  test('reports the database as up', async () => {
    const res = await api('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.database.status, 'up');
  });

  test('unknown API routes return a JSON 404', async () => {
    const res = await api('GET', '/api/nope');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });

  test('sets security headers', async () => {
    const res = await api('GET', '/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('content-security-policy'));
    assert.equal(res.headers.get('x-powered-by'), null);
  });
});

describe('POST /api/projects', () => {
  test('creates a project with defaults and a Location header', async () => {
    const res = await createProject({ name: '  Storefront  ' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), `/api/projects/${res.body.data.id}`);
    assert.deepEqual(
      { ...res.body.data, id: undefined, createdAt: undefined, updatedAt: undefined },
      { id: undefined, name: 'Storefront', description: '', ecosystem: 'npm', dependencyCount: 0, createdAt: undefined, updatedAt: undefined },
    );
  });

  test('rejects a missing name, unknown fields and bad ecosystems', async () => {
    const res = await createProject({ description: 'x', ecosystem: 'pypi', owner: 'me' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['ecosystem', 'name', 'owner']);
  });

  test('rejects blank and over-long names', async () => {
    assert.equal((await createProject({ name: '   ' })).status, 400);
    assert.equal((await createProject({ name: 'x'.repeat(101) })).status, 400);
    assert.equal((await createProject({ name: 42 })).status, 400);
  });

  test('rejects non-object bodies and malformed JSON', async () => {
    assert.equal((await createProject([])).body.error.code, 'INVALID_BODY');
    assert.equal((await createProject('{"name": ')).body.error.code, 'INVALID_JSON');
  });

  test('project names are unique, ignoring case', async () => {
    await createProject({ name: 'Orders API' });
    const res = await createProject({ name: 'orders api' });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'PROJECT_NAME_TAKEN');
  });
});

describe('GET /api/projects', () => {
  test('lists projects newest first with dependency counts and paging meta', async () => {
    const a = (await createProject({ name: 'Alpha' })).body.data;
    await createProject({ name: 'Beta' });
    await api('POST', `/api/projects/${a.id}/dependencies`, [
      { name: 'react', versionSpec: '^19.1.0' },
      { name: 'axios', versionSpec: '^1.8.0' },
    ]);

    const res = await api('GET', '/api/projects');
    assert.equal(res.status, 200);
    // Alpha got new dependencies most recently, so the touch trigger moves it to the top.
    assert.deepEqual(res.body.data.map((p) => [p.name, p.dependencyCount]), [['Alpha', 2], ['Beta', 0]]);
    assert.deepEqual(res.body.meta, { page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  test('paginates', async () => {
    for (const name of ['One', 'Two', 'Three']) await createProject({ name });
    const res = await api('GET', '/api/projects?page=2&limit=2');
    assert.equal(res.body.data.length, 1);
    assert.deepEqual(res.body.meta, { page: 2, limit: 2, total: 3, totalPages: 2 });
  });

  test('searches name and description; LIKE wildcards are matched literally', async () => {
    await createProject({ name: 'Billing', description: 'handles 100% of invoices' });
    await createProject({ name: 'Search_Service' });
    await createProject({ name: 'SearchXService' });

    const byDesc = await api('GET', '/api/projects?search=invoice');
    assert.deepEqual(byDesc.body.data.map((p) => p.name), ['Billing']);

    const underscore = await api('GET', '/api/projects?search=search_');
    assert.deepEqual(underscore.body.data.map((p) => p.name), ['Search_Service']);

    const percent = await api('GET', '/api/projects?search=%25');
    assert.deepEqual(percent.body.data.map((p) => p.name), ['Billing']);
  });

  test('rejects bad paging params', async () => {
    const res = await api('GET', '/api/projects?page=0&limit=500');
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['limit', 'page']);
  });
});

describe('GET /api/projects/:id', () => {
  test('returns the project with its dependencies (prod first, then dev)', async () => {
    const p = (await createProject({ name: 'Web' })).body.data;
    await api('POST', `/api/projects/${p.id}/dependencies`, [
      { name: 'vite', versionSpec: '^6.0.0', depType: 'dev' },
      { name: 'react', versionSpec: '^19.1.0' },
      { name: 'axios', versionSpec: '^1.8.0' },
    ]);
    const res = await api('GET', `/api/projects/${p.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.dependencyCount, 3);
    assert.deepEqual(res.body.data.dependencies.map((d) => d.name), ['axios', 'react', 'vite']);
  });

  test('404 for a missing project, 400 for a malformed id', async () => {
    assert.equal((await api('GET', '/api/projects/999')).status, 404);
    for (const bad of ['abc', '0', '-1', '1.5', '99999999999999999999']) {
      const res = await api('GET', `/api/projects/${bad}`);
      assert.equal(res.status, 400, `id=${bad}`);
      assert.equal(res.body.error.code, 'INVALID_ID');
    }
  });
});

describe('PATCH /api/projects/:id', () => {
  test('updates only the given fields', async () => {
    const p = (await createProject({ name: 'Old', description: 'keep me' })).body.data;
    const res = await api('PATCH', `/api/projects/${p.id}`, { name: 'New' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.name, 'New');
    assert.equal(res.body.data.description, 'keep me');
    assert.ok(new Date(res.body.data.updatedAt) > new Date(p.updatedAt));
  });

  test('rejects empty updates, blank names and renames onto an existing name', async () => {
    const p = (await createProject({ name: 'A' })).body.data;
    await createProject({ name: 'B' });
    assert.equal((await api('PATCH', `/api/projects/${p.id}`, {})).body.error.code, 'EMPTY_UPDATE');
    assert.equal((await api('PATCH', `/api/projects/${p.id}`, { name: '' })).status, 400);
    assert.equal((await api('PATCH', `/api/projects/${p.id}`, { name: 'b' })).status, 409);
  });

  test('404 for a missing project', async () => {
    assert.equal((await api('PATCH', '/api/projects/999', { name: 'x' })).status, 404);
  });
});

describe('DELETE /api/projects/:id', () => {
  test('deletes the project and cascades to its dependencies', async () => {
    const p = (await createProject({ name: 'Doomed' })).body.data;
    const dep = (await api('POST', `/api/projects/${p.id}/dependencies`, { name: 'react', versionSpec: '19.1.0' })).body.data;

    assert.equal((await api('DELETE', `/api/projects/${p.id}`)).status, 204);
    assert.equal((await api('GET', `/api/projects/${p.id}`)).status, 404);
    assert.equal((await api('GET', `/api/dependencies/${dep.id}`)).status, 404);
    assert.equal((await api('DELETE', `/api/projects/${p.id}`)).status, 404);
  });
});
