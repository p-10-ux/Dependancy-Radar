import { validationError } from '../lib/errors.js';
import { assertPlainObject, readString, rejectUnknownKeys } from './helpers.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readPassword(obj, errors, { min = 1 } = {}) {
  const value = obj.password;
  if (value === undefined || value === null) {
    errors.password = 'Required';
    return undefined;
  }
  if (typeof value !== 'string') {
    errors.password = 'Must be a string';
    return undefined;
  }
  if (value.length < min) {
    errors.password = min === 1 ? 'Must not be empty' : `Must be at least ${min} characters`;
    return undefined;
  }
  if (value.length > 128) {
    errors.password = 'Must be at most 128 characters';
    return undefined;
  }
  return value;
}

export function validateSignup(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, ['name', 'email', 'password'], errors);

  const name = readString(body, 'name', errors, { required: true, max: 100 });
  const email = readString(body, 'email', errors, { required: true, max: 254 });
  if (email && !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address';
  const password = readPassword(body, errors, { min: 8 });

  if (Object.keys(errors).length) throw validationError(errors);
  return { name, email: email.toLowerCase(), password };
}

export function validateLogin(body) {
  assertPlainObject(body);
  const errors = {};
  rejectUnknownKeys(body, ['email', 'password'], errors);

  const email = readString(body, 'email', errors, { required: true, max: 254 });
  if (email && !EMAIL_RE.test(email)) errors.email = 'Enter a valid email address';
  const password = readPassword(body, errors, { min: 1 });

  if (Object.keys(errors).length) throw validationError(errors);
  return { email: email.toLowerCase(), password };
}
