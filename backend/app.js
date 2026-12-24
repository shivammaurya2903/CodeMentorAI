const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const config = require('./config');
const { requestId } = require('./lib/logger');
const { attachAuth, requireAuth, requireCsrf } = require('./middleware/auth');
const { notFoundHandler, errorHandler } = require('./middleware/error');

const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/v1/auth');
const repoRoutes = require('./routes/v1/repositories');
const analysisRoutes = require('./routes/v1/analysis');
const chatRoutes = require('./routes/v1/chat');
const fixesRoutes = require('./routes/v1/fixes');
const prRoutes = require('./routes/v1/pullRequests');
const mentorRoutes = require('./routes/v1/mentor');
const learningRoutes = require('./routes/v1/learning');
const analyticsRoutes = require('./routes/v1/analytics');
const webhookRoutes = require('./routes/v1/webhooks');
const aiRoutes = require('./routes/v1/ai');
const securityRoutes = require('./routes/v1/security');
const legacyRoutes = require('./routes/legacy');

function createApp() {
  const app = express();
  app.set('trust proxy', config.security.trustProxy ? 1 : false);
  app.disable('x-powered-by');
  app.use(requestId());
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (config.frontendOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id', 'Authorization', 'Idempotency-Key'],
  }));

  // Webhook must see raw body for signature verification and is not session-CSRF protected.
  app.use('/api/v1/webhooks', express.raw({ type: '*/*', limit: config.limits.webhookBody }), webhookRoutes);

  app.use(express.json({ limit: config.limits.jsonBody }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  // Legacy cookie-session support is dev/test only. In production the legacy
  // surface is retired and sessions use the signed, DB/Redis-backed service;
  // this avoids the express-session MemoryStore fallback in production.
  if (!config.isProduction) {
    app.use(session({
      name: 'connect.sid',
      secret: config.session.secret || 'dev-legacy-session-secret',
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        maxAge: 24 * 60 * 60 * 1000,
      },
    }));
  }
  app.use(attachAuth);

  app.use('/', healthRoutes);
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/repositories', requireAuth, requireCsrf, repoRoutes);
  app.use('/api/v1/analysis', requireAuth, requireCsrf, analysisRoutes);
  app.use('/api/v1/chat', requireAuth, requireCsrf, chatRoutes);
  app.use('/api/v1/fixes', requireAuth, requireCsrf, fixesRoutes);
  app.use('/api/v1/pull-requests', requireAuth, requireCsrf, prRoutes);
  app.use('/api/v1/mentor', requireAuth, requireCsrf, mentorRoutes);
  app.use('/api/v1/learning', requireAuth, requireCsrf, learningRoutes);
  app.use('/api/v1/analytics', requireAuth, requireCsrf, analyticsRoutes);
  app.use('/api/v1/ai', requireAuth, requireCsrf, aiRoutes);
  app.use('/api/v1/security', requireAuth, requireCsrf, securityRoutes);

  // Legacy compatibility surface (to be removed after frontend migration).
  app.use('/api', legacyRoutes);

  // Legacy top-level GitHub OAuth entrypoints (preserve existing frontend links).
  app.get('/auth/github', (req, res) => {
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    const redirectQuery = /(^|&)hasV2=/.test(query) ? query : query ? `${query}&hasV2=1` : 'hasV2=1';
    res.redirect(`/api/v1/auth/github/start?${redirectQuery}`);
  });
  app.get('/auth/github/callback', (req, res) => {
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1) : '';
    const redirectQuery = /(^|&)hasV2=/.test(query) ? query : query ? `${query}&hasV2=1` : 'hasV2=1';
    res.redirect(`/api/v1/auth/github/callback?${redirectQuery}`);
  });

  const frontendDist = path.join(__dirname, '..', 'frontend', 'dist');
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/health')) return next();
      return res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}


module.exports = { createApp };




