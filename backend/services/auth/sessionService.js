const config = require('../../config');
const { getPrisma } = require('../../db/prisma');
const { getStore } = require('../../db/redis');
const {
  randomToken,
  deriveSessionKeyHash,
  encodeKeyId,
  signCookieToken,
  verifySignedCookieToken,
  timingSafeEqualString,
  hmacBase64Url,
  hashWithPepper,
} = require('../../lib/crypto');
const { unauthorized, AppError } = require('../../lib/errors');

const REDIS_SESSION_PREFIX = 'sess:';
const touchCache = new Map();

function redisSessionKey(sessionKeyId) {
  return `${REDIS_SESSION_PREFIX}${sessionKeyId}`;
}

function sessionKeyId(token) {
  const digest = deriveSessionKeyHash(token, config.session.pepper);
  return encodeKeyId(digest, config.session.keyVersion);
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: config.session.cookieSecure,
    sameSite: config.session.cookieSameSite,
    path: config.security.sessionCookiePath,
    maxAge: config.session.ttlMs,
  };
}

function readTokenFromRequest(req) {
  const raw = req.cookies ? req.cookies[config.session.cookieName] : null;
  if (!raw) return null;
  return verifySignedCookieToken(raw, config.session.secret);
}

async function createSession(userId, meta = {}) {
  const prisma = getPrisma();
  const store = getStore();
  const token = randomToken(32);
  const keyId = sessionKeyId(token);
  const now = Date.now();
  const expiresAt = new Date(now + config.session.ttlMs);
  const csrfToken = randomToken(24);

  const session = await prisma.session.create({
    data: {
      sessionKeyHash: keyId,
      userId,
      expiresAt,
      authTime: new Date(now),
      lastSeenAt: new Date(now),
      ipHash: meta.ip ? hashWithPepper(meta.ip, config.session.pepper) : null,
      userAgentHash: meta.userAgent ? hashWithPepper(meta.userAgent, config.session.pepper) : null,
    },
  });

  const payload = {
    sessionId: session.id,
    userId,
    csrfToken,
    authTime: session.authTime.toISOString(),
    expiresAt: expiresAt.toISOString(),
    keyVersion: config.session.keyVersion,
  };
  const ttlSeconds = Math.max(1, Math.floor(config.session.ttlMs / 1000));
  await store.set(redisSessionKey(keyId), JSON.stringify(payload), ttlSeconds);

  return {
    token,
    cookieValue: signCookieToken(token, config.session.secret),
    csrfToken,
    session,
    cookieOptions: cookieOptions(),
  };
}

function attachSessionCookie(res, created) {
  res.cookie(config.session.cookieName, created.cookieValue, created.cookieOptions);
}

function clearSessionCookie(res) {
  const options = cookieOptions();
  delete options.maxAge;
  res.clearCookie(config.session.cookieName, options);
}

async function loadSession(req) {
  const token = readTokenFromRequest(req);
  if (!token) return null;

  const keyId = sessionKeyId(token);
  const prisma = getPrisma();
  const store = getStore();

  let session;
  try {
    session = await prisma.session.findUnique({ where: { sessionKeyHash: keyId } });
  } catch (error) {
    throw new AppError('Session dependency unavailable', 503, 'SESSION_STORE_UNAVAILABLE');
  }
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;

  let rawPayload;
  try {
    rawPayload = await store.get(redisSessionKey(keyId));
  } catch (error) {
    throw new AppError('Session cache unavailable', 503, 'SESSION_CACHE_UNAVAILABLE');
  }
  if (!rawPayload) {
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(rawPayload);
  } catch {
    return null;
  }
  if (!payload || payload.sessionId !== session.id || payload.userId !== session.userId) {
    return null;
  }

  const throttleKey = `${session.id}:${keyId}`;
  const lastTouch = touchCache.get(throttleKey) || 0;
  if (Date.now() - lastTouch > 60 * 1000) {
    touchCache.set(throttleKey, Date.now());
    prisma.session
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }

  return {
    session,
    payload,
    keyId,
    csrfToken: payload.csrfToken,
  };
}

async function revokeSession(session, keyId) {
  const prisma = getPrisma();
  const store = getStore();
  await prisma.session.updateMany({
    where: { id: session.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (keyId) {
    try {
      await store.del(redisSessionKey(keyId));
    } catch {
      // DB revocation is authoritative; cache will expire.
    }
  }
  touchCache.delete(session.id);
}

async function revokeByToken(req) {
  const token = readTokenFromRequest(req);
  if (!token) return false;
  const keyId = sessionKeyId(token);
  const prisma = getPrisma();
  const store = getStore();
  const session = await prisma.session.findUnique({ where: { sessionKeyHash: keyId } });
  if (session) {
    await revokeSession(session, keyId);
    return true;
  }
  try {
    await store.del(redisSessionKey(keyId));
  } catch {
    // ignore
  }
  return false;
}

async function rotateSession(req, userId, meta = {}) {
  const current = await loadSession(req).catch(() => null);
  if (current) {
    await revokeSession(current.session, current.keyId);
  }
  return createSession(userId, meta);
}

function verifyCsrf(req) {
  const header = req.headers[config.security.csrfHeader] || req.headers['csrf-token'];
  if (!req.auth?.csrfToken || !header) return false;
  return timingSafeEqualString(String(header), String(req.auth.csrfToken));
}

function generateCsrfForSession(sessionToken) {
  return hmacBase64Url(sessionToken, config.session.csrfSecret);
}

function requireAuth(req, res, next) {
  loadSession(req)
    .then((auth) => {
      if (!auth) return next(unauthorized('Authentication required'));
      req.auth = auth;
      req.userId = auth.session.userId;
      return next();
    })
    .catch(next);
}

function requireCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.auth) return next(unauthorized('Authentication required'));
  if (!verifyCsrf(req)) {
    return next(new AppError('Invalid or missing CSRF token', 403, 'CSRF_TOKEN_INVALID'));
  }
  return next();
}

module.exports = {
  cookieOptions,
  createSession,
  attachSessionCookie,
  clearSessionCookie,
  loadSession,
  revokeSession,
  revokeByToken,
  rotateSession,
  verifyCsrf,
  generateCsrfForSession,
  requireAuth,
  requireCsrf,
  sessionKeyId,
  redisSessionKey,
  readTokenFromRequest,
};
