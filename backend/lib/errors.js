class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = undefined) {
    super(message);
    this.name = 'AppError';
    this.status = statusCode;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.expose = statusCode < 500;
  }
}

function notFound(message = 'Resource not found') {
  return new AppError(message, 404, 'NOT_FOUND');
}

function forbidden(message = 'Forbidden') {
  return new AppError(message, 403, 'FORBIDDEN');
}

function unauthorized(message = 'Authentication required') {
  return new AppError(message, 401, 'UNAUTHENTICATED');
}

function validationError(message = 'Invalid request', details) {
  return new AppError(message, 400, 'VALIDATION_ERROR', details);
}

function conflict(message = 'Conflict') {
  return new AppError(message, 409, 'CONFLICT');
}

function unsupported(message = 'Unsupported operation') {
  return new AppError(message, 422, 'UNSUPPORTED');
}

function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function success(data = null, meta = undefined) {
  return { success: true, data, ...(meta ? { meta } : {}) };
}

function failure(code, message, details = undefined) {
  return { success: false, error: { code, message, ...(details ? { details } : {}) } };
}

module.exports = {
  AppError,
  asyncHandler,
  success,
  failure,
  notFound,
  forbidden,
  unauthorized,
  validationError,
  conflict,
  unsupported,
};
