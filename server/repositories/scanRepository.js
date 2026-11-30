import { pool } from '../db/pool.js';

const SEVERITY_ORDER = "CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END";

function toScan(r) {
  return {
    id: r.id,
    kind: r.kind,
    projectId: r.project_id,
    target: r.target,
    status: r.status,
    riskScore: r.risk_score,
    summary: r.summary,
    error: r.error,
    createdAt: r.created_at,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

function toFinding(r) {
  return {
    id: r.id, severity: r.severity, ruleId: r.rule_id, package: r.package, file: r.file,
    line: r.line, snippet: r.snippet, message: r.message,
  };
}

export async function create({ kind, projectId = null, target }, db = pool) {
  const { rows } = await db.query(
    'INSERT INTO scans (kind, project_id, target) VALUES ($1, $2, $3) RETURNING *',
    [kind, projectId, target.slice(0, 300)],
  );
  return toScan(rows[0]);
}

export async function markRunning(id, db = pool) {
  await db.query("UPDATE scans SET status = 'running', started_at = now() WHERE id = $1", [id]);
}

export async function finish(id, { riskScore, summary }, db = pool) {
  await db.query(
    "UPDATE scans SET status = 'done', risk_score = $2, summary = $3::jsonb, finished_at = now() WHERE id = $1",
    [id, riskScore, JSON.stringify(summary)],
  );
}

export async function fail(id, error, db = pool) {
  await db.query(
    "UPDATE scans SET status = 'failed', error = $2, finished_at = now() WHERE id = $1",
    [id, String(error).slice(0, 500)],
  );
}

/** Insert all findings in one statement (unnest of parallel arrays). */
export async function insertFindings(scanId, findings, db = pool) {
  if (findings.length === 0) return;
  const col = (key, max) => findings.map((f) => (f[key] == null ? null : max ? String(f[key]).slice(0, max) : f[key]));
  await db.query(
    `INSERT INTO findings (scan_id, severity, rule_id, package, file, line, snippet, message)
     SELECT $1, t.severity, t.rule_id, t.package, t.file, t.line, t.snippet, t.message
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[])
          AS t(severity, rule_id, package, file, line, snippet, message)`,
    [scanId, col('severity'), col('ruleId'), col('package', 214), col('file', 500), col('line'), col('snippet', 400), col('message', 1000)],
  );
}

export async function findById(id, db = pool) {
  const { rows } = await db.query('SELECT * FROM scans WHERE id = $1', [id]);
  if (!rows[0]) return null;
  const findings = await db.query(
    `SELECT * FROM findings WHERE scan_id = $1 ORDER BY ${SEVERITY_ORDER}, package NULLS FIRST, file, line, id`,
    [id],
  );
  return { ...toScan(rows[0]), findings: findings.rows.map(toFinding) };
}

export async function listByProject(projectId, limit = 10, db = pool) {
  const { rows } = await db.query(
    'SELECT * FROM scans WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
    [projectId, limit],
  );
  return rows.map(toScan);
}

/** On boot: scans left queued/running by a previous process can never finish. */
export async function failInterrupted(db = pool) {
  const { rowCount } = await db.query(
    "UPDATE scans SET status = 'failed', error = 'Interrupted by a server restart', finished_at = now() WHERE status IN ('queued', 'running')",
  );
  return rowCount;
}
