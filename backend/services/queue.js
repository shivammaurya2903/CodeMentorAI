const crypto = require('crypto');
const config = require('../config');

const queues = new Map();
const processors = new Map();
let sharedConnection = null;

class MemoryJob {
  constructor(id, name, data, opts = {}) {
    this.id = id;
    this.name = name;
    this.data = data;
    this.opts = opts;
    this.state = 'waiting';
    this.attemptsMade = 0;
    this.returnvalue = null;
    this.failedReason = null;
    this.createdAt = new Date();
    this.finishedAt = null;
  }

  async getState() {
    return this.state;
  }

  async remove() {
    return undefined;
  }
}

class MemoryQueue {
  constructor(name) {
    this.name = name;
    this.jobs = new Map();
  }

  async add(name, data, opts = {}) {
    const id = opts.jobId || crypto.randomUUID();
    const existing = this.jobs.get(id);
    if (existing) return existing;
    const job = new MemoryJob(id, name, data, opts);
    this.jobs.set(id, job);
    queueMicrotask(() => this._run(job).catch(() => {}));
    return job;
  }

  async _run(job) {
    const processor = processors.get(this.name);
    if (!processor) return;
    job.state = 'active';
    job.attemptsMade += 1;
    try {
      job.returnvalue = await processor(job);
      job.state = 'completed';
      job.finishedAt = new Date();
    } catch (error) {
      job.failedReason = error.message;
      job.state = 'failed';
      job.finishedAt = new Date();
    }
  }

  async getJob(id) {
    return this.jobs.get(String(id)) || null;
  }

  async close() {
    this.jobs.clear();
  }
}

function stableId(input) {
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 40);
}

function getConnection() {
  if (config.isTest || !config.redisUrl) return null;
  if (!sharedConnection) {
    const Redis = require('ioredis');
    sharedConnection = new Redis(config.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
    sharedConnection.on('error', () => {});
  }
  return sharedConnection;
}

function getQueue(name) {
  if (queues.has(name)) return queues.get(name);
  const connection = getConnection();
  let queue;
  if (connection && !config.isTest) {
    const { Queue } = require('bullmq');
    queue = new Queue(name, {
      connection,
      prefix: config.queue.prefix,
      defaultJobOptions: {
        attempts: config.queue.attempts,
        backoff: { type: 'exponential', delay: config.queue.backoffMs },
        removeOnComplete: config.queue.removeOnComplete,
        removeOnFail: config.queue.removeOnFail,
      },
    });
  } else {
    queue = new MemoryQueue(name);
  }
  queues.set(name, queue);
  return queue;
}

function jobIdFor(queueName, jobName, data) {
  return `${config.queue.prefix}:${queueName}:${jobName}:${stableId([
    data.userId || null,
    data.repositoryId || null,
    data.snapshotId || null,
    data.ref || null,
    data.dataVersion || null,
    data.idempotencyKey || null,
  ])}`;
}

async function enqueueJob(queueName, jobName, data, options = {}) {
  const queue = getQueue(queueName);
  const job = await queue.add(jobName, data, {
    ...(options.jobId ? { jobId: options.jobId } : {}),
    ...(options.delay ? { delay: options.delay } : {}),
  });
  return {
    id: job.id,
    name: job.name,
    state: 'queued',
    queue: queueName,
  };
}

function normalizeJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    name: job.name,
    data: job.data || {},
    state: job.state || null,
    attemptsMade: job.attemptsMade || 0,
    returnvalue: job.returnvalue ?? null,
    failedReason: job.failedReason || null,
    createdAt: job.createdAt || null,
  };
}

async function getJob(queueName, jobId) {
  const queue = getQueue(queueName);
  const job = await queue.getJob(String(jobId));
  if (!job) return null;
  const normalized = normalizeJob(job);
  if (typeof job.getState === 'function') normalized.state = await job.getState();
  return normalized;
}

function registerMemoryProcessor(queueName, processor) {
  processors.set(queueName, processor);
}

async function closeQueues() {
  await Promise.all(Array.from(queues.values()).map((queue) => queue.close().catch(() => {})));
  queues.clear();
  processors.clear();
  if (sharedConnection) {
    await sharedConnection.quit().catch(() => sharedConnection.disconnect());
    sharedConnection = null;
  }
}

module.exports = {
  QUEUE_INDEX: 'repository-index',
  QUEUE_SCAN: 'repository-scan',
  QUEUE_VERIFY: 'patch-verify',
  QUEUE_AI: 'ai-tasks',
  QUEUE_MAINTENANCE: 'maintenance',
  JOB_INDEX_REPOSITORY: 'index-repository',
  JOB_SCAN_REPOSITORY: 'scan-repository',
  JOB_VERIFY_PATCH: 'verify-patch',
  JOB_GENERATE_DOCUMENTATION: 'generate-documentation',
  JOB_MAINTENANCE_RUN: 'maintenance-run',
  jobIdFor,
  getQueue,
  getConnection,
  enqueueJob,
  getJob,
  registerMemoryProcessor,
  closeQueues,
  MemoryQueue,
};
