const express = require('express');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const { listAccessibleRepositories, getAccessibleRepository } = require('../../services/repository/access');
const { createSnapshot, getSnapshotIndex, compareSnapshots } = require('../../services/intelligence/repositoryService');
const { buildArchitectureGraph, analyzeImpact } = require('../../services/intelligence/architectureGraph');
const { analyzeArchitecture } = require('../../services/analysis/architectureAnalyzer');
const { generateProjectHealthScorecard } = require('../../services/reporting/healthDashboardService');
const githubClient = require('../../services/github/client');
const { setupInstallation, revokeGrant } = require('../../services/github/installationService');
const { getStore } = require('../../db/redis');
const { enqueueJob, getJob, jobIdFor, QUEUE_INDEX, QUEUE_SCAN, QUEUE_AI, JOB_INDEX_REPOSITORY, JOB_SCAN_REPOSITORY, JOB_GENERATE_DOCUMENTATION } = require('../../services/queue');
const { recordAudit } = require('../../services/audit/auditService');

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
  const repositories = await listAccessibleRepositories(req.userId);
  res.json(success({ repositories }));
}));

router.post('/installations/:installationId/sync', asyncHandler(async (req, res) => {
  const result = await setupInstallation(req.params.installationId, req.userId);
  res.json(success(result));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const full = await getPrisma().repository.findUnique({
    where: { id: repository.id },
    include: { installation: true, snapshots: { orderBy: { createdAt: 'desc' }, take: 5 } },
  });
  res.json(success({ repository: { ...full, githubRepoId: String(full.githubRepoId) } }));
}));

router.post('/:id/index', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const mode = String(req.query.mode || req.body?.mode || (process.env.QUEUE_ASYNC === 'true' ? 'async' : 'sync')).toLowerCase();
  if (mode === 'sync') {
    const snapshot = await createSnapshot(repository.id, req.userId, { ref: req.body?.ref || repository.defaultBranch });
    return res.status(202).json(success({
      snapshotId: snapshot.id,
      commitSha: snapshot.commitSha,
      ref: snapshot.ref,
      status: snapshot.status,
      filesTotal: snapshot.filesTotal,
      filesProcessed: snapshot.filesProcessed,
      filesSkipped: snapshot.filesSkipped,
      truncated: snapshot.truncated,
      reason: snapshot.reason,
      indexedAt: snapshot.indexedAt,
      mode: 'sync',
    }));
  }

  const jobData = {
    userId: req.userId,
    repositoryId: repository.id,
    ref: req.body?.ref || repository.defaultBranch,
    dataVersion: repository.dataVersion,
    requestId: req.id,
  };
  const job = await enqueueJob(QUEUE_INDEX, JOB_INDEX_REPOSITORY, jobData, {
    jobId: jobIdFor(QUEUE_INDEX, JOB_INDEX_REPOSITORY, jobData),
  });
  return res.status(202).json(success({
    jobId: job.id,
    status: job.state,
    repositoryId: repository.id,
    ref: jobData.ref,
    mode: 'async',
  }));
}));

router.get('/:id/index/jobs/:jobId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const job = await getJob(QUEUE_INDEX, req.params.jobId);
  if (!job || String(job.data?.repositoryId) !== repository.id || String(job.data?.userId) !== req.userId) {
    throw new AppError('Index job not found', 404, 'NOT_FOUND');
  }
  res.json(success({ job }));
}));

router.post('/:id/scan', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = req.body?.snapshotId
    ? await getPrisma().repositorySnapshot.findFirst({ where: { id: String(req.body.snapshotId), repositoryId: repository.id } })
    : await getPrisma().repositorySnapshot.findFirst({ where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } }, orderBy: { createdAt: 'desc' } });
  if (!snapshot) throw new AppError('Repository must be indexed before scanning', 409, 'REPOSITORY_NOT_INDEXED');
  const jobData = {
    userId: req.userId,
    repositoryId: repository.id,
    snapshotId: snapshot.id,
    dataVersion: repository.dataVersion,
    types: Array.isArray(req.body?.types) ? req.body.types : undefined,
    requestId: req.id,
  };
  const job = await enqueueJob(QUEUE_SCAN, JOB_SCAN_REPOSITORY, jobData, {
    jobId: jobIdFor(QUEUE_SCAN, JOB_SCAN_REPOSITORY, jobData),
  });
  res.status(202).json(success({ jobId: job.id, status: job.state, snapshotId: snapshot.id, mode: 'async' }));
}));

router.get('/:id/scan/jobs/:jobId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const job = await getJob(QUEUE_SCAN, req.params.jobId);
  if (!job || String(job.data?.repositoryId) !== repository.id || String(job.data?.userId) !== req.userId) {
    throw new AppError('Scan job not found', 404, 'NOT_FOUND');
  }
  res.json(success({ job }));
}));

router.get('/:id/snapshots', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshots = await getPrisma().repositorySnapshot.findMany({
    where: { repositoryId: repository.id },
    orderBy: { createdAt: 'desc' },
    take: 25,
    include: { _count: { select: { files: true, symbols: true, edges: true } } },
  });
  res.json(success({ snapshots }));
}));

router.get('/:id/snapshots/latest', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id },
    orderBy: { createdAt: 'desc' },
  });
  res.json(success({ snapshot }));
}));

router.get('/:id/snapshots/:snapshotId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { id: req.params.snapshotId, repositoryId: repository.id },
    include: { _count: { select: { files: true, symbols: true, edges: true } } },
  });
  if (!snapshot) throw new AppError('Snapshot not found', 404, 'NOT_FOUND');
  res.json(success({ snapshot }));
}));

router.get('/:id/tree', asyncHandler(async (req, res) => {
  const { repository, installation } = await getAccessibleRepository(req.userId, req.params.id);
  const [owner, repo] = repository.fullName.split('/');
  const tree = await githubClient.getRepositoryTree(installation.installationId, owner, repo, req.query.ref || repository.defaultBranch);
  const files = tree.tree
    .filter((n) => n.type === 'blob')
    .filter((n) => !n.path.includes('node_modules/') && !n.path.includes('.git/'))
    .slice(0, 5000)
    .map((n) => ({ path: n.path, sha: n.sha, size: n.size || 0 }));
  res.json(success({ repositoryId: repository.id, commitSha: tree.commitSha, ref: tree.ref, truncated: tree.truncated, files }));
}));

router.get('/:id/file', asyncHandler(async (req, res) => {
  const filePath = String(req.query.path || '');
  if (!filePath || filePath.includes('..') || filePath.startsWith('/')) {
    throw new AppError('Invalid file path', 400, 'VALIDATION_ERROR');
  }
  const { repository, installation } = await getAccessibleRepository(req.userId, req.params.id);
  const [owner, repo] = repository.fullName.split('/');
  const content = await githubClient.getFileAtRef(installation.installationId, owner, repo, filePath, req.query.ref || repository.defaultBranch);
  res.json(success({ path: filePath, content, ref: req.query.ref || repository.defaultBranch }));
}));

router.post('/:id/search', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const query = String(req.body.query || '').trim();
  if (!query) throw new AppError('query is required', 400, 'VALIDATION_ERROR');
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed before searching', 409, 'REPOSITORY_NOT_INDEXED');
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const files = await getPrisma().indexedFile.findMany({
    where: { snapshotId: snapshot.id, indexStatus: 'INDEXED' },
    select: { path: true, excerpt: true, language: true, lineCount: true },
    take: 500,
  });
  const symbols = await getPrisma().codeSymbol.findMany({
    where: { snapshotId: snapshot.id },
    select: { name: true, kind: true, startLine: true, fileId: true, signature: true, file: { select: { path: true } } },
    take: 1000,
  });
  const results = [];
  for (const file of files) {
    const hay = `${file.path}\n${file.excerpt || ''}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (file.path.toLowerCase().includes(term)) score += 5;
      if ((file.excerpt || '').toLowerCase().includes(term)) score += 2;
    }
    if (score > 0) {
      const snippetLine = (file.excerpt || '').split('\n').find((l) => terms.some((t) => l.toLowerCase().includes(t))) || file.path;
      results.push({ type: 'file', filePath: file.path, line: 1, snippet: snippetLine.slice(0, 200), score, language: file.language });
    }
  }
  for (const symbol of symbols) {
    const hay = `${symbol.name} ${symbol.signature || ''}`.toLowerCase();
    const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 6 : 0), 0);
    if (score > 0) {
      results.push({ type: 'symbol', filePath: symbol.file?.path || '', line: symbol.startLine, snippet: `${symbol.kind} ${symbol.name}`, score, symbolType: symbol.kind });
    }
  }
  results.sort((a, b) => b.score - a.score);
  res.json(success({ snapshotId: snapshot.id, commitSha: snapshot.commitSha, query, results: results.slice(0, 30) }));
}));

router.get('/:id/architecture', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = req.query.snapshotId
    ? await getPrisma().repositorySnapshot.findFirst({ where: { id: String(req.query.snapshotId), repositoryId: repository.id } })
    : await getPrisma().repositorySnapshot.findFirst({
      where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
      orderBy: { createdAt: 'desc' },
    });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const legacy = analyzeArchitecture(index);
  const graph = buildArchitectureGraph({
    files: Array.from(index.fileMap.values()),
    symbols: index.symbols,
    edges: index.edges,
  });
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    indexCoverage: {
      truncated: snapshot.truncated,
      filesTotal: snapshot.filesTotal,
      filesProcessed: snapshot.filesProcessed,
      filesSkipped: snapshot.filesSkipped,
      filesFailed: snapshot.filesFailed,
      filesUnsupported: snapshot.filesUnsupported,
      excerptOnly: true,
    },
    ...legacy,
    modules: Array.from(new Set(Array.from(index.fileMap.keys()).map((p) => p.split('/')[0]).filter(Boolean))).slice(0, 50),
    dependencyHotspots: graph.coupling.map((item) => ({ name: item.path, count: item.total })),
    circularDependencies: graph.circularDependencies,
    coupling: graph.coupling,
    routes: graph.routes,
    dbModels: graph.dbModels,
    components: graph.components,
    externalModules: graph.externalModules,
    graph: { nodes: graph.nodes, edges: graph.edges },
    summary: graph.summary,
  }));
}));

router.get('/:id/architecture/graph', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const graph = buildArchitectureGraph({
    files: Array.from(index.fileMap.values()),
    symbols: index.symbols,
    edges: index.edges,
  });
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    truncated: snapshot.truncated,
    ...graph,
  }));
}));

router.get('/:id/api', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const graph = buildArchitectureGraph({ files: Array.from(index.fileMap.values()), symbols: index.symbols, edges: index.edges });
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    routeDefinitions: index.routeDefinitions,
    outboundApiCalls: graph.apiCalls,
    note: 'Route definitions are extracted from indexed source files; coverage is limited to files included in the snapshot.',
  }));
}));

router.get('/:id/database', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const schemaFiles = Array.from(index.fileMap.keys()).filter((p) => /\.prisma$|migrations?\/|schema\.(?:sql|prisma)$/i.test(p));
  const rawSqlFiles = Array.from(index.fileMap.entries()).filter(([path]) => /\.sql$/i.test(path)).map(([path, file]) => ({ path, excerpt: (file.content || '').slice(0, 4000) }));
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    models: index.dbModels,
    schemaFiles,
    sqlFiles: rawSqlFiles.slice(0, 25),
    note: index.dbModels.length ? 'Models and SQL files are derived from indexed repository evidence.' : 'No database models were detected in the indexed excerpt window.',
  }));
}));

router.get('/:id/debt', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const scorecard = generateProjectHealthScorecard(index);
  const openFindings = await getPrisma().finding.findMany({
    where: { repositoryId: repository.id, status: { in: ['OPEN', 'ACKNOWLEDGED', 'DEFERRED'] } },
    select: { severity: true, category: true, title: true, filePath: true },
    take: 500,
  });
  const severityWeight = { critical: 10, high: 5, medium: 2, low: 1 };
  const findingDebt = openFindings.reduce((acc, finding) => acc + (severityWeight[String(finding.severity).toLowerCase()] || 1), 0);
  res.json(success({
    snapshotId: snapshot.id,
    commitSha: snapshot.commitSha,
    debt: {
      score: Math.min(100, 100 - scorecard.scores.codeQuality),
      findingDebtPoints: findingDebt,
      openFindings: openFindings.length,
      items: scorecard.topRecommendations,
      categories: scorecard.scores,
      coverage: { excerptOnly: true, filesProcessed: snapshot.filesProcessed, truncated: snapshot.truncated },
    },
  }));
}));

router.post('/:id/impact', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const { filePath } = req.body || {};
  if (!filePath) throw new AppError('filePath is required', 400, 'VALIDATION_ERROR');
  const snapshot = await getPrisma().repositorySnapshot.findFirst({
    where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (!snapshot) throw new AppError('Repository must be indexed first', 409, 'REPOSITORY_NOT_INDEXED');
  const index = await getSnapshotIndex(snapshot.id);
  const impact = analyzeImpact({
    filePath: String(filePath),
    edges: index.edges,
    files: Array.from(index.fileMap.values()),
    symbols: index.symbols,
    tests: index.tests,
  });
  res.json(success({ snapshotId: snapshot.id, commitSha: snapshot.commitSha, ...impact, coverage: { excerptOnly: true, truncated: snapshot.truncated } }));
}));

router.post('/:id/compare', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const { fromSnapshotId, toSnapshotId } = req.body || {};
  if (!fromSnapshotId || !toSnapshotId) throw new AppError('fromSnapshotId and toSnapshotId are required', 400, 'VALIDATION_ERROR');
  const comparison = await compareSnapshots(repository.id, fromSnapshotId, toSnapshotId);
  res.json(success(comparison));
}));

router.post('/:id/docs', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const jobData = {
    userId: req.userId,
    repositoryId: repository.id,
    snapshotId: req.body?.snapshotId ? String(req.body.snapshotId) : null,
    docType: req.body?.docType ? String(req.body.docType) : 'readme',
    filePath: req.body?.filePath ? String(req.body.filePath) : '',
    requestId: req.id,
  };
  if (jobData.snapshotId) {
    const snapshot = await getPrisma().repositorySnapshot.findFirst({ where: { id: jobData.snapshotId, repositoryId: repository.id } });
    if (!snapshot) throw new AppError('Snapshot not found for repository', 404, 'NOT_FOUND');
  }
  const job = await enqueueJob(QUEUE_AI, JOB_GENERATE_DOCUMENTATION, jobData, {
    jobId: jobIdFor(QUEUE_AI, JOB_GENERATE_DOCUMENTATION, { ...jobData, dataVersion: repository.dataVersion }),
  });
  res.status(202).json(success({ jobId: job.id, status: job.state, mode: 'async', note: 'Generated documentation is a draft and is never written to GitHub automatically.' }));
}));

router.get('/:id/docs/jobs/:jobId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const job = await getJob(QUEUE_AI, req.params.jobId);
  if (!job || String(job.data?.repositoryId) !== repository.id || String(job.data?.userId) !== req.userId) {
    throw new AppError('Documentation job not found', 404, 'NOT_FOUND');
  }
  res.json(success({ job }));
}));

router.get('/:id/grants', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id, { managerOnly: true });
  const grants = await getPrisma().repositoryGrant.findMany({
    where: { repositoryId: repository.id, revokedAt: null },
    include: { user: { select: { id: true, login: true, name: true, avatarUrl: true } } },
    orderBy: { grantedAt: 'asc' },
  });
  res.json(success({
    grants: grants.map((grant) => ({
      id: grant.id,
      userId: grant.userId,
      login: grant.user?.login || null,
      name: grant.user?.name || null,
      avatarUrl: grant.user?.avatarUrl || null,
      role: grant.role,
      grantedAt: grant.grantedAt,
    })),
  }));
}));

router.post('/:id/grants', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id, { managerOnly: true });
  const login = String(req.body?.login || '').trim();
  const role = String(req.body?.role || 'GRANTEE').toUpperCase();
  if (!login) throw new AppError('login is required', 400, 'VALIDATION_ERROR');
  if (!['GRANTEE', 'MANAGER'].includes(role)) throw new AppError('role must be GRANTEE or MANAGER', 400, 'VALIDATION_ERROR');
  const target = await getPrisma().user.findUnique({ where: { login } });
  if (!target) throw new AppError('User has not signed in to CodeMentorAI yet', 404, 'USER_NOT_FOUND');
  if (target.id === req.userId) throw new AppError('Cannot modify your own grant through this endpoint', 400, 'VALIDATION_ERROR');
  const grant = await getPrisma().repositoryGrant.upsert({
    where: { repositoryId_userId: { repositoryId: repository.id, userId: target.id } },
    update: { role, revokedAt: null, grantedBy: req.userId },
    create: { repositoryId: repository.id, userId: target.id, role, grantedBy: req.userId },
  });
  await recordAudit({
    actorUserId: req.userId,
    action: 'REPOSITORY_GRANT_UPSERTED',
    resourceType: 'RepositoryGrant',
    resourceId: grant.id,
    requestId: req.id,
    metadata: { repositoryId: repository.id, targetUserId: target.id, role },
  });
  res.status(201).json(success({ grant: { id: grant.id, repositoryId: grant.repositoryId, userId: grant.userId, role: grant.role, grantedAt: grant.grantedAt } }));
}));

router.post('/:id/grants/:userId/revoke', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.id);
  const result = await revokeGrant({
    repositoryId: repository.id,
    targetUserId: req.params.userId,
    actorUserId: req.userId,
    requestId: req.id,
  });
  res.json(success(result));
}));

router.delete('/:id/data', asyncHandler(async (req, res) => {
  const prisma = getPrisma();
  const { repository, installation } = await getAccessibleRepository(req.userId, req.params.id, { managerOnly: true });
  const confirmation = String(req.body?.confirmation || '');
  if (confirmation !== repository.fullName && confirmation !== repository.id) {
    throw new AppError('Deletion confirmation must match repository full name or ID', 400, 'CONFIRMATION_REQUIRED');
  }
  const idempotencyKey = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']) : null;
  if (idempotencyKey) {
    const existing = await prisma.dataDeletionRecord.findUnique({ where: { idempotencyKey } });
    if (existing) return res.json(success({ deletion: existing, idempotent: true }));
  }
  const result = await prisma.$transaction(async (tx) => {
    const grants = await tx.repositoryGrant.count({ where: { repositoryId: repository.id, revokedAt: null } });
    const deletedSnapshots = await tx.repositorySnapshot.count({ where: { repositoryId: repository.id } });
    await tx.scanRun.deleteMany({ where: { repositoryId: repository.id } });
    await tx.finding.deleteMany({ where: { repositoryId: repository.id } });
    await tx.patchProposal.deleteMany({ where: { repositoryId: repository.id } });
    await tx.chatSession.deleteMany({ where: { repositoryId: repository.id } });
    await tx.aIUsage.deleteMany({ where: { repositoryId: repository.id } });
    await tx.pullRequestReview.deleteMany({ where: { repositoryId: repository.id } });
    await tx.repositorySnapshot.deleteMany({ where: { repositoryId: repository.id } });
    await tx.repository.update({ where: { id: repository.id }, data: { dataVersion: { increment: 1 } } });
    const deletion = await tx.dataDeletionRecord.create({
      data: {
        operation: 'SHARED_REPOSITORY_DATA_DELETE',
        actorUserId: req.userId,
        repositoryId: repository.id,
        installationId: installation.id,
        idempotencyKey,
        status: 'COMPLETED',
        counts: { deletedSnapshots, activeGrantsAtDeletion: grants },
        requestId: req.id,
        completedAt: new Date(),
      },
    });
    return deletion;
  });

  try {
    const store = getStore();
    const keys = await store.keys(`repo:${repository.id}:*`);
    for (const key of keys) await store.del(key);
  } catch {
    // Best-effort cache cleanup; DB deletion is authoritative and version-bumped.
  }

  res.json(success({ deletion: result, idempotent: false }));
}));

module.exports = router;
