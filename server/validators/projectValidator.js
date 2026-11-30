import { badRequest, validationError } from '../lib/errors.js';
import { assertPlainObject, compact, readEnum, readString, rejectUnknownKeys } from './helpers.js';

export const ECOSYSTEMS = ['npm'];
const FIELDS = ['name', 'description', 'ecosystem'];

const LIMITS = { name: 100, description: 1000 };

/** Validate a POST /projects body. Returns a clean { name, description, ecosystem }. */
export function validateCreateProject(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, FIELDS, errors);

  const name = readString(body, 'name', errors, { required: true, max: LIMITS.name });
  const description = readString(body, 'description', errors, { max: LIMITS.description, allowNewlines: true });
  const ecosystem = readEnum(body, 'ecosystem', ECOSYSTEMS, errors);

  if (Object.keys(errors).length) throw validationError(errors);
  return { name, description: description ?? '', ecosystem: ecosystem ?? 'npm' };
}

/** Validate a PATCH /projects/:id body. Returns only the fields being changed. */
export function validateUpdateProject(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, FIELDS, errors);

  const patch = compact({
    // `name` may be omitted, but if present it must not be blank.
    name: 'name' in body ? readString(body, 'name', errors, { required: true, max: LIMITS.name }) : undefined,
    description: readString(body, 'description', errors, { max: LIMITS.description, allowNewlines: true }),
    ecosystem: readEnum(body, 'ecosystem', ECOSYSTEMS, errors),
  });

  if (Object.keys(errors).length) throw validationError(errors);
  if (Object.keys(patch).length === 0) {
    throw badRequest('EMPTY_UPDATE', `Provide at least one of: ${FIELDS.join(', ')}`);
  }
  return patch;
}

/** Validate ?search=&page=&limit= for GET /projects. */
export function validateListQuery(query) {
  const errors = {};
  const out = { search: '', page: 1, limit: 20 };

  if (query.search !== undefined) {
    if (typeof query.search !== 'string') errors.search = 'Must be a single string';
    else if (query.search.length > 100) errors.search = 'Must be at most 100 characters';
    else out.search = query.search.trim();
  }
  for (const [key, max] of [['page', 100_000], ['limit', 100]]) {
    if (query[key] === undefined) continue;
    const n = Number(query[key]);
    if (typeof query[key] !== 'string' || !Number.isInteger(n) || n < 1 || n > max) {
      errors[key] = `Must be an integer between 1 and ${max}`;
    } else {
      out[key] = n;
    }
  }

  if (Object.keys(errors).length) throw validationError(errors);
  return out;
}
