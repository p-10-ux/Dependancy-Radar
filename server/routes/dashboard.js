import { Router } from 'express';
import { validationError } from '../lib/errors.js';
import * as dashboard from '../repositories/dashboardRepository.js';
import * as versionCache from '../repositories/packageVersionRepository.js';
import { computeStatus, STATUSES } from '../services/versionChecker.js';
import { SEVERITY_WEIGHT } from '../scanner/rules.js';
import { checkPackageName } from '../validators/dependencyValidator.js';

const router = Router();
const VERSION_RISK = { deprecated: 20, major_behind: 8, minor_behind: 2 }; // added to a package's risk

// GET /api/dashboard — totals, version-status counts and the riskiest packages across all projects.
// Uses only the database (cached registry data + latest scans); never calls outside services.
router.get('/dashboard', async (req, res) => {
  const [totals, deps, findingRows] = await Promise.all([
    dashboard.totals(),
    dashboard.allDependencies(),
    dashboard.latestScanFindingsByPackage(),
  ]);
  const cache = await versionCache.findByNames([...new Set(deps.map((d) => d.name))]);

  const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const packages = new Map(); // name -> aggregate
  const entry = (name) => {
    if (!packages.has(name)) packages.set(name, { name, score: 0, severities: {}, versionIssues: [], projects: new Map() });
    return packages.get(name);
  };

  for (const d of deps) {
    const status = computeStatus(d.versionSpec, cache.get(d.name));
    statusCounts[status.status] += 1;
    if (VERSION_RISK[status.status]) {
      const p = entry(d.name);
      p.score += VERSION_RISK[status.status];
      p.versionIssues.push(status.status);
      p.projects.set(d.projectId, d.projectName);
    }
  }
  const projectNames = new Map(deps.map((d) => [d.projectId, d.projectName]));
  for (const row of findingRows) {
    const p = entry(row.package);
    p.score += (SEVERITY_WEIGHT[row.severity] ?? 0) * row.count;
    p.severities[row.severity] = (p.severities[row.severity] ?? 0) + row.count;
    for (const id of row.project_ids) p.projects.set(Number(id), projectNames.get(Number(id)) ?? `Project ${id}`);
  }

  const riskiest = [...packages.values()]
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 10)
    .map((p) => ({
      name: p.name,
      score: Math.min(100, p.score),
      findings: p.severities,
      versionIssues: [...new Set(p.versionIssues)],
      projects: [...p.projects].map(([id, name]) => ({ id, name })),
    }));

  res.json({ data: { totals, versionStatus: statusCounts, riskiest } });
});

// GET /api/packages/usage?name=express — which projects use this exact package.
router.get('/packages/usage', async (req, res) => {
  const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
  const problem = name ? checkPackageName(name) : 'Required';
  if (problem) throw validationError({ name: problem });
  const usage = await dashboard.projectsUsing(name);
  res.json({ data: usage, meta: { name, projects: usage.length } });
});

// GET /api/packages/search?q=rea — tracked package names containing the text (for autocomplete).
router.get('/packages/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q || q.length > 100) throw validationError({ q: 'Must be 1–100 characters' });
  res.json({ data: await dashboard.searchPackageNames(q) });
});

export default router;
