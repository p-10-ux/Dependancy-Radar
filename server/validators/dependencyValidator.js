import semver from 'semver';
import { badRequest, validationError } from '../lib/errors.js';
import { assertPlainObject, compact, readEnum, readString, rejectUnknownKeys } from './helpers.js';

export const DEP_TYPES = ['prod', 'dev'];
const FIELDS = ['name', 'versionSpec', 'depType', 'notes'];
const MAX_BATCH = 500;

// npm's naming rules: optional @scope/, lowercase, URL-safe characters,
// cannot start with "." or "_", at most 214 characters.
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export function checkPackageName(name) {
  if (name.length > 214) return 'Must be at most 214 characters';
  if (name !== name.toLowerCase()) return 'npm package names must be lowercase';
  if (!NPM_NAME.test(name)) return 'Not a valid npm package name';
  return null;
}

function checkVersionSpec(spec) {
  // Accepts exact versions and ranges: "19.1.0", "^19.1.0", "~5.1", ">=1.8 <2", "6.x", "*".
  return semver.validRange(spec) === null ? 'Not a valid semver version or range (e.g. ^19.1.0)' : null;
}

function readName(obj, errors, { prefix = '', required }) {
  const name = readString(obj, 'name', errors, { required, max: 214, prefix });
  if (name === undefined) return undefined;
  const problem = checkPackageName(name);
  if (problem) errors[prefix + 'name'] = problem;
  return problem ? undefined : name;
}

function readVersionSpec(obj, errors, { prefix = '', required }) {
  const spec = readString(obj, 'versionSpec', errors, { required, max: 100, prefix });
  if (spec === undefined) return undefined;
  const problem = checkVersionSpec(spec);
  if (problem) errors[prefix + 'versionSpec'] = problem;
  return problem ? undefined : spec;
}

function validateNewItem(item, errors, prefix) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) {
    errors[prefix.replace(/\.$/, '') || 'body'] = 'Must be a JSON object';
    return null;
  }
  rejectUnknownKeys(item, FIELDS, errors, prefix);
  return {
    name: readName(item, errors, { prefix, required: true }),
    versionSpec: readVersionSpec(item, errors, { prefix, required: true }),
    depType: readEnum(item, 'depType', DEP_TYPES, errors, { prefix }) ?? 'prod',
    notes: readString(item, 'notes', errors, { max: 1000, allowNewlines: true, prefix }) ?? '',
  };
}

/**
 * Validate a POST /projects/:id/dependencies body.
 * Accepts one object, or an array of objects for bulk add.
 * Field errors in a batch are keyed like "[2].versionSpec".
 */
export function validateNewDependencies(body) {
  const isBulk = Array.isArray(body);
  if (!isBulk) assertPlainObject(body, 'Request body');

  const rawItems = isBulk ? body : [body];
  if (rawItems.length === 0) throw badRequest('EMPTY_BATCH', 'Provide at least one dependency');
  if (rawItems.length > MAX_BATCH) throw badRequest('BATCH_TOO_LARGE', `At most ${MAX_BATCH} dependencies per request`);

  const errors = {};
  const firstIndexByName = new Map();
  const items = rawItems.map((raw, i) => {
    const prefix = isBulk ? `[${i}].` : '';
    const item = validateNewItem(raw, errors, prefix);
    if (item?.name) {
      if (firstIndexByName.has(item.name)) {
        errors[`${prefix}name`] = `Duplicate of [${firstIndexByName.get(item.name)}] in this request`;
      } else {
        firstIndexByName.set(item.name, i);
      }
    }
    return item;
  });

  if (Object.keys(errors).length) throw validationError(errors);
  return { items, isBulk };
}

/** Validate a PATCH /dependencies/:id body. Returns only the fields being changed. */
export function validateUpdateDependency(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, FIELDS, errors);

  const patch = compact({
    name: 'name' in body ? readName(body, errors, { required: true }) : undefined,
    versionSpec: 'versionSpec' in body ? readVersionSpec(body, errors, { required: true }) : undefined,
    depType: readEnum(body, 'depType', DEP_TYPES, errors),
    notes: readString(body, 'notes', errors, { max: 1000, allowNewlines: true }),
  });

  if (Object.keys(errors).length) throw validationError(errors);
  if (Object.keys(patch).length === 0) {
    throw badRequest('EMPTY_UPDATE', `Provide at least one of: ${FIELDS.join(', ')}`);
  }
  return patch;
}
