import { pool } from '../db/pool.js';

const COLUMNS = 'p.id, p.name, p.description, p.ecosystem, p.created_at, p.updated_at';

// API fields (camelCase) → DB columns. Also the whitelist for dynamic UPDATEs.
const UPDATABLE = { name: 'name', description: 'description', ecosystem: 'ecosystem' };

function toProject(row) {
  const project = {
    id: row.id,
    name: row.name,
    description: row.description,
    ecosystem: row.ecosystem,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.dependency_count !== undefined) project.dependencyCount = row.dependency_count;
  return project;
}

/** Escape LIKE wildcards so a search for "50%" matches literally. */
function escapeLike(text) {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * Page through projects, newest activity first, with each project's dependency count.
 * The count and the page run in parallel on separate connections.
 */
export async function list({ search = '', page = 1, limit = 20 }, db = pool) {
  const params = [];
  let where = '';
  if (search) {
    params.push(`%${escapeLike(search)}%`);
    where = 'WHERE p.name ILIKE $1 OR p.description ILIKE $1';
  }

  const countSql = `SELECT COUNT(*) AS total FROM projects p ${where}`;
  // The per-row subquery runs only for the rows on this page and uses the
  // (project_id, name) unique index, so it stays cheap as data grows.
  const pageSql = `
    SELECT ${COLUMNS},
           (SELECT COUNT(*) FROM dependencies d WHERE d.project_id = p.id) AS dependency_count
    FROM projects p
    ${where}
    ORDER BY p.updated_at DESC, p.id DESC
    LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;

  const [countResult, pageResult] = await Promise.all([
    db.query(countSql, params),
    db.query(pageSql, [...params, limit, (page - 1) * limit]),
  ]);

  return { items: pageResult.rows.map(toProject), total: countResult.rows[0].total };
}

export async function findById(id, db = pool) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS},
            (SELECT COUNT(*) FROM dependencies d WHERE d.project_id = p.id) AS dependency_count
     FROM projects p WHERE p.id = $1`,
    [id],
  );
  return rows[0] ? toProject(rows[0]) : null;
}

/**
 * Check the project exists and lock it against deletion until the transaction
 * ends. Used before inserting dependencies under it.
 */
export async function existsForUpdate(id, client) {
  const { rowCount } = await client.query('SELECT 1 FROM projects WHERE id = $1 FOR KEY SHARE', [id]);
  return rowCount === 1;
}

export async function create({ name, description, ecosystem }, db = pool) {
  const { rows } = await db.query(
    `INSERT INTO projects AS p (name, description, ecosystem)
     VALUES ($1, $2, $3)
     RETURNING ${COLUMNS}, 0::bigint AS dependency_count`,
    [name, description, ecosystem],
  );
  return toProject(rows[0]);
}

/** Apply a partial update. Returns the updated project, or null if it doesn't exist. */
export async function update(id, patch, db = pool) {
  const keys = Object.keys(patch).filter((k) => k in UPDATABLE);
  if (keys.length === 0) return findById(id, db);

  const sets = keys.map((k, i) => `${UPDATABLE[k]} = $${i + 2}`);
  const { rows } = await db.query(
    `UPDATE projects AS p SET ${sets.join(', ')}
     WHERE p.id = $1
     RETURNING ${COLUMNS},
               (SELECT COUNT(*) FROM dependencies d WHERE d.project_id = p.id) AS dependency_count`,
    [id, ...keys.map((k) => patch[k])],
  );
  return rows[0] ? toProject(rows[0]) : null;
}

/** Delete a project (its dependencies cascade). Returns true if a row was removed. */
export async function remove(id, db = pool) {
  const { rowCount } = await db.query('DELETE FROM projects WHERE id = $1', [id]);
  return rowCount === 1;
}
