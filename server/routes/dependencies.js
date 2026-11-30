import { Router } from 'express';
import { withTransaction } from '../db/pool.js';
import { conflict, notFound } from '../lib/errors.js';
import * as projects from '../repositories/projectRepository.js';
import * as dependencies from '../repositories/dependencyRepository.js';
import { parseId } from '../validators/helpers.js';
import { validateNewDependencies, validateUpdateDependency } from '../validators/dependencyValidator.js';
import { validateImport } from '../validators/importValidator.js';

const router = Router();

// GET /api/projects/:id/dependencies
router.get('/projects/:id/dependencies', async (req, res) => {
  const projectId = parseId(req.params.id);
  const [project, deps] = await Promise.all([
    projects.findById(projectId),
    dependencies.listByProject(projectId),
  ]);
  if (!project) throw notFound('Project not found');
  res.json({ data: deps });
});

// POST /api/projects/:id/dependencies
// Body: one { name, versionSpec, depType?, notes? } or an array of them.
// A batch is all-or-nothing: if any package is already tracked, nothing is inserted.
router.post('/projects/:id/dependencies', async (req, res) => {
  const projectId = parseId(req.params.id);
  const { items, isBulk } = validateNewDependencies(req.body);

  const created = await withTransaction(async (client) => {
    if (!(await projects.existsForUpdate(projectId, client))) throw notFound('Project not found');

    const existing = await dependencies.findExistingNames(projectId, items.map((d) => d.name), client);
    if (existing.length > 0) {
      throw conflict(
        'DEPENDENCY_EXISTS',
        `Already tracked in this project: ${existing.join(', ')}`,
        { names: existing },
      );
    }
    return dependencies.insertMany(projectId, items, client);
  });

  if (isBulk) {
    res.status(201).json({ data: created });
  } else {
    res.status(201).location(`/api/dependencies/${created[0].id}`).json({ data: created[0] });
  }
});

// POST /api/projects/:id/import
// Body: { packageJson: "<pasted package.json>" }. Imports dependencies + devDependencies.
// Non-semver specs and packages already tracked are skipped (with a reason) instead of failing.
router.post('/projects/:id/import', async (req, res) => {
  const projectId = parseId(req.params.id);
  const { items, skipped } = validateImport(req.body);

  const imported = await withTransaction(async (client) => {
    if (!(await projects.existsForUpdate(projectId, client))) throw notFound('Project not found');
    const existing = new Set(await dependencies.findExistingNames(projectId, items.map((d) => d.name), client));
    const fresh = [];
    for (const item of items) {
      if (existing.has(item.name)) skipped.push({ ...item, reason: 'already tracked in this project' });
      else fresh.push(item);
    }
    return fresh.length ? dependencies.insertMany(projectId, fresh, client) : [];
  });

  const cleanSkipped = skipped.map(({ name, versionSpec, depType, reason }) => ({ name, versionSpec, depType, reason }));
  res.status(imported.length ? 201 : 200).json({
    data: { imported, skipped: cleanSkipped },
    meta: { importedCount: imported.length, skippedCount: cleanSkipped.length },
  });
});

// GET /api/dependencies/:id
router.get('/dependencies/:id', async (req, res) => {
  const dep = await dependencies.findById(parseId(req.params.id));
  if (!dep) throw notFound('Dependency not found');
  res.json({ data: dep });
});

// PATCH /api/dependencies/:id
router.patch('/dependencies/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const patch = validateUpdateDependency(req.body);
  const dep = await dependencies.update(id, patch);
  if (!dep) throw notFound('Dependency not found');
  res.json({ data: dep });
});

// DELETE /api/dependencies/:id
router.delete('/dependencies/:id', async (req, res) => {
  if (!(await dependencies.remove(parseId(req.params.id)))) throw notFound('Dependency not found');
  res.status(204).end();
});

export default router;
