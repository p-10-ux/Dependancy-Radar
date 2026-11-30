import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { startTestServer } from './helpers.js';
import { installFakeOutbound, packument } from './fakeOutbound.js';
import { computeStatus } from '../server/services/versionChecker.js';
import { query } from '../server/db/pool.js';

const REG = 'https://registry.npmjs.org';
let api, reset, close, project, fake;

before(async () => {
  ({ api, reset, close } = await startTestServer());
  fake = installFakeOutbound();
});
beforeEach(async () => {
  await reset();
  fake.clear();
  project = (await api('POST', '/api/projects', { name: 'Checked' })).body.data;
});
after(() => {
  fake.uninstall();
  return close();
});

function registerFixtures() {
  fake.json(`${REG}/express`, packument('express', '5.2.1', { '4.21.2': {}, '5.0.0': {}, '5.1.0': {}, '5.2.1': {} }));
  fake.json(`${REG}/lodash`, packument('lodash', '4.17.21', { '4.17.15': {}, '4.17.21': {} }));
  fake.json(`${REG}/react`, packument('react', '19.1.0', { '18.3.1': {}, '19.1.0': {} }));
  fake.json(`${REG}/request`, packument('request', '2.88.2', { '2.88.2': { deprecated: 'request has been deprecated' } }));
  fake.json(`${REG}/@scope%2futil`, packument('@scope/util', '1.0.0', { '1.0.0': {} }));
  fake.status(`${REG}/ghost-pkg`, 404);
  fake.handler(`${REG}/slowpkg`, () => { throw new TypeError('network down'); });
}

const addDeps = (items) => api('POST', `/api/projects/${project.id}/dependencies`, items);

describe('computeStatus', () => {
  const pkg = { latestVersion: '5.2.1', versions: ['4.21.2', '5.1.0', '5.2.1'], deprecatedVersions: {}, checkedAt: null };
  test('classifies ranges', () => {
    assert.equal(computeStatus('^5.2.0', pkg).status, 'up_to_date');
    assert.equal(computeStatus('~5.1.0', pkg).status, 'minor_behind');
    assert.equal(computeStatus('^4.0.0', pkg).status, 'major_behind');
    assert.equal(computeStatus('^9.0.0', pkg).status, 'unknown');
    assert.equal(computeStatus('^5.0.0', null).status, 'unknown');
    assert.equal(computeStatus('^5.0.0', { ...pkg, deprecatedVersions: { '5.2.1': 'gone' } }).status, 'deprecated');
  });
});

describe('POST /api/projects/:id/check', () => {
  test('fetches each package, resolves the spec and sets a status', async () => {
    registerFixtures();
    await addDeps([
      { name: 'express', versionSpec: '^5.1.0' },
      { name: 'lodash', versionSpec: '4.17.15' },
      { name: 'react', versionSpec: '^18.3.1' },
      { name: 'request', versionSpec: '^2.88.0' },
      { name: '@scope/util', versionSpec: '1.0.0' },
      { name: 'ghost-pkg', versionSpec: '1.0.0' },
      { name: 'slowpkg', versionSpec: '1.0.0' },
    ]);
    const res = await api('POST', `/api/projects/${project.id}/check`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const by = Object.fromEntries(res.body.data.map((r) => [r.name, r]));
    assert.equal(by.express.status, 'up_to_date');
    assert.equal(by.express.resolvedVersion, '5.2.1');
    assert.equal(by.lodash.status, 'minor_behind');
    assert.equal(by.react.status, 'major_behind');
    assert.equal(by.request.status, 'deprecated');
    assert.equal(by['@scope/util'].status, 'up_to_date');
    assert.equal(by['ghost-pkg'].status, 'unknown');
    assert.equal(by['ghost-pkg'].reason, 'NOT_FOUND');
    assert.equal(by.slowpkg.status, 'unknown'); // registry failure → unknown, not a crash
    assert.deepEqual(res.body.meta.counts, { up_to_date: 2, minor_behind: 1, major_behind: 1, deprecated: 1, unknown: 2 });
    assert.equal(res.body.meta.fetched, 5);
    assert.equal(res.body.meta.failed, 2);

    const { rows } = await query("SELECT latest_version, published_at FROM package_versions WHERE name = 'express'");
    assert.equal(rows[0].latest_version, '5.2.1');
    assert.ok(rows[0].published_at);
  });

  test('uses the 12h cache: a second check makes no registry calls; force re-fetches', async () => {
    registerFixtures();
    await addDeps({ name: 'express', versionSpec: '^5.1.0' });
    await api('POST', `/api/projects/${project.id}/check`);
    const callsAfterFirst = fake.calls.length;

    const second = await api('POST', `/api/projects/${project.id}/check`);
    assert.equal(fake.calls.length, callsAfterFirst);
    assert.equal(second.body.meta.cached, 1);

    await query("UPDATE package_versions SET checked_at = now() - interval '13 hours'");
    await api('POST', `/api/projects/${project.id}/check`);
    assert.equal(fake.calls.length, callsAfterFirst + 1);

    await api('POST', `/api/projects/${project.id}/check`, { force: true });
    assert.equal(fake.calls.length, callsAfterFirst + 2);
  });

  test('a registry outage keeps the previous cached data', async () => {
    registerFixtures();
    await addDeps({ name: 'express', versionSpec: '^5.1.0' });
    await api('POST', `/api/projects/${project.id}/check`);
    fake.clear(); // every registry call now fails
    const res = await api('POST', `/api/projects/${project.id}/check`, { force: true });
    assert.equal(res.status, 200);
    assert.equal(res.body.data[0].status, 'up_to_date');
    assert.equal(res.body.meta.failed, 1);
  });

  test('never runs more than 5 registry requests at once', async () => {
    let active = 0;
    let peak = 0;
    const names = Array.from({ length: 12 }, (_, i) => `pkg-${i}`);
    for (const n of names) {
      fake.handler(`${REG}/${n}`, async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return new Response(JSON.stringify(packument(n, '1.0.0', { '1.0.0': {} })), { status: 200 });
      });
    }
    await addDeps(names.map((name) => ({ name, versionSpec: '1.0.0' })));
    const res = await api('POST', `/api/projects/${project.id}/check`);
    assert.equal(res.body.meta.counts.up_to_date, 12);
    assert.ok(peak <= 5, `peak concurrency was ${peak}`);
  });

  test('GET reads the cache only; validation and 404s', async () => {
    registerFixtures();
    await addDeps({ name: 'express', versionSpec: '^5.1.0' });
    const before = await api('GET', `/api/projects/${project.id}/check`);
    assert.equal(before.body.data[0].status, 'unknown');
    assert.equal(fake.calls.length, 0);

    await api('POST', `/api/projects/${project.id}/check`);
    const afterCheck = await api('GET', `/api/projects/${project.id}/check`);
    assert.equal(afterCheck.body.data[0].status, 'up_to_date');

    assert.equal((await api('POST', `/api/projects/${project.id}/check`, { force: 'yes' })).status, 400);
    assert.equal((await api('POST', '/api/projects/999/check')).status, 404);
    assert.equal((await api('GET', '/api/projects/999/check')).status, 404);
  });
});
