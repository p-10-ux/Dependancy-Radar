import { pool } from '../db/pool.js';

function toRow(r) {
  return {
    name: r.name,
    latestVersion: r.latest_version,
    versions: r.versions,
    deprecated: r.deprecated,
    deprecatedVersions: r.deprecated_versions,
    publishedAt: r.published_at,
    checkedAt: r.checked_at,
    fetchError: r.fetch_error,
  };
}

export async function findByNames(names, db = pool) {
  if (names.length === 0) return new Map();
  const { rows } = await db.query('SELECT * FROM package_versions WHERE name = ANY($1::text[])', [names]);
  return new Map(rows.map((r) => [r.name, toRow(r)]));
}

/** Insert or replace the cached metadata for one package. */
export async function upsert({ name, latestVersion, versions, deprecated, deprecatedVersions, publishedAt, fetchError }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO package_versions (name, latest_version, versions, deprecated, deprecated_versions, published_at, checked_at, fetch_error)
     VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6, now(), $7)
     ON CONFLICT (name) DO UPDATE SET
       latest_version = EXCLUDED.latest_version, versions = EXCLUDED.versions, deprecated = EXCLUDED.deprecated,
       deprecated_versions = EXCLUDED.deprecated_versions, published_at = EXCLUDED.published_at,
       checked_at = now(), fetch_error = EXCLUDED.fetch_error
     RETURNING *`,
    [name, latestVersion, JSON.stringify(versions ?? []), deprecated, JSON.stringify(deprecatedVersions ?? {}), publishedAt, fetchError ?? null],
  );
  return toRow(rows[0]);
}
