const { getPrisma } = require('../db/prisma');

jest.mock('../db/prisma', () => ({ getPrisma: jest.fn() }));
jest.mock('../services/repository/access', () => ({
  getAccessibleRepository: jest.fn(),
}));
jest.mock('../services/ai/gateway', () => ({
  chatWithAI: jest.fn(),
  explainCode: jest.fn(),
}));
jest.mock('../services/intelligence/repositoryService', () => ({
  createSnapshot: jest.fn(),
  getSnapshotIndex: jest.fn(),
}));
jest.mock('../services/analysis/securityAnalyzer', () => ({
  runStaticSecurityScan: jest.fn(() => []),
}));
jest.mock('../services/analysis/performanceAnalyzer', () => ({
  runStaticPerformanceScan: jest.fn(() => []),
}));

const { getAccessibleRepository } = require('../services/repository/access');
const aiGateway = require('../services/ai/gateway');
const { createSnapshot, getSnapshotIndex } = require('../services/intelligence/repositoryService');
const { runStaticSecurityScan } = require('../services/analysis/securityAnalyzer');
const mentorService = require('../services/mentor/mentorService');
const learningService = require('../services/learning/learningService');
const analyticsService = require('../services/analytics/analyticsService');
const queue = require('../services/queue');
const { scanRepositoryJob } = require('../jobs/repositoryJobs');
const { processJob, registerInMemoryProcessors } = require('../workers');

function makePrisma() {
  return {
    mentorSession: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    mentorMessage: { create: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    finding: { findMany: jest.fn(), upsert: jest.fn() },
    developerPattern: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    },
    learningTask: {
      upsert: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
    },
    repositoryGrant: { findMany: jest.fn(), count: jest.fn() },
    repositorySnapshot: { findMany: jest.fn(), findFirst: jest.fn() },
    scanRun: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
    analyzerRun: { create: jest.fn(), update: jest.fn() },
    findingEvidence: { create: jest.fn() },
    pullRequestReview: { count: jest.fn(), findMany: jest.fn() },
    aIUsage: { findMany: jest.fn() },
    patchProposal: { findMany: jest.fn() },
    $transaction: jest.fn(async (ops) => Promise.all(ops)),
  };
}

describe('V2 durable flows', () => {
  let prisma;
  beforeEach(() => {
    prisma = makePrisma();
    getPrisma.mockReturnValue(prisma);
    jest.clearAllMocks();
    getPrisma.mockReturnValue(prisma);
  });

  test('mentor session create/list/message uses persisted records', async () => {
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'repo1' } });
    prisma.mentorSession.create.mockResolvedValue({ id: 'ms1', userId: 'u1', repositoryId: 'repo1', topic: 'auth', title: 'auth', level: 'beginner', status: 'ACTIVE', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'), archivedAt: null });
    prisma.mentorSession.findMany.mockResolvedValue([{ id: 'ms1', userId: 'u1', repositoryId: 'repo1', topic: 'auth', title: 'auth', level: 'beginner', status: 'ACTIVE', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'), archivedAt: null }]);
    prisma.mentorSession.findFirst.mockResolvedValue({ id: 'ms1', userId: 'u1', repositoryId: 'repo1', topic: 'auth', title: 'auth', level: 'beginner', status: 'ACTIVE', createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'), archivedAt: null, messages: [{ id: 'm0', role: 'user', content: 'hi', citations: [], createdAt: new Date('2026-01-01') }] });
    aiGateway.chatWithAI.mockResolvedValue({ message: 'answer', meta: { provider: 'mock' } });
    prisma.mentorMessage.create.mockResolvedValue({});
    prisma.mentorSession.update.mockResolvedValue({ id: 'ms1', updatedAt: new Date('2026-01-02') });

    const created = await mentorService.createSession('u1', { repositoryId: 'repo1', topic: 'auth' });
    expect(created.id).toBe('ms1');
    const listed = await mentorService.listSessions('u1');
    expect(listed).toHaveLength(1);
    const msg = await mentorService.appendMessage('u1', 'ms1', { message: 'What is auth?' });
    expect(msg.answer).toBe('answer');
    expect(aiGateway.chatWithAI).toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  test('learning opt-in gates derivation and challenge submit persists task', async () => {
    prisma.user.findUnique.mockResolvedValue({ learningOptIn: false });
    await expect(learningService.derivePatterns('u1')).rejects.toMatchObject({ code: 'FORBIDDEN' });

    prisma.user.findUnique.mockResolvedValue({ learningOptIn: true });
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'repo1' } });
    prisma.finding.findMany.mockResolvedValue([
      { id: 'f1', repositoryId: 'repo1', snapshotId: 's1', category: 'security', title: 'SQL injection', severity: 'high', status: 'ACKNOWLEDGED', verificationStatus: 'NOT_VALIDATED', filePath: 'a.js', updatedAt: new Date() },
    ]);
    prisma.developerPattern.upsert.mockResolvedValue({ id: 'p1' });
    prisma.learningTask.upsert.mockResolvedValue({ id: 't1' });
    const derived = await learningService.derivePatterns('u1', { repositoryId: 'repo1' });
    expect(derived.scannedFindings).toBe(1);
    expect(prisma.developerPattern.upsert).toHaveBeenCalled();

    prisma.learningTask.upsert.mockResolvedValue({ id: 't2' });
    const result = await learningService.submitChallenge('u1', 'ch-1', 'function x(v){ if(!v) return null; return v; }');
    expect(result.passed).toBe(true);
    expect(result.taskId).toBe('t2');
  });

  test('analytics overview aggregates accessible repository data', async () => {
    prisma.repositoryGrant.findMany.mockResolvedValue([{ repositoryId: 'repo1' }]);
    prisma.repositoryGrant.count.mockResolvedValue(1);
    prisma.repositorySnapshot.findMany.mockResolvedValue([{ status: 'COMPLETED', truncated: false, createdAt: new Date() }]);
    prisma.scanRun.findMany.mockResolvedValue([{ status: 'COMPLETED', type: 'SECURITY', createdAt: new Date() }]);
    prisma.finding.findMany.mockResolvedValue([{ severity: 'high', status: 'OPEN', verificationStatus: 'NOT_VALIDATED', createdAt: new Date() }]);
    prisma.patchProposal.findMany.mockResolvedValue([{ status: 'PROPOSED', createdAt: new Date() }]);
    prisma.pullRequestReview.count.mockResolvedValue(0);
    prisma.aIUsage.findMany.mockResolvedValue([{ provider: 'groq', taskType: 'chat', status: 'ok', inputTokens: 10, outputTokens: 20, latencyMs: 5, estimatedCost: 0 }]);
    prisma.mentorSession.findMany.mockResolvedValue([{ level: 'beginner', updatedAt: new Date() }]);
    prisma.learningTask.findMany.mockResolvedValue([{ status: 'COMPLETED', type: 'CHALLENGE', completedAt: new Date() }]);

    const out = await analyticsService.overview('u1', {});
    expect(out.overview.accessibleRepositories).toBe(1);
    expect(out.overview.findings.total).toBe(1);
    expect(out.overview.aiUsage.requests).toBe(1);
    expect(out.overview.aiUsage.inputTokens).toBe(10);
  });
});

describe('Queue and jobs', () => {
  let prisma;
  beforeEach(async () => {
    prisma = makePrisma();
    getPrisma.mockReturnValue(prisma);
    jest.clearAllMocks();
    getPrisma.mockReturnValue(prisma);
    await queue.closeQueues();
  });

  afterAll(async () => {
    await queue.closeQueues();
  });

  test('memory queue enqueues and processes registered jobs', async () => {
    queue.registerMemoryProcessor(queue.QUEUE_INDEX, async (job) => ({ ok: true, ref: job.data.ref }));
    const job = await queue.enqueueJob(queue.QUEUE_INDEX, queue.JOB_INDEX_REPOSITORY, { userId: 'u1', repositoryId: 'r1', ref: 'main' });
    await new Promise((r) => setTimeout(r, 10));
    const stored = await queue.getJob(queue.QUEUE_INDEX, job.id);
    expect(stored.state).toBe('completed');
    expect(stored.returnvalue.ok).toBe(true);
  });

  test('scan job validates authorization and persists analyzer results', async () => {
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'r1', dataVersion: 2 }, grant: { userId: 'u1' } });
    prisma.repositorySnapshot.findFirst.mockResolvedValue({ id: 's1', repositoryId: 'r1', commitSha: 'abc', status: 'COMPLETED' });
    getSnapshotIndex.mockResolvedValue({
      fileMap: new Map([['src/a.js', { path: 'src/a.js', content: 'eval(x)', lines: 1 }]]),
    });
    runStaticSecurityScan.mockReturnValue([{ ruleId: 'SEC_EVAL', title: 'eval', severity: 'high', category: 'security', file: 'src/a.js', line: 1, evidence: 'eval(x)', fix: 'no' }]);
    prisma.scanRun.create.mockResolvedValue({ id: 'scan1' });
    prisma.analyzerRun.create.mockResolvedValue({ id: 'ar1' });
    prisma.finding.upsert.mockResolvedValue({ id: 'f1' });
    prisma.findingEvidence.create.mockResolvedValue({ id: 'e1' });
    prisma.analyzerRun.update.mockResolvedValue({});
    prisma.scanRun.update.mockResolvedValue({});

    const result = await scanRepositoryJob({ userId: 'u1', repositoryId: 'r1', snapshotId: 's1', dataVersion: 2, types: ['SECURITY'] });
    expect(result.results[0].findings).toBe(1);
    expect(prisma.finding.upsert).toHaveBeenCalled();
    expect(prisma.scanRun.update).toHaveBeenCalled();
  });

  test('worker processJob handles index job', async () => {
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'r1', dataVersion: 1 }, grant: { userId: 'u1' } });
    createSnapshot.mockResolvedValue({ id: 's1', commitSha: 'abc123', ref: 'main', status: 'COMPLETED', filesTotal: 1, filesProcessed: 1, filesSkipped: 0, truncated: false });
    registerInMemoryProcessors();
    const result = await processJob({ name: queue.JOB_INDEX_REPOSITORY, data: { userId: 'u1', repositoryId: 'r1', ref: 'main', dataVersion: 1 } });
    expect(result.snapshotId).toBe('s1');
    expect(createSnapshot).toHaveBeenCalledWith('r1', 'u1', { ref: 'main' });
  });
});
