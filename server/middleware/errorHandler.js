import { AppError } from '../lib/errors.js';

// Unique constraints → friendly 409s (names match 001_init.sql).
const UNIQUE_VIOLATIONS = {
  projects_name_lower_key: {
    code: 'PROJECT_NAME_TAKEN',
    message: 'A project with this name already exists',
    field: 'name',
  },
  dependencies_project_name_key: {
    code: 'DEPENDENCY_EXISTS',
    message: 'This package is already tracked in the project',
    field: 'name',
  },
  users_email_lower_key: {
    code: 'EMAIL_TAKEN',
    message: 'An account with this email already exists',
    field: 'email',
  },
};

// Postgres error classes that mean "database unreachable", plus Node socket errors.
const DB_DOWN = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', '57P01', '57P03']);

/** Turn any thrown value into an AppError with a safe, client-facing message. */
function toAppError(err) {
  if (err instanceof AppError) return err;

  // express.json() body-parser errors
  if (err.type === 'entity.parse.failed') return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (err.type === 'entity.too.large') return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (err.expose && err.status >= 400 && err.status < 500) return new AppError(err.status, 'BAD_REQUEST', err.message);

  // PostgreSQL errors (https://www.postgresql.org/docs/current/errcodes-appendix.html)
  if (err.code === '23505') {
    const known = UNIQUE_VIOLATIONS[err.constraint];
    return known
      ? new AppError(409, known.code, known.message, { [known.field]: known.message })
      : new AppError(409, 'CONFLICT', 'Resource already exists');
  }
  if (err.code === '23503') return new AppError(404, 'NOT_FOUND', 'Referenced resource does not exist');
  if (err.code === '23514' || err.code === '22001') {
    return new AppError(400, 'VALIDATION_ERROR', 'A value is outside the allowed range');
  }
  if (DB_DOWN.has(err.code) || err.code?.startsWith?.('08') || /timeout exceeded when trying to connect/i.test(err.message)) {
    return new AppError(503, 'DB_UNAVAILABLE', 'Database is unavailable, try again shortly');
  }

  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  const appErr = toAppError(err);
  if (appErr.status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}`, err);

  const body = { code: appErr.code, message: appErr.message };
  if (appErr.fields) body.fields = appErr.fields;
  res.status(appErr.status).json({ error: body });
}

export function apiNotFound(req, res) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.originalUrl}` } });
}
