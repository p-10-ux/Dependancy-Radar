import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';
import * as scans from '../server/repositories/scanRepository.js';
import * as versionCache from '../server/repositories/packageVersionRepository.js';

let api, reset, close;
before(async () => ({ api, reset, close } = await startTestServer()));
beforeEach(() => reset());
after(() => close());

async function project(name, deps) {
  const p = (await api('POST', '/api/projects', { name })).body.data;
  if (deps.length) await api('POST', `/api/projects/${p.id}/dependencies`, deps);
  return p;
}

describe('GET /api/dashboard', () => {
  test('totals, version status and riskiest packages from the latest scan per project', async () => {
    const web = await project('Web', [{ name: 'react', versionSpec: '^18.0.0' }, { name: 'lodash', versionSpec: '4.17.15' }, { name: 'vite', versionSpec: '^6.0.0', depType: 'dev' }]);
    await project('API', [{ name: 'lodash', versionSpec: '^4.17.21' }, { name: 'request', versionSpec: '^2.88.0' }]);
    await project('Empty', []);

    await versionCache.upsert({ name: 'react', latestVersion: '19.1.0', versions: ['18.3.1', '19.1.0'], deprecatedVersions: {} });
    await versionCache.upsert({ name: 'request', latestVersion: '2.88.2', versions: ['2.88.2'], deprecatedVersions: { '2.88.2': 'deprecated' } });

    // An old scan of Web (should be ignored) and a newer one.
    const old = await scans.create({ kind: 'project', projectId: web.id, target: 'Web' });
    await scans.insertFindings(old.id, [{ severity: 'critical', ruleId: 'X', package: 'vite@6.0.0', message: 'old' }]);
    await scans.finish(old.id, { riskScore: 40, summary: {} });
    const latest = await scans.create({ kind: 'project', projectId: web.id, target: 'Web' });
    await scans.insertFindings(latest.id, [
      { severity: 'high', ruleId: 'OSV_VULNERABILITY', package: 'lodash@4.17.15', message: 'vuln' },
      { severity: 'medium', ruleId: 'PKG_EVAL', package: 'lodash@4.17.15', message: 'eval' },
      { severity: 'info', ruleId: 'SCAN_SKIPPED', package: 'react', message: 'skipped' },
    ]);
    await scans.finish(latest.id, { riskScore: 28, summary: {} });

    const res = await api('GET', '/api/dashboard');
    assert.equal(res.status, 200);
    const { totals, versionStatus, riskiest } = res.body.data;
    assert.deepEqual(totals, { projects: 3, dependencies: 5, packages: 4, prod: 4, dev: 1, scans: 2 });
    assert.equal(versionStatus.major_behind, 1); // react
    assert.equal(versionStatus.deprecated, 1); // request
    assert.equal(versionStatus.unknown, 3);

    assert.deepEqual(riskiest.map((r) => [r.name, r.score]), [['lodash', 28], ['request', 20], ['react', 8]]);
    assert.deepEqual(riskiest[0].findings, { high: 1, medium: 1 });
    assert.deepEqual(riskiest[0].projects, [{ id: web.id, name: 'Web' }]);
    assert.deepEqual(riskiest[1].versionIssues, ['deprecated']);
    assert.ok(!riskiest.some((r) => r.name === 'vite'), 'findings from older scans are ignored');
  });

  test('works on an empty database', async () => {
    const res = await api('GET', '/api/dashboard');
    assert.equal(res.body.data.totals.projects, 0);
    assert.deepEqual(res.body.data.riskiest, []);
  });
});

describe('package usage', () => {
  test('which projects use package X, and name search', async () => {
    await project('Zeta', [{ name: 'express', versionSpec: '^5.1.0' }]);
    await project('alpha', [{ name: 'express', versionSpec: '^4.18.0', depType: 'dev' }, { name: '@scope/lib', versionSpec: '1.0.0' }]);

    const res = await api('GET', '/api/packages/usage?name=express');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((u) => [u.projectName, u.versionSpec, u.depType]), [['alpha', '^4.18.0', 'dev'], ['Zeta', '^5.1.0', 'prod']]);
    assert.equal(res.body.meta.projects, 2);
    assert.equal((await api('GET', `/api/packages/usage?name=${encodeURIComponent('@scope/lib')}`)).body.data.length, 1);
    assert.deepEqual((await api('GET', '/api/packages/usage?name=nothing-here')).body.data, []);
    assert.equal((await api('GET', '/api/packages/usage?name=Bad%20Name')).status, 400);
    assert.equal((await api('GET', '/api/packages/usage')).status, 400);

    const search = await api('GET', '/api/packages/search?q=xpr');
    assert.deepEqual(search.body.data, [{ name: 'express', projects: 2 }]);
    assert.equal((await api('GET', '/api/packages/search')).status, 400);
  });
});
