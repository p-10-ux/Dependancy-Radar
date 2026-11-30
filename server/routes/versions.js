import { Router } from 'express';
import { badRequest, notFound } from '../lib/errors.js';
import * as projects from '../repositories/projectRepository.js';
import * as dependencies from '../repositories/dependencyRepository.js';
import { parseId } from '../validators/helpers.js';
import { checkDependencies } from '../services/versionChecker.js';

const router = Router();

async function loadDeps(projectId) {
  const [project, deps] = await Promise.all([projects.findById(projectId), dependencies.listByProject(projectId)]);
  if (!project) throw notFound('Project not found');
  return deps;
}

function send(res, { results, counts, stats }) {
  res.json({ data: results, meta: { counts, ...(stats ?? {}) } });
}

// GET /api/projects/:id/check — statuses from the cache only (no network). Unchecked packages show "unknown".
router.get('/projects/:id/check', async (req, res) => {
  const deps = await loadDeps(parseId(req.params.id));
  send(res, await checkDependencies(deps, { fetch: false }));
});

// POST /api/projects/:id/check — refresh stale (>12h) registry data, then return statuses.
// Optional body { "force": true } re-fetches everything.
router.post('/projects/:id/check', async (req, res) => {
  const projectId = parseId(req.params.id);
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => k !== 'force') || ('force' in body && typeof body.force !== 'boolean')) {
    throw badRequest('INVALID_BODY', 'Body may only contain { "force": true|false }');
  }
  const deps = await loadDeps(projectId);
  send(res, await checkDependencies(deps, { fetch: true, force: body.force === true }));
});

export default router;
