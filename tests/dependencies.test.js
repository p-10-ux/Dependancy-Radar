import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';

let api, reset, close, project;
before(async () => ({ api, reset, close } = await startTestServer()));
beforeEach(async () => {
  await reset();
  project = (await api('POST', '/api/projects', { name: 'Shop' })).body.data;
});
after(() => close());

const addDeps = (body, projectId = project.id) => api('POST', `/api/projects/${projectId}/dependencies`, body);

describe('POST /api/projects/:id/dependencies', () => {
  test('adds a single dependency with defaults', async () => {
    const res = await addDeps({ name: 'express', versionSpec: '^5.1.0' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), `/api/dependencies/${res.body.data.id}`);
    assert.equal(res.body.data.projectId, project.id);
    assert.equal(res.body.data.depType, 'prod');
    assert.equal(res.body.data.notes, '');
  });

  test('adds a batch and returns an array in input order', async () => {
    const res = await addDeps([
      { name: 'react', versionSpec: '^19.1.0' },
      { name: '@types/node', versionSpec: '^22.0.0', depType: 'dev' },
      { name: 'axios', versionSpec: '>=1.8 <2', notes: 'HTTP client' },
    ]);
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.data.map((d) => d.name), ['react', '@types/node', 'axios']);
  });

  test('accepts common semver forms', async () => {
    const specs = ['19.1.0', '^19.1.0', '~5.1', '6.x', '*', '>=1.8.0 <2.0.0', '1.0.0 - 2.0.0', '^2.0.0-beta.1'];
    const res = await addDeps(specs.map((versionSpec, i) => ({ name: `pkg-${i}`, versionSpec })));
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  test('validates package names and versions, reporting errors per batch index', async () => {
    const res = await addDeps([
      { name: 'React', versionSpec: '^19.1.0' },
      { name: 'my package', versionSpec: '1.0.0' },
      { name: '.hidden', versionSpec: '1.0.0' },
      { name: 'ok', versionSpec: 'latest' },
      { name: 'ok2', versionSpec: '1.0.0', depType: 'peer' },
      { versionSpec: '1.0.0' },
    ]);
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.error.fields).sort(), [
      '[0].name', '[1].name', '[2].name', '[3].versionSpec', '[4].depType', '[5].name',
    ]);
  });

  test('rejects duplicates inside one batch', async () => {
    const res = await addDeps([
      { name: 'lodash', versionSpec: '4.17.21' },
      { name: 'lodash', versionSpec: '4.17.20' },
    ]);
    assert.equal(res.status, 400);
    assert.match(res.body.error.fields['[1].name'], /Duplicate of \[0\]/);
  });

  test('409 when a package is already tracked — and the whole batch is rolled back', async () => {
    await addDeps({ name: 'express', versionSpec: '^5.1.0' });
    const res = await addDeps([
      { name: 'zod', versionSpec: '^3.23.0' },
      { name: 'express', versionSpec: '^5.0.0' },
    ]);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'DEPENDENCY_EXISTS');
    assert.deepEqual(res.body.error.fields.names, ['express']);

    const list = await api('GET', `/api/projects/${project.id}/dependencies`);
    assert.deepEqual(list.body.data.map((d) => d.name), ['express']); // zod was not inserted
  });

  test('the same package can be tracked in different projects', async () => {
    const other = (await api('POST', '/api/projects', { name: 'Other' })).body.data;
    assert.equal((await addDeps({ name: 'react', versionSpec: '^19.1.0' })).status, 201);
    assert.equal((await addDeps({ name: 'react', versionSpec: '^18.3.1' }, other.id)).status, 201);
  });

  test('404 for a missing project; rejects empty and oversized batches', async () => {
    assert.equal((await addDeps({ name: 'react', versionSpec: '1.0.0' }, 999)).status, 404);
    assert.equal((await addDeps([])).body.error.code, 'EMPTY_BATCH');
    const big = Array.from({ length: 501 }, (_, i) => ({ name: `p${i}`, versionSpec: '1.0.0' }));
    assert.equal((await addDeps(big)).body.error.code, 'BATCH_TOO_LARGE');
  });

  test('adding a dependency bumps the project updatedAt', async () => {
    await addDeps({ name: 'react', versionSpec: '^19.1.0' });
    const after = (await api('GET', `/api/projects/${project.id}`)).body.data;
    assert.ok(new Date(after.updatedAt) > new Date(project.updatedAt));
  });
});

describe('PATCH /api/dependencies/:id', () => {
  test('updates version, type and notes', async () => {
    const dep = (await addDeps({ name: 'axios', versionSpec: '^1.6.0' })).body.data;
    const res = await api('PATCH', `/api/dependencies/${dep.id}`, { versionSpec: '^1.8.0', depType: 'dev', notes: 'bumped' });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.versionSpec, '^1.8.0');
    assert.equal(res.body.data.depType, 'dev');
    assert.equal(res.body.data.notes, 'bumped');
    assert.equal(res.body.data.name, 'axios');
  });

  test('validates fields and rejects renaming onto an existing package', async () => {
    const [a] = (await addDeps([{ name: 'a', versionSpec: '1.0.0' }, { name: 'b', versionSpec: '1.0.0' }])).body.data;
    assert.equal((await api('PATCH', `/api/dependencies/${a.id}`, { versionSpec: 'nope' })).status, 400);
    assert.equal((await api('PATCH', `/api/dependencies/${a.id}`, { versionSpec: '' })).status, 400);
    assert.equal((await api('PATCH', `/api/dependencies/${a.id}`, { projectId: 2 })).status, 400);
    assert.equal((await api('PATCH', `/api/dependencies/${a.id}`, {})).body.error.code, 'EMPTY_UPDATE');

    const clash = await api('PATCH', `/api/dependencies/${a.id}`, { name: 'b' });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, 'DEPENDENCY_EXISTS');
  });

  test('404 for a missing dependency', async () => {
    assert.equal((await api('PATCH', '/api/dependencies/999', { notes: 'x' })).status, 404);
  });
});

describe('DELETE /api/dependencies/:id', () => {
  test('removes the dependency', async () => {
    const dep = (await addDeps({ name: 'moment', versionSpec: '2.29.4' })).body.data;
    assert.equal((await api('DELETE', `/api/dependencies/${dep.id}`)).status, 204);
    assert.equal((await api('GET', `/api/dependencies/${dep.id}`)).status, 404);
    assert.equal((await api('DELETE', `/api/dependencies/${dep.id}`)).status, 404);
  });
});
