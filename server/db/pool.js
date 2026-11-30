import pg from 'pg';
import { config } from '../config/env.js';

// pg returns BIGINT (ids, COUNT(*)) as strings by default. Our values stay far
// below Number.MAX_SAFE_INTEGER, so parse them as plain numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.dbPoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

// An idle client can error (e.g. the server restarts). Without a listener this
// would crash the process; the pool discards the client on its own.
pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message);
});

/** Run a single parameterized query on any pooled connection. */
export function query(text, params) {
  return pool.query(text, params);
}

/**
 * Run `fn(client)` inside BEGIN/COMMIT on one dedicated connection.
 * Any thrown error rolls the transaction back and is re-thrown.
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true; // connection is unusable — destroy it instead of returning it to the pool
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

/** Round-trip to the database; throws if it is unreachable. */
export async function checkHealth() {
  const started = performance.now();
  await pool.query('SELECT 1');
  return { latencyMs: Math.round(performance.now() - started) };
}

export function closePool() {
  return pool.end();
}
