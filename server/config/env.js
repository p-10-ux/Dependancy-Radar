import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const envFile = path.join(rootDir, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isTest = nodeEnv === 'test';

// Tests truncate tables, so they must never fall back to the main database.
const databaseUrl = isTest ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
if (!databaseUrl) {
  const key = isTest ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  throw new Error(`${key} is not set. Copy .env.example to .env and fill it in.`);
}

function toInt(value, fallback) {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const config = Object.freeze({
  nodeEnv,
  isTest,
  port: toInt(process.env.PORT, 3000),
  databaseUrl,
  dbPoolMax: toInt(process.env.DB_POOL_MAX, 10),
  // Outside services (overridable for mirrors; tests mock the HTTP calls instead).
  registryUrl: (process.env.NPM_REGISTRY_URL ?? 'https://registry.npmjs.org').replace(/\/+$/, ''),
  osvUrl: (process.env.OSV_API_URL ?? 'https://api.osv.dev').replace(/\/+$/, ''),
  // Default admin account ensured on seed / startup (override in .env).
  admin: Object.freeze({
    name: process.env.ADMIN_NAME ?? 'Admin',
    email: (process.env.ADMIN_EMAIL ?? 'admin@dependencyradar.local').trim().toLowerCase(),
    password: process.env.ADMIN_PASSWORD ?? 'admin1234',
  }),
});
