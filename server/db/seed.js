import { closePool, query, withTransaction } from './pool.js';
import { ensureAdminUser } from '../lib/admin.js';
import * as projects from '../repositories/projectRepository.js';
import * as dependencies from '../repositories/dependencyRepository.js';

const SAMPLE = [
  {
    name: 'Storefront Web',
    description: 'Customer-facing React storefront.',
    deps: [
      { name: 'react', versionSpec: '^19.1.0' },
      { name: 'react-dom', versionSpec: '^19.1.0' },
      { name: 'axios', versionSpec: '^1.8.0' },
      { name: 'vite', versionSpec: '^6.0.0', depType: 'dev' },
    ],
  },
  {
    name: 'Orders API',
    description: 'REST API for order processing.',
    deps: [
      { name: 'express', versionSpec: '^5.1.0' },
      { name: 'mongodb', versionSpec: '^6.9.0' },
      { name: 'lodash', versionSpec: '4.17.15', notes: 'Pinned — upgrade pending review.' },
      { name: 'jest', versionSpec: '^29.7.0', depType: 'dev' },
      { name: 'nodemon', versionSpec: '^3.1.0', depType: 'dev' },
    ],
  },
  {
    name: 'Admin Dashboard',
    description: 'Internal tooling for support staff.',
    deps: [
      { name: '@tanstack/react-query', versionSpec: '^5.0.0' },
      { name: 'react', versionSpec: '^18.3.1' },
      { name: 'axios', versionSpec: '~1.6.0' },
      { name: '@types/node', versionSpec: '^22.0.0', depType: 'dev' },
    ],
  },
];

export async function seed({ reset = false } = {}) {
  const admin = await ensureAdminUser();
  if (admin) console.log(`[seed] created admin user: ${admin.email}`);

  if (reset) {
    await query('TRUNCATE projects, dependencies RESTART IDENTITY CASCADE');
    console.log('[seed] cleared existing data');
  } else {
    const { rows } = await query('SELECT COUNT(*) AS n FROM projects');
    if (rows[0].n > 0) {
      console.log(`[seed] skipped: ${rows[0].n} project(s) already exist (use "npm run seed:reset" to replace them)`);
      return;
    }
  }

  await withTransaction(async (client) => {
    for (const { deps, ...project } of SAMPLE) {
      const created = await projects.create({ ecosystem: 'npm', ...project }, client);
      await dependencies.insertMany(
        created.id,
        deps.map((d) => ({ depType: 'prod', notes: '', ...d })),
        client,
      );
      console.log(`[seed] ${created.name}: ${deps.length} dependencies`);
    }
  });
}

if (import.meta.main) {
  try {
    await seed({ reset: process.argv.includes('--reset') });
  } catch (err) {
    console.error('[seed] failed:', err.message);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
