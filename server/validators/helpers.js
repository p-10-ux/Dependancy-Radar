import { badRequest } from '../lib/errors.js';

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function assertPlainObject(value, label = 'Request body') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest('INVALID_BODY', `${label} must be a JSON object`);
  }
}

/** Record an error for every key not in `allowed`. */
export function rejectUnknownKeys(obj, allowed, errors, prefix = '') {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors[prefix + key] = 'Unknown field';
  }
}

/**
 * Validate an optional/required string field.
 * Returns the trimmed value, or undefined if absent (or invalid — check `errors`).
 */
export function readString(obj, key, errors, { required = false, max, allowNewlines = false, prefix = '' }) {
  const value = obj[key];
  const field = prefix + key;

  if (value === undefined || value === null) {
    if (required) errors[field] = 'Required';
    return undefined;
  }
  if (typeof value !== 'string') {
    errors[field] = 'Must be a string';
    return undefined;
  }

  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    errors[field] = 'Must not be empty';
    return undefined;
  }
  if (max !== undefined && trimmed.length > max) {
    errors[field] = `Must be at most ${max} characters`;
    return undefined;
  }
  if (CONTROL_CHARS.test(trimmed) || (!allowNewlines && /[\r\n\t]/.test(trimmed))) {
    errors[field] = 'Contains invalid characters';
    return undefined;
  }
  return trimmed;
}

export function readEnum(obj, key, allowedValues, errors, { prefix = '' } = {}) {
  const value = obj[key];
  if (value === undefined || value === null) return undefined;
  if (!allowedValues.includes(value)) {
    errors[prefix + key] = `Must be one of: ${allowedValues.join(', ')}`;
    return undefined;
  }
  return value;
}

/** Copy only the keys whose value is defined. */
export function compact(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

/** Parse a route :id param. Only positive integers are accepted. */
export function parseId(raw, label = 'id') {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,15}$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw badRequest('INVALID_ID', `${label} must be a positive integer`);
  }
  return Number(raw);
}
