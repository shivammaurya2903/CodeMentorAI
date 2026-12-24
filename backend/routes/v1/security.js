const express = require('express');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getAccessibleRepository } = require('../../services/repository/access');
const { getPrisma } = require('../../db/prisma');
const {
  listFindings,
  getFindingDetail,
  updateFindingStatus,
  getSecuritySummary,
} = require('../../services/security/securityService');
const { getToolStatuses, runScannerTool, TOOL_DEFINITIONS } = require('../../services/security/scannerTools');
const { enqueueJob, jobIdFor, QUEUE_SCAN, JOB_SCAN_REPOSITORY } = require('../../services/queue');

const router = express.Router();

router.get('/findings', asyncHandler(async (req, res) => {
  const result = await listFindings(req.userId, req.query || {});
  res.json(success(result));
}));

router.get('/findings/:id', asyncHandler(async (req, res) => {
  const detail = await getFindingDetail(req.userId, req.params.id);
  res.json(success(detail));
}));

router.patch('/findings/:id', asyncHandler(async (req, res) => {
  const { status, note } = req.body || {};
  const result = await updateFindingStatus({
    userId: req.userId,
    findingId: req.params.id,
    status,
    note,
    requestId: req.id,
  });
  res.json(success(result));
}));

router.post('/findings/:id/status', asyncHandler(async (req, res) => {
  const result = await updateFindingStatus({
    userId: req.userId,
    findingId: req.params.id,
    status: req.body?.status,
    note: req.body?.note,
    requestId: req.id,
  });
  res.json(success(result));
}));

router.get('/summary/:repositoryId', asyncHandler(async (req, res) => {
  const summary = await getSecuritySummary(req.userId, req.params.repositoryId);
  res.json(success(summary));
}));

router.get('/scans/:repositoryId', asyncHandler(async (req, res) => {
  await getAccessibleRepository(req.userId, req.params.repositoryId);
  const scans = await getPrisma().scanRun.findMany({
    where: { repositoryId: req.params.repositoryId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json(success({ scans }));
}));

router.post('/scans/:repositoryId', asyncHandler(async (req, res) => {
  const { repository } = await getAccessibleRepository(req.userId, req.params.repositoryId);
  const prisma = getPrisma();
  const snapshot = req.body?.snapshotId
    ? await prisma.repositorySnapshot.findFirst({ where: { id: String(req.body.snapshotId), repositoryId: repository.id } })
    : await prisma.repositorySnapshot.findFirst({
      where: { repositoryId: repository.id, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } },
      orderBy: { createdAt: 'desc' },
    });
  if (!snapshot) throw new AppError('Repository must be indexed before scanning', 409, 'REPOSITORY_NOT_INDEXED');
  const allowedTypes = ['SECURITY', 'PERFORMANCE', 'DEPENDENCIES', 'TESTS', 'ARCHITECTURE'];
  const requested = Array.isArray(req.body?.types) ? req.body.types.filter((type) => allowedTypes.includes(String(type).toUpperCase())) : ['SECURITY'];
  const types = requested.length ? requested : ['SECURITY'];
  const jobData = {
    userId: req.userId,
    repositoryId: repository.id,
    snapshotId: snapshot.id,
    dataVersion: repository.dataVersion,
    types,
    requestId: req.id,
  };
  const job = await enqueueJob(QUEUE_SCAN, JOB_SCAN_REPOSITORY, jobData, {
    jobId: jobIdFor(QUEUE_SCAN, JOB_SCAN_REPOSITORY, jobData),
  });
  res.status(202).json(success({ jobId: job.id, status: job.state, snapshotId: snapshot.id, types, mode: 'async' }));
}));

router.get('/tools', asyncHandler(async (req, res) => {
  const statuses = await getToolStatuses({ force: req.query.refresh === '1' });
  res.json(success(statuses));
}));

router.post('/tools/:tool/run', asyncHandler(async (req, res) => {
  const tool = String(req.params.tool);
  if (!TOOL_DEFINITIONS[tool]) throw new AppError('Unknown scanner tool', 404, 'NOT_FOUND');
  const { repository } = await getAccessibleRepository(req.userId, req.body?.repositoryId);
  const result = await runScannerTool(tool, repository.id);
  res.json(success({
    tool,
    repositoryId: repository.id,
    status: result.status,
    reason: result.reason || null,
    findings: result.findings || [],
    coverage: {
      tool: result.tool,
      version: result.version || null,
      durationMs: result.durationMs || 0,
      exitCode: result.exitCode ?? null,
    },
    note: result.status === 'completed'
      ? 'Tool ran against the configured local workspace copy; findings are not yet persisted as repository findings.'
      : 'The tool did not complete; no findings were produced and no clean result is implied.',
  }));
}));

module.exports = router;
