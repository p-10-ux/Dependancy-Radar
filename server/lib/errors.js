/**
 * An error that maps directly to an HTTP response:
 *   { error: { code, message, fields? } }
 */
export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (fields && Object.keys(fields).length > 0) this.fields = fields;
  }
}

export const badRequest = (code, message, fields) => new AppError(400, code, message, fields);
export const validationError = (fields) =>
  new AppError(400, 'VALIDATION_ERROR', 'One or more fields are invalid', fields);
export const notFound = (message = 'Resource not found') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code, message, fields) => new AppError(409, code, message, fields);
