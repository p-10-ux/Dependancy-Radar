import { pool } from '../db/pool.js';

export async function totals(db = pool) {
  const { rows } = await db.query(`
    SELECT (SELECT COUNT(*) FROM projects)                              AS projects,
           COUNT(*)                                                     AS dependencies,
           COUNT(DISTINCT name)                                         AS packages,
           COUNT(*) FILTER (WHERE dep_type = 'prod')                    AS prod,
           COUNT(*) FILTER (WHERE dep_type = 'dev')                     AS dev,
           (SELECT COUNT(*) FROM scans WHERE status = 'done')           AS scans
    FROM dependencies`);
  return rows[0];
}

/** Every dependency with its project (for version-status counts). */
export async function allDependencies(db = pool) {
  const { rows } = await db.query(
    `SELECT d.id, d.name, d.version_spec AS "versionSpec", d.dep_type AS "depType", p.id AS "projectId", p.name AS "projectName"
     FROM dependencies d JOIN projects p ON p.id = d.project_id`,
  );
  return rows;
}

/**
 * Findings from each project's most recent finished scan, grouped by package name
 * (the "@version" suffix is stripped so "lodash@4.17.15" and "lodash" count together).
 */
export async function latestScanFindingsByPackage(db = pool) {
  const { rows } = await db.query(`
    WITH latest AS (
      SELECT DISTINCT ON (project_id) id, project_id
      FROM scans
      WHERE kind = 'project' AND status = 'done'
      ORDER BY project_id, finished_at DESC, id DESC
    )
    SELECT regexp_replace(f.package, '(.)@[^@/]*$', '\\1') AS package,
           f.severity,
           COUNT(*)                                     AS count,
           array_agg(DISTINCT l.project_id)             AS project_ids
    FROM findings f
    JOIN latest l ON l.id = f.scan_id
    WHERE f.package IS NOT NULL AND f.severity <> 'info'
    GROUP BY 1, 2`);
  return rows;
}

export async function projectsUsing(name, db = pool) {
  const { rows } = await db.query(
    `SELECT p.id AS "projectId", p.name AS "projectName", d.id AS "dependencyId",
            d.version_spec AS "versionSpec", d.dep_type AS "depType"
     FROM dependencies d JOIN projects p ON p.id = d.project_id
     WHERE d.name = $1
     ORDER BY lower(p.name)`,
    [name],
  );
  return rows;
}

/** Package names containing `text` (for the "which projects use X" search box). */
export async function searchPackageNames(text, limit = 10, db = pool) {
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const { rows } = await db.query(
    `SELECT name, COUNT(DISTINCT project_id) AS projects
     FROM dependencies WHERE name ILIKE $1
     GROUP BY name ORDER BY COUNT(DISTINCT project_id) DESC, name LIMIT $2`,
    [pattern, limit],
  );
  return rows;
}
