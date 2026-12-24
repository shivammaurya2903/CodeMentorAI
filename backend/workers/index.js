const config = require('../config');
const { logger } = require('../lib/logger');
const {
  getConnection,
  registerMemoryProcessor,
  QUEUE_INDEX,
  QUEUE_SCAN,
  QUEUE_VERIFY,
  QUEUE_AI,
  QUEUE_MAINTENANCE,
  JOB_INDEX_REPOSITORY,
  JOB_SCAN_REPOSITORY,
  JOB_VERIFY_PATCH,
  JOB_GENERATE_DOCUMENTATION,
  JOB_MAINTENANCE_RUN,
} = require('../services/queue');
const { indexRepositoryJob, scanRepositoryJob } = require('../jobs/repositoryJobs');
const { runMaintenanceJob } = require('../jobs/maintenanceJobs');
const { documentationJob } = require('../jobs/aiJobs');

let workers = [];
let started = false;
let maintenanceTimer = null;

async function verifyPatchJob(payload = {}) {
  const { verifyPatch } = require('../services/fixes/verificationService');
  const userId = String(payload.userId || '');
  const proposalId = String(payload.proposalId || '');
  if (!userId || !proposalId) throw new Error('verify-patch job requires userId and proposalId');
  const result = await verifyPatch({ userId, proposalId, requestId: payload.requestId || null });
  return {
    proposalId,
    verification: result.verification,
    risk: result.risk,
    checks: (result.proposal.checks || []).map((check) => ({ checkType: check.checkType, status: check.status })),
  };
}

async function processJob(job) {
  if (job.name === JOB_INDEX_REPOSITORY) return indexRepositoryJob(job.data || {});
  if (job.name === JOB_SCAN_REPOSITORY) return scanRepositoryJob(job.data || {});
  if (job.name === JOB_VERIFY_PATCH) return verifyPatchJob(job.data || {});
  if (job.name === JOB_GENERATE_DOCUMENTATION) return documentationJob(job.data || {});
  if (job.name === JOB_MAINTENANCE_RUN) return runMaintenanceJob(job.data || {});
  throw new Error(`Unknown job type: ${job.name}`);
}

function registerInMemoryProcessors() {
  registerMemoryProcessor(QUEUE_INDEX, processJob);
  registerMemoryProcessor(QUEUE_SCAN, processJob);
  registerMemoryProcessor(QUEUE_VERIFY, processJob);
  registerMemoryProcessor(QUEUE_AI, processJob);
  registerMemoryProcessor(QUEUE_MAINTENANCE, processJob);
}

function startMaintenanceSchedule() {
  if (maintenanceTimer) return;
  const intervalMs = Math.max(60 * 60 * 1000, Number(config.retention.maintenanceIntervalMs || 0) || 24 * 60 * 60 * 1000);
  maintenanceTimer = setInterval(() => {
    const { enqueueJob, jobIdFor } = require('../services/queue');
    const jobData = { requestId: `maintenance-${Date.now()}` };
    enqueueJob(QUEUE_MAINTENANCE, JOB_MAINTENANCE_RUN, jobData, {
      jobId: jobIdFor(QUEUE_MAINTENANCE, JOB_MAINTENANCE_RUN, jobData),
    }).catch((error) => logger.warn({ err: { message: error.message } }, 'Maintenance enqueue failed'));
  }, intervalMs);
  if (maintenanceTimer.unref) maintenanceTimer.unref();
}

async function startWorkers() {
  if (started) return { started: true, mode: workers.length ? 'bullmq' : 'memory' };
  registerInMemoryProcessors();
  startMaintenanceSchedule();

  const connection = getConnection();
  if (!connection || config.isTest || process.env.DISABLE_BULLMQ_WORKERS === 'true') {
    started = true;
    return { started: true, mode: 'memory' };
  }

  const { Worker } = require('bullmq');
  const common = { connection, prefix: config.queue.prefix };
  const definitions = [
    { queue: QUEUE_INDEX, concurrency: config.queue.indexConcurrency },
    { queue: QUEUE_SCAN, concurrency: config.queue.scanConcurrency },
    { queue: QUEUE_VERIFY, concurrency: config.queue.verifyConcurrency },
    { queue: QUEUE_AI, concurrency: config.queue.aiConcurrency },
    { queue: QUEUE_MAINTENANCE, concurrency: 1 },
  ];
  for (const definition of definitions) {
    const worker = new Worker(definition.queue, processJob, {
      ...common,
      concurrency: definition.concurrency,
      lockDuration: 120000,
    });
    worker.on('failed', (job, err) => {
      logger.warn({ queue: definition.queue, jobId: job?.id, err: { message: err?.message } }, 'Queue job failed');
    });
    worker.on('completed', (job) => {
      logger.info({ queue: definition.queue, jobId: job?.id, name: job?.name }, 'Queue job completed');
    });
    workers.push(worker);
  }
  started = true;
  logger.info({ mode: 'bullmq', queues: definitions.map((definition) => definition.queue) }, 'Background workers started');
  return { started: true, mode: 'bullmq' };
}

async function stopWorkers() {
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer);
    maintenanceTimer = null;
  }
  await Promise.all(workers.map((worker) => worker.close().catch(() => {})));
  workers = [];
  started = false;
}

module.exports = { startWorkers, stopWorkers, processJob, registerInMemoryProcessors, verifyPatchJob };
