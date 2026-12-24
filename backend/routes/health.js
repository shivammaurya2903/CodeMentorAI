const express = require('express');
const config = require('../config');
const { success } = require('../lib/errors');
const { getPrisma } = require('../db/prisma');
const { getStore } = require('../db/redis');

const router = express.Router();

router.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    version: 'v2',
  });
});

router.get('/health/readiness', async (_req, res) => {
  const checks = {
    config: true,
    database: null,
    redis: null,
    aiProvider: config.ai.provider !== 'mock' ? Boolean(config.ai.provider) : true,
  };
  let ready = true;

  if (config.databaseUrl) {
    try {
      await getPrisma().$queryRawUnsafe('SELECT 1');
      checks.database = 'ok';
    } catch (e) {
      checks.database = 'error';
      ready = false;
    }
  } else {
    checks.database = config.isProduction ? 'missing' : 'not_configured';
    if (config.isProduction) ready = false;
  }

  if (config.redisUrl) {
    try {
      const store = getStore();
      await store.ping();
      checks.redis = 'ok';
    } catch {
      checks.redis = 'error';
      ready = false;
    }
  } else {
    checks.redis = config.isProduction ? 'missing' : 'memory';
  }

  const status = ready ? 'ready' : 'not_ready';
  res.status(ready ? 200 : 503).json({
    status,
    timestamp: new Date().toISOString(),
    checks,
  });
});

module.exports = router;
