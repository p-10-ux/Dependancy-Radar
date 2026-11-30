import { Router } from 'express';
import { notFound } from '../lib/errors.js';
import * as projects from '../repositories/projectRepository.js';
import * as dependencies from '../repositories/dependencyRepository.js';
import { parseId } from '../validators/helpers.js';
import {
  validateCreateProject,
  validateListQuery,
  validateUpdateProject,
} from '../validators/projectValidator.js';

const router = Router();

// GET /api/projects?search=&page=&limit=
router.get('/projects', async (req, res) => {
  const { search, page, limit } = validateListQuery(req.query);
  const { items, total } = await projects.list({ search, page, limit });
  res.json({
    data: items,
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

// POST /api/projects
router.post('/projects', async (req, res) => {
  const input = validateCreateProject(req.body);
  const project = await projects.create(input);
  res.status(201).location(`/api/projects/${project.id}`).json({ data: project });
});

// GET /api/projects/:id — the project plus its dependencies
router.get('/projects/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const [project, deps] = await Promise.all([projects.findById(id), dependencies.listByProject(id)]);
  if (!project) throw notFound('Project not found');
  res.json({ data: { ...project, dependencies: deps } });
});

// PATCH /api/projects/:id
router.patch('/projects/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const patch = validateUpdateProject(req.body);
  const project = await projects.update(id, patch);
  if (!project) throw notFound('Project not found');
  res.json({ data: project });
});

// DELETE /api/projects/:id — dependencies are removed by ON DELETE CASCADE
router.delete('/projects/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!(await projects.remove(id))) throw notFound('Project not found');
  res.status(204).end();
});

export default router;
