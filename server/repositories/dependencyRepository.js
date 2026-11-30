import { pool } from '../db/pool.js';

const COLUMNS = 'id, project_id, name, version_spec, dep_type, notes, created_at, updated_at';

const UPDATABLE = { name: 'name', versionSpec: 'version_spec', depType: 'dep_type', notes: 'notes' };

function toDependency(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    versionSpec: row.version_spec,
    depType: row.dep_type,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** All dependencies of a project: production first, then dev, alphabetical within each. */
export async function listByProject(projectId, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM dependencies
     WHERE project_id = $1
     ORDER BY dep_type DESC, name`, // 'prod' > 'dev', so DESC puts prod first
    [projectId],
  );
  return rows.map(toDependency);
}

export async function findById(id, db = pool) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM dependencies WHERE id = $1`, [id]);
  return rows[0] ? toDependency(rows[0]) : null;
}

/** Which of `names` are already tracked in this project? */
export async function findExistingNames(projectId, names, db = pool) {
  const { rows } = await db.query(
    'SELECT name FROM dependencies WHERE project_id = $1 AND name = ANY($2::text[]) ORDER BY name',
    [projectId, names],
  );
  return rows.map((r) => r.name);
}

/**
 * Insert many dependencies in ONE statement: each column is sent as an array
 * and unnest() turns them back into rows. 1 round trip whether it's 1 or 500 rows.
 */
export async function insertMany(projectId, items, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO dependencies (project_id, name, version_spec, dep_type, notes)
     SELECT $1, t.name, t.version_spec, t.dep_type, t.notes
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[])
          AS t(name, version_spec, dep_type, notes)
     RETURNING ${COLUMNS}`,
    [
      projectId,
      items.map((d) => d.name),
      items.map((d) => d.versionSpec),
      items.map((d) => d.depType),
      items.map((d) => d.notes),
    ],
  );
  return rows.map(toDependency);
}

/** Apply a partial update. Returns the updated dependency, or null if it doesn't exist. */
export async function update(id, patch, db = pool) {
  const keys = Object.keys(patch).filter((k) => k in UPDATABLE);
  if (keys.length === 0) return findById(id, db);

  const sets = keys.map((k, i) => `${UPDATABLE[k]} = $${i + 2}`);
  const { rows } = await db.query(
    `UPDATE dependencies SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, ...keys.map((k) => patch[k])],
  );
  return rows[0] ? toDependency(rows[0]) : null;
}

export async function remove(id, db = pool) {
  const { rowCount } = await db.query('DELETE FROM dependencies WHERE id = $1', [id]);
  return rowCount === 1;
}
