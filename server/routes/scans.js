import express, { Router } from 'express';
import { badRequest, notFound, validationError } from '../lib/errors.js';
import * as projects from '../repositories/projectRepository.js';
import * as dependencies from '../repositories/dependencyRepository.js';
import * as scans from '../repositories/scanRepository.js';
import { parseId, readString, rejectUnknownKeys } from '../validators/helpers.js';
import { startProjectScan, startTextScan } from '../services/scanService.js';
import { ArchiveError, readZip } from '../scanner/archive.js';
import { allRules, SEVERITIES } from '../scanner/rules.js';

const router = Router();
const MAX_ZIP_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_CHARS = 150_000;

// GET /api/scans/rules — every scanner rule with its severity and why it matters.
router.get('/scans/rules', (req, res) => {
  res.json({ data: allRules() });
});

// POST /api/projects/:id/scan — start a background scan of every dependency. 202 + scan.
router.post('/projects/:id/scan', async (req, res) => {
  const projectId = parseId(req.params.id);
  const [project, deps] = await Promise.all([projects.findById(projectId), dependencies.listByProject(projectId)]);
  if (!project) throw notFound('Project not found');
  if (deps.length === 0) throw badRequest('NO_DEPENDENCIES', 'This project has no dependencies to scan');
  const scan = await startProjectScan(project, deps);
  res.status(202).location(`/api/scans/${scan.id}`).json({ data: scan });
});

// GET /api/projects/:id/scans?limit= — recent scans of a project (newest first, no findings).
router.get('/projects/:id/scans', async (req, res) => {
  const projectId = parseId(req.params.id);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit ?? '10', 10) || 10, 1), 50);
  if (!(await projects.findById(projectId))) throw notFound('Project not found');
  res.json({ data: await scans.listByProject(projectId, limit) });
});

// POST /api/scans/text — scan pasted text (JSON { text, filename? }) or a .zip upload
// (Content-Type: application/zip, raw bytes, ≤ 5 MB, optional ?filename=). 202 + scan.
router.post(
  '/scans/text',
  express.raw({ type: ['application/zip', 'application/x-zip-compressed'], limit: MAX_ZIP_BYTES }),
  async (req, res) => {
    let files;
    let target;
    if (Buffer.isBuffer(req.body)) {
      const name = typeof req.query.filename === 'string' && req.query.filename.trim() ? req.query.filename.trim().slice(0, 200) : 'upload.zip';
      if (req.body.length === 0) throw badRequest('EMPTY_UPLOAD', 'The uploaded zip is empty');
      try {
        files = readZip(req.body);
      } catch (err) {
        if (err instanceof ArchiveError) throw badRequest(err.code === 'TOO_LARGE' ? 'ARCHIVE_TOO_LARGE' : 'INVALID_ARCHIVE', err.message);
        throw err;
      }
      if (files.length === 0) throw badRequest('EMPTY_UPLOAD', 'The zip contains no files');
      target = name;
    } else {
      const body = req.body;
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw badRequest('INVALID_BODY', 'Send JSON { "text": "..." } or a zip file with Content-Type: application/zip');
      }
      const errors = {};
      rejectUnknownKeys(body, ['text', 'filename'], errors);
      readString(body, 'text', errors, { required: true, max: MAX_TEXT_CHARS, allowNewlines: true });
      const filename = readString(body, 'filename', errors, { max: 200 }) || 'pasted.md';
      if (Object.keys(errors).length) throw validationError(errors);
      // Scan the raw text (not the trimmed copy) so nothing the scanner looks for is lost.
      files = [{ path: filename, size: Buffer.byteLength(body.text), data: Buffer.from(body.text, 'utf8') }];
      target = filename;
    }
    const scan = await startTextScan({ target, files });
    res.status(202).location(`/api/scans/${scan.id}`).json({ data: scan });
  },
);

// GET /api/scans/:id — status, risk score and findings (most severe first).
router.get('/scans/:id', async (req, res) => {
  const scan = await scans.findById(parseId(req.params.id));
  if (!scan) throw notFound('Scan not found');
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, scan.findings.filter((f) => f.severity === s).length]));
  res.json({ data: scan, meta: { counts } });
});

export default router;
