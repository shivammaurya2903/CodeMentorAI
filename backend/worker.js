/**
 * Standalone background worker entrypoint for container deployments.
 * The API process should run with DISABLE_BULLMQ_WORKERS=true when this worker
 * is deployed separately.
 */
const { logger } = require('./lib/logger');
const { startWorkers, stopWorkers } = require('./workers');
const { closeQueues } = require('./services/queue');
const { disconnectPrisma, connectPrisma } = require('./db/prisma');
const { closeRedis } = require('./db/redis');

const heartbeat = setInterval(() => {
  logger.info({ worker: true }, 'Worker heartbeat');
}, 60 * 1000);
if (heartbeat.unref) heartbeat.unref();

async function main() {
  await connectPrisma().catch((error) => logger.warn({ err: { message: error.message } }, 'Worker could not connect to database'));
  const result = await startWorkers();
  logger.info({ mode: result.mode }, 'CodeMentorAI worker started');

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Worker shutting down');
    await stopWorkers().catch(() => {});
    await closeQueues().catch(() => {});
    await disconnectPrisma().catch(() => {});
    await closeRedis().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  main().catch((error) => {
    logger.error({ err: { message: error.message, stack: error.stack } }, 'Fatal worker startup failure');
    process.exit(1);
  });
}

module.exports = { main };
