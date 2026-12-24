const { AppError } = require('../lib/errors');
const { logger } = require('../lib/logger');

function notFoundHandler(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.path}`, 404, 'NOT_FOUND'));
}

function errorHandler(err, req, res, _next) {
  const isAppError = err instanceof AppError;
  const status = isAppError ? err.status : 500;
  const code = isAppError ? err.code : 'INTERNAL_ERROR';
  const safeMessage = isAppError ? err.message : 'An internal error occurred';

  if (status >= 500) {
    logger.error({ reqId: req.id, method: req.method, path: req.originalUrl, err: { message: err.message, code: err.code, stack: err.stack } }, 'Unhandled request error');
  } else {
    logger.warn({ reqId: req.id, method: req.method, path: req.originalUrl, code, status, message: err.message }, 'Request error');
  }

  const payload = {
    success: false,
    code,
    message: safeMessage,
    error: {
      code,
      message: safeMessage,
      ...(err.details ? { details: err.details } : {}),
    },
  };
  const state = err.details?.state || aiStateForCode(code);
  if (state) {
    payload.state = state;
    payload.error.state = state;
  }
  if (req.id) payload.error.requestId = req.id;
  res.status(status).json(payload);
}

function aiStateForCode(code) {
  if (!code) return null;
  if (code === 'AI_DISABLED') return 'disabled';
  if (code === 'AI_NOT_CONFIGURED' || code === 'AI_PROVIDER_UNSUPPORTED' || code === 'POLICY_DENIED' || code === 'CONSENT_REQUIRED') return 'unavailable';
  if (['AI_REQUEST_FAILED', 'AI_INVALID_RESPONSE', 'AI_INVALID_PATCH', 'AI_AUTH_FAILED', 'AI_EMPTY_RESPONSE', 'AI_RATE_LIMITED', 'AI_INVALID_JSON'].includes(code)) return 'failed';
  return null;
}

module.exports = { notFoundHandler, errorHandler, aiStateForCode };
