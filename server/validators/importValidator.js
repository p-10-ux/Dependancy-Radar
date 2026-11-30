import semver from 'semver';
import { badRequest, validationError } from '../lib/errors.js';
import { assertPlainObject, rejectUnknownKeys } from './helpers.js';
import { checkPackageName } from './dependencyValidator.js';

const MAX_IMPORT = 500;

/**
 * Why a version spec can't be tracked, or null if it's a usable semver range.
 * Order matters: protocol prefixes are checked before the generic semver test so the
 * reason is specific ("git dependency" rather than "not a semver range").
 */
export function unsupportedSpecReason(spec) {
  if (typeof spec !== 'string') return 'version must be a string';
  const s = spec.trim();
  if (s.length === 0) return 'empty version';
  if (s.length > 100) return 'version is longer than 100 characters';
  if (/^(git\+|git:|github:|gitlab:|bitbucket:)/i.test(s)) return 'git dependency';
  if (/^https?:/i.test(s)) return 'URL or tarball dependency';
  if (/^file:/i.test(s)) return 'local file path';
  if (/^link:/i.test(s)) return 'local link';
  if (/^workspace:/i.test(s)) return 'workspace protocol';
  if (/^npm:/i.test(s)) return 'npm alias';
  if (/^[\w.-]+\/[\w.-]+(#.*)?$/.test(s)) return 'GitHub shorthand (user/repo)';
  if (semver.validRange(s) === null) return `not a semver range (dist-tags like "${s}" can't be tracked)`;
  return null;
}

/**
 * Validate POST /projects/:id/import. Body: { packageJson: "<pasted text>" } or { packageJson: { ... } }.
 * Returns { items, skipped } where items are ready for insertMany and skipped explains every rejected entry.
 */
export function validateImport(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, ['packageJson'], errors);
  if (Object.keys(errors).length) throw validationError(errors);

  let pkg = body.packageJson;
  if (pkg === undefined || pkg === null || pkg === '') throw validationError({ packageJson: 'Required' });
  if (typeof pkg === 'string') {
    try {
      pkg = JSON.parse(pkg);
    } catch {
      throw validationError({ packageJson: 'Not valid JSON. Paste the whole package.json file.' });
    }
  }
  if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw validationError({ packageJson: 'package.json must be a JSON object' });
  }

  const items = [];
  const skipped = [];
  const prodNames = new Set();

  for (const [key, depType] of [['dependencies', 'prod'], ['devDependencies', 'dev']]) {
    const section = pkg[key];
    if (section === undefined) continue;
    if (section === null || typeof section !== 'object' || Array.isArray(section)) {
      throw validationError({ packageJson: `"${key}" must be an object of name → version` });
    }
    for (const [name, spec] of Object.entries(section)) {
      if (depType === 'dev' && prodNames.has(name)) {
        skipped.push({ name, versionSpec: spec, depType, reason: 'also listed in dependencies (kept as prod)' });
        continue;
      }
      const nameProblem = checkPackageName(name);
      if (nameProblem) {
        skipped.push({ name, versionSpec: spec, depType, reason: `invalid package name: ${nameProblem}` });
        continue;
      }
      const specProblem = unsupportedSpecReason(spec);
      if (specProblem) {
        skipped.push({ name, versionSpec: spec, depType, reason: specProblem });
        continue;
      }
      if (depType === 'prod') prodNames.add(name);
      items.push({ name, versionSpec: spec.trim(), depType, notes: '' });
    }
  }

  if (items.length === 0 && skipped.length === 0) {
    throw badRequest('NOTHING_TO_IMPORT', 'No "dependencies" or "devDependencies" found in this package.json');
  }
  if (items.length > MAX_IMPORT) {
    throw badRequest('BATCH_TOO_LARGE', `At most ${MAX_IMPORT} dependencies per import`);
  }
  return { items, skipped };
}
