import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';

let api, reset, close, project;
before(async () => ({ api, reset, close } = await startTestServer()));
beforeEach(async () => {
  await reset();
  project = (await api('POST', '/api/projects', { name: 'Imported' })).body.data;
});
after(() => close());

const importPkg = (packageJson, id = project.id) => api('POST', `/api/projects/${id}/import`, { packageJson });

const PKG = {
  name: 'my-app',
  dependencies: {
    express: '^5.1.0',
    '@scope/lib': '~1.2.0',
    mylib: 'git+https://github.com/u/mylib.git',
    local: 'file:../local',
    shared: 'workspace:*',
    aliased: 'npm:lodash@^4',
    tagged: 'latest',
    shorthand: 'user/repo',
    Bad_Name: '1.0.0',
  },
  devDependencies: {
    jest: '^29.7.0',
    express: '^5.0.0',
  },
};

describe('POST /api/projects/:id/import', () => {
  test('imports semver deps and devDeps, skipping everything else with a reason', async () => {
    const res = await importPkg(JSON.stringify(PKG));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { imported, skipped } = res.body.data;
    assert.deepEqual(imported.map((d) => [d.name, d.versionSpec, d.depType]).sort(), [
      ['@scope/lib', '~1.2.0', 'prod'], ['express', '^5.1.0', 'prod'], ['jest', '^29.7.0', 'dev'],
    ]);
    const reasons = Object.fromEntries(skipped.map((s) => [s.name + (s.depType === 'dev' ? ':dev' : ''), s.reason]));
    assert.match(reasons.mylib, /git/);
    assert.match(reasons.local, /local file/);
    assert.match(reasons.shared, /workspace/);
    assert.match(reasons.aliased, /alias/);
    assert.match(reasons.tagged, /not a semver range/);
    assert.match(reasons.shorthand, /GitHub shorthand/);
    assert.match(reasons.Bad_Name, /invalid package name/);
    assert.match(reasons['express:dev'], /also listed in dependencies/);
    assert.deepEqual(res.body.meta, { importedCount: 3, skippedCount: 8 });
  });

  test('accepts an object as well as a string, and skips packages already tracked', async () => {
    await api('POST', `/api/projects/${project.id}/dependencies`, { name: 'express', versionSpec: '^4.0.0' });
    const res = await importPkg({ dependencies: { express: '^5.1.0', zod: '^3.23.0' } });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body.data.imported.map((d) => d.name), ['zod']);
    assert.deepEqual(res.body.data.skipped, [
      { name: 'express', versionSpec: '^5.1.0', depType: 'prod', reason: 'already tracked in this project' },
    ]);
    // The existing entry was left alone.
    const list = (await api('GET', `/api/projects/${project.id}/dependencies`)).body.data;
    assert.equal(list.find((d) => d.name === 'express').versionSpec, '^4.0.0');
  });

  test('returns 200 when everything was skipped', async () => {
    const res = await importPkg({ dependencies: { a: 'latest' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.importedCount, 0);
  });

  test('rejects bad input', async () => {
    assert.equal((await importPkg('{ not json')).body.error.fields.packageJson.startsWith('Not valid JSON'), true);
    assert.equal((await importPkg('[1,2]')).body.error.code, 'VALIDATION_ERROR');
    assert.equal((await importPkg({ name: 'x' })).body.error.code, 'NOTHING_TO_IMPORT');
    assert.equal((await importPkg({ dependencies: ['a'] })).status, 400);
    assert.equal((await api('POST', `/api/projects/${project.id}/import`, {})).status, 400);
    assert.equal((await api('POST', `/api/projects/${project.id}/import`, { packageJson: '{}', extra: 1 })).status, 400);
    assert.equal((await importPkg({ dependencies: { a: '1.0.0' } }, 999)).status, 404);
  });
});
