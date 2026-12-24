const config = require('../config');
const { unauthorized, AppError } = require('../lib/errors');
const { loadSession, verifyCsrf } = require('../services/auth/sessionService');
const { getPrisma } = require('../db/prisma');

async function attachAuth(req, _res, next) {
  try {
    const auth = await loadSession(req).catch((error) => {
      if (!config.isProduction) return null;
      throw error;
    });
    req.auth = auth;
    req.userId = auth?.session?.userId || null;
    if (auth?.session?.userId && config.databaseUrl) {
      const user = await getPrisma().user.findUnique({ where: { id: auth.session.userId } });
      req.user = user;
    } else {
      req.user = null;
    }
    return next();
  } catch (error) {
    if (!config.isProduction) {
      req.auth = null;
      req.userId = null;
      req.user = null;
      return next();
    }
    return next(error);
  }
}

function requireAuth(req, _res, next) {
  if (!req.auth || !req.userId) return next(unauthorized('Authentication required'));
  return next();
}

function requireCsrf(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (config.isTest && process.env.DISABLE_CSRF_FOR_TESTS === 'true') return next();
  if (!req.auth) {
    // Legacy/test compatibility: unauthenticated requests have no session cookie to protect.
    // v1 private routes still enforce requireAuth.
    if (!config.isProduction) return next();
    return next(unauthorized('Authentication required'));
  }
  if (!verifyCsrf(req)) {
    return next(new AppError('Invalid or missing CSRF token', 403, 'CSRF_TOKEN_INVALID'));
  }
  return next();
}

module.exports = { attachAuth, requireAuth, requireCsrf };
