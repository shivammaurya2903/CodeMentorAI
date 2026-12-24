const config = require('./config');
const { logger } = require('./lib/logger');
const { createApp } = require('./app');
const { startWorkers, stopWorkers } = require('./workers');
const { closeQueues } = require('./services/queue');
const { disconnectPrisma } = require('./db/prisma');
const { closeRedis } = require('./db/redis');

const app = createApp();
const disableInlineWorkers = process.env.DISABLE_BULLMQ_WORKERS === 'true';

async function main() {
  if (!disableInlineWorkers) {
    await startWorkers().catch((error) => {
      logger.warn({ err: { message: error.message } }, 'Background workers not started; async queue endpoints may stay pending');
    });
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port, env: config.env }, 'CodeMentorAI backend started');
  });

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await stopWorkers().catch(() => {});
      await closeQueues().catch(() => {});
      await disconnectPrisma().catch(() => {});
      await closeRedis().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

if (require.main === module) {
  main().catch((error) => {
    logger.error({ err: { message: error.message, stack: error.stack } }, 'Fatal startup failure');
    process.exit(1);
  });
}

module.exports = app;
module.exports.app = app;
module.exports.main = main;
