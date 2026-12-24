jest.mock('../db/prisma', () => ({ getPrisma: jest.fn() }));
jest.mock('../services/repository/access', () => ({ getAccessibleRepository: jest.fn() }));
jest.mock('../services/fixes/sandboxRunner', () => ({
  runNodeSyntaxCheck: jest.fn(),
  describeUnavailableRunner: jest.fn((kind) => ({
    runner: kind,
    status: 'NOT_RUN',
    exitCode: null,
    timedOut: false,
    durationMs: 0,
    output: 'runner unavailable in test',
    metadata: { isolated: true },
    startedAt: new Date(),
    finishedAt: new Date(),
  })),
  SAFE_CANDIDATE_NAMES: new Map([['js', 'candidate.js'], ['mjs', 'candidate.mjs'], ['cjs', 'candidate.cjs']]),
}));

const { getPrisma } = require('../db/prisma');
const { getAccessibleRepository } = require('../services/repository/access');
const { runNodeSyntaxCheck } = require('../services/fixes/sandboxRunner');

function basePrisma() {
  return {
    finding: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
    findingEvent: { create: jest.fn() },
    repositoryGrant: { findMany: jest.fn(), count: jest.fn() },
    scanRun: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(), create: jest.fn() },
    patchProposal: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), update: jest.fn(), create: jest.fn() },
    patchCheck: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    patchExecution: { create: jest.fn() },
    indexedFile: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
    session: { deleteMany: jest.fn() },
    chatSession: { deleteMany: jest.fn() },
    aIUsage: { deleteMany: jest.fn() },
    webhookDelivery: { deleteMany: jest.fn() },
    repositorySnapshot: { findMany: jest.fn(), deleteMany: jest.fn() },
    $transaction: jest.fn(async (ops) => Promise.all(ops)),
  };
}

describe('Security finding lifecycle', () => {
  let prisma;
  const securityService = require('../services/security/securityService');

  beforeEach(() => {
    prisma = basePrisma();
    getPrisma.mockReturnValue(prisma);
    jest.clearAllMocks();
    getPrisma.mockReturnValue(prisma);
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'repo1' }, grant: { userId: 'u1' } });
  });

  test('transitions finding status and records history + audit log', async () => {
    const finding = {
      id: 'f1', findingKey: 'key1', repositoryId: 'repo1', snapshotId: 's1', scanRunId: null, analyzerRunId: null,
      severity: 'high', category: 'security', cwe: 'CWE-79', owasp: 'A03', title: 'XSS', filePath: 'src/a.js',
      startLine: 2, endLine: 2, evidence: 'x', impact: 'y', recommendation: 'z', confidence: 'medium',
      verificationStatus: 'NOT_VALIDATED', status: 'OPEN', provenance: {}, createdAt: new Date(), updatedAt: new Date(),
    };
    prisma.finding.findUnique.mockResolvedValue(finding);
    prisma.finding.update.mockResolvedValue({ ...finding, status: 'RESOLVED' });
    prisma.findingEvent.create.mockResolvedValue({ id: 'e1', findingId: 'f1', fromStatus: 'new', toStatus: 'fixed', createdAt: new Date() });

    const result = await securityService.updateFindingStatus({ userId: 'u1', findingId: 'f1', status: 'fixed', note: 'patched', requestId: 'req1' });
    expect(prisma.finding.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'f1' }, data: expect.objectContaining({ status: 'RESOLVED' }) }));
    expect(prisma.findingEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ findingId: 'f1', fromStatus: 'new', toStatus: 'fixed', note: 'patched' }),
    }));
    expect(result.lifecycleStatus).toBe('fixed');
    expect(result.finding.cwe).toBe('CWE-79');
    await expect(securityService.updateFindingStatus({ userId: 'u1', findingId: 'f1', status: 'bogus' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  test('lists, filters and groups findings with stable dedupe metadata', async () => {
    prisma.finding.findMany.mockResolvedValue([
      { id: 'f1', findingKey: 'k1', repositoryId: 'repo1', severity: 'high', category: 'security', cwe: 'CWE-79', owasp: 'A03', title: 'XSS', filePath: 'src/a.js', status: 'OPEN', createdAt: new Date() },
      { id: 'f2', findingKey: 'k2', repositoryId: 'repo1', severity: 'low', category: 'quality', cwe: null, owasp: null, title: 'Style', filePath: 'src/b.js', status: 'RESOLVED', createdAt: new Date() },
    ]);
    const result = await securityService.listFindings('u1', { repositoryId: 'repo1', groupBy: 'severity' });
    expect(result.total).toBe(2);
    expect(result.groups).toEqual({ high: 1, low: 1 });
    expect(result.counts.byLifecycle).toEqual({ new: 1, fixed: 1 });
    expect(result.deduplication).toContain('stable findingKey');
    expect(getAccessibleRepository).toHaveBeenCalledWith('u1', 'repo1');
  });

  test('summary separates no findings, partial, failed and complete states without claiming secure', async () => {
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'repo1' }, grant: { userId: 'u1' } });
    prisma.scanRun.findMany.mockResolvedValue([]);
    prisma.finding.findMany.mockResolvedValue([]);

    prisma.scanRun.findFirst.mockResolvedValue({
      id: 'scan1', status: 'COMPLETED', tool: 'static-security', snapshotId: 's1', createdAt: new Date(),
      coverage: { filesAvailable: 10, filesScanned: 10, truncated: false, excerptOnly: true, toolStatuses: {} },
    });
    let summary = await securityService.getSecuritySummary('u1', 'repo1');
    expect(summary.classification).toBe('partial_scan');
    expect(summary.secureClaim).toBe(false);

    prisma.scanRun.findFirst.mockResolvedValue({
      id: 'scan1', status: 'COMPLETED', tool: 'static-security', snapshotId: 's1', createdAt: new Date(),
      coverage: { filesAvailable: 10, filesScanned: 10, truncated: false, excerptOnly: false, toolStatuses: {} },
    });
    summary = await securityService.getSecuritySummary('u1', 'repo1');
    expect(summary.classification).toBe('no_findings');
    expect(summary.secureClaim).toBe(false);
    expect(summary.reason).toContain('not a guarantee');

    prisma.scanRun.findFirst.mockResolvedValue({
      id: 'scan2', status: 'FAILED', tool: 'static-security', snapshotId: 's1', createdAt: new Date(), coverage: {}, error: 'boom',
    });
    summary = await securityService.getSecuritySummary('u1', 'repo1');
    expect(summary.classification).toBe('scan_failed');

    prisma.scanRun.findFirst.mockResolvedValue({
      id: 'scan3', status: 'COMPLETED', tool: 'static-security', snapshotId: 's1', createdAt: new Date(),
      coverage: { filesAvailable: 10, filesScanned: 10, truncated: false, excerptOnly: false, toolStatuses: { semgrep: { status: 'unavailable' } } },
    });
    summary = await securityService.getSecuritySummary('u1', 'repo1');
    expect(summary.classification).toBe('partial_scan');
    expect(summary.reason).toContain('external tool problem');
  });
});

describe('Verified patch workflow', () => {
  let prisma;
  const verificationService = require('../services/fixes/verificationService');
  const githubPrService = require('../services/fixes/githubPrService');

  function proposal(overrides = {}) {
    return {
      id: 'p1', repositoryId: 'repo1', snapshotId: 's1', userId: 'u1', findingId: null,
      filePath: 'src/a.js', diff: '--- a/src/a.js\n+++ b/src/a.js\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
      originalHash: 'orig', proposedHash: 'prop', proposedCode: 'const a = 2;', reason: 'fix',
      risk: 'low', confidence: 'medium', status: 'PROPOSED', createdAt: new Date(), updatedAt: new Date(),
      approvedAt: null, approvedByUserId: null, checks: [], executions: [], finding: null,
      snapshot: { id: 's1', commitSha: 'abcdef1234567890', repositoryId: 'repo1' },
      repository: {
        id: 'repo1', fullName: 'owner/repo', defaultBranch: 'main',
        installation: { id: 'inst1', status: 'ACTIVE', permissions: { contents: 'write', pull_requests: 'write' } },
      },
      ...overrides,
    };
  }

  beforeEach(() => {
    prisma = basePrisma();
    getPrisma.mockReturnValue(prisma);
    jest.clearAllMocks();
    getPrisma.mockReturnValue(prisma);
    getAccessibleRepository.mockResolvedValue({ repository: { id: 'repo1' }, grant: { userId: 'u1' } });
    runNodeSyntaxCheck.mockResolvedValue({
      runner: 'node-check', status: 'PASSED', exitCode: 0, timedOut: false, durationMs: 10,
      output: 'Syntax check passed in isolated process.', metadata: { isolated: true },
      startedAt: new Date(), finishedAt: new Date(),
    });
    prisma.patchExecution.create.mockResolvedValue({});
  });

  test('verification reports syntax-only state and never fully verified', async () => {
    const prop = proposal();
    prisma.patchProposal.findUnique
      .mockResolvedValueOnce(prop) // initial load
      .mockResolvedValueOnce({
        ...prop,
        risk: 'low',
        checks: [
          { id: 'c1', checkType: 'PATH_VALIDATION', status: 'PASSED', output: 'ok', createdAt: new Date() },
          { id: 'c2', checkType: 'SNAPSHOT_BINDING', status: 'PASSED', output: 'ok', createdAt: new Date() },
          { id: 'c3', checkType: 'SYNTAX', status: 'PASSED', output: 'ok', createdAt: new Date() },
          { id: 'c4', checkType: 'LINT', status: 'NOT_RUN', output: 'n/a', createdAt: new Date() },
          { id: 'c5', checkType: 'UNIT_TEST', status: 'NOT_RUN', output: 'n/a', createdAt: new Date() },
        ],
        executions: [{ id: 'e1', runner: 'node-check', status: 'PASSED', createdAt: new Date() }],
      });
    prisma.indexedFile.findFirst.mockResolvedValue({ path: 'src/a.js', excerpt: 'const a = 1;' });
    prisma.patchCheck.findFirst.mockResolvedValue(null);
    prisma.patchCheck.create.mockResolvedValue({ id: 'c' });
    prisma.patchCheck.findMany.mockResolvedValue([
      { checkType: 'PATH_VALIDATION', status: 'PASSED' },
      { checkType: 'SNAPSHOT_BINDING', status: 'PASSED' },
      { checkType: 'SYNTAX', status: 'PASSED' },
      { checkType: 'LINT', status: 'NOT_RUN' },
      { checkType: 'UNIT_TEST', status: 'NOT_RUN' },
    ]);
    prisma.patchProposal.update.mockResolvedValue({});

    const result = await verificationService.verifyPatch({ userId: 'u1', proposalId: 'p1', requestId: 'req1' });
    expect(result.verification.state).toBe('syntax_validated');
    expect(result.verification.fullyVerified).toBe(false);
    expect(result.verification.tests).toBe('NOT_RUN');
    expect(prisma.patchCheck.create).toHaveBeenCalledTimes(5);
    expect(prisma.patchExecution.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ patchId: 'p1', runner: 'node-check', status: 'PASSED' }),
    }));
    expect(prisma.patchProposal.update).toHaveBeenCalled();
  });

  test('verification rejects traversal paths with failed path check', async () => {
    const prop = proposal({ filePath: '../outside.js' });
    prisma.patchProposal.findUnique
      .mockResolvedValueOnce(prop)
      .mockResolvedValueOnce({ ...prop, checks: [{ checkType: 'PATH_VALIDATION', status: 'FAILED' }, { checkType: 'SYNTAX', status: 'PASSED' }] });
    prisma.indexedFile.findFirst.mockResolvedValue(null);
    prisma.patchCheck.findFirst.mockResolvedValue(null);
    prisma.patchCheck.create.mockResolvedValue({ id: 'c' });
    prisma.patchCheck.findMany.mockResolvedValue([
      { checkType: 'PATH_VALIDATION', status: 'FAILED' },
      { checkType: 'SNAPSHOT_BINDING', status: 'FAILED' },
      { checkType: 'SYNTAX', status: 'PASSED' },
      { checkType: 'UNIT_TEST', status: 'NOT_RUN' },
    ]);
    prisma.patchProposal.update.mockResolvedValue({});

    const result = await verificationService.verifyPatch({ userId: 'u1', proposalId: 'p1' });
    expect(result.verification.state).toBe('rejected');
    expect(result.verification.failedChecks).toEqual(expect.arrayContaining(['PATH_VALIDATION', 'SNAPSHOT_BINDING']));
    expect(result.verification.fullyVerified).toBe(false);
  });

  test('approval is blocked when verification checks failed', async () => {
    prisma.patchProposal.findUnique.mockResolvedValue(proposal({
      checks: [{ checkType: 'SYNTAX', status: 'FAILED' }],
    }));
    await expect(verificationService.approvePatch({ userId: 'u1', proposalId: 'p1', approve: true }))
      .rejects.toMatchObject({ code: 'PATCH_VERIFICATION_FAILED' });
    expect(prisma.patchProposal.update).not.toHaveBeenCalled();
  });

  test('approval is blocked when no verification checks exist', async () => {
    prisma.patchProposal.findUnique.mockResolvedValue(proposal({ checks: [] }));
    await expect(verificationService.approvePatch({ userId: 'u1', proposalId: 'p1', approve: true }))
      .rejects.toMatchObject({ code: 'PATCH_NOT_VERIFIED' });
    expect(prisma.patchProposal.update).not.toHaveBeenCalled();
  });

  test('approval persists approved state after passing checks', async () => {
    prisma.patchProposal.findUnique.mockResolvedValue(proposal({
      checks: [
        { checkType: 'PATH_VALIDATION', status: 'PASSED' },
        { checkType: 'SNAPSHOT_BINDING', status: 'PASSED' },
        { checkType: 'SYNTAX', status: 'PASSED' },
        { checkType: 'UNIT_TEST', status: 'NOT_RUN' },
      ],
    }));
    prisma.patchProposal.update.mockResolvedValue({ id: 'p1', status: 'ACCEPTED' });
    const result = await verificationService.approvePatch({ userId: 'u1', proposalId: 'p1', approve: true, requestId: 'r' });
    expect(result.proposal.status).toBe('ACCEPTED');
    expect(prisma.patchProposal.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'p1' },
      data: expect.objectContaining({ status: 'ACCEPTED', approvedByUserId: 'u1' }),
    }));
    expect(result.verification.state).toBe('syntax_validated');
  });

  test('github pull request creation requires explicit confirmation', async () => {
    await expect(githubPrService.createPullRequestForProposal({ userId: 'u1', proposalId: 'p1', requestId: 'r' }))
      .rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
  });
});

describe('Maintenance job', () => {
  test('prunes expired ephemeral records and old snapshots', async () => {
    const config = require('../config');
    config.databaseUrl = 'mysql://test:test@localhost:3306/test';
    const prisma = basePrisma();
    getPrisma.mockReturnValue(prisma);
    prisma.session.deleteMany.mockResolvedValue({ count: 2 });
    prisma.chatSession.deleteMany.mockResolvedValue({ count: 3 });
    prisma.aIUsage.deleteMany.mockResolvedValue({ count: 4 });
    prisma.webhookDelivery.deleteMany.mockResolvedValue({ count: 1 });
    prisma.repositorySnapshot.findMany.mockResolvedValue([
      { id: 's-old', repositoryId: 'repo1' },
      { id: 's-older', repositoryId: 'repo1' },
      { id: 's-other', repositoryId: 'repo2' },
    ]);
    prisma.repositorySnapshot.deleteMany.mockResolvedValue({ count: 1 });
    const { runMaintenanceJob } = require('../jobs/maintenanceJobs');
    const result = await runMaintenanceJob();
    expect(result.pruned).toMatchObject({ sessions: 2, chatSessions: 3, aiUsage: 4, webhookDeliveries: 1, oldSnapshots: 1 });
  });
});
