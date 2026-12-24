const express = require('express');
const crypto = require('crypto');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../../services/repository/access');
const aiGateway = require('../../services/ai/gateway');
const { validatePatchSyntax } = require('../../services/fixes/patchValidator');
const { createChangeRequest } = require('../../services/fixes/patchGenerator');
const {
  normalizeRepoFilePath,
  verifyPatch,
  approvePatch,
  listProposals,
  loadProposalForUser,
  summarizeVerification,
  upsertCheck,
} = require('../../services/fixes/verificationService');
const { createPullRequestForProposal } = require('../../services/fixes/githubPrService');
const { recordAudit } = require('../../services/audit/auditService');

const router = express.Router();

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function riskToString(risk) {
  const value = String(risk || 'medium').toLowerCase();
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  return 'medium';
}

function riskLabel(risk) {
  const value = riskToString(risk);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

router.get('/proposals', asyncHandler(async (req, res) => {
  const result = await listProposals(req.userId, req.query || {});
  res.json(success(result));
}));

router.post('/generate', asyncHandler(async (req, res) => {
  const { repositoryId, snapshotId, filePath, issueDescription, requestedFix, originalCode, findingId } = req.body || {};
  if (!repositoryId || !filePath) throw new AppError('repositoryId and filePath are required', 400, 'VALIDATION_ERROR');
  await getAccessibleRepository(req.userId, repositoryId);
  const pathCheck = normalizeRepoFilePath(filePath);
  if (!pathCheck.valid) throw new AppError(`Invalid file path: ${pathCheck.reason}`, 400, 'INVALID_FILE_PATH');

  const prisma = getPrisma();
  const snapshot = snapshotId
    ? await prisma.repositorySnapshot.findFirst({ where: { id: snapshotId, repositoryId } })
    : await prisma.repositorySnapshot.findFirst({ where: { repositoryId, status: { in: ['COMPLETED', 'COMPLETED_TRUNCATED'] } }, orderBy: { createdAt: 'desc' } });
  if (!snapshot) throw new AppError('Repository must be indexed before generating fixes', 409, 'REPOSITORY_NOT_INDEXED');

  let finding = null;
  if (findingId) {
    finding = await prisma.finding.findFirst({ where: { id: String(findingId), repositoryId } });
    if (!finding) throw new AppError('Finding not found for repository', 404, 'NOT_FOUND');
  }

  let code = originalCode;
  if (typeof code !== 'string') {
    const file = await prisma.indexedFile.findFirst({ where: { snapshotId: snapshot.id, path: filePath } });
    if (!file || !file.excerpt) throw new AppError('File excerpt not available for this snapshot; provide originalCode or re-index', 404, 'FILE_NOT_FOUND');
    code = file.excerpt;
  }

  const ai = await aiGateway.generateFixPatch({
    userId: req.userId,
    repositoryId,
    filePath,
    originalCode: code,
    issueDescription: issueDescription || finding?.title || requestedFix || 'Improve code',
    requestedFix: requestedFix || issueDescription || finding?.recommendation || 'Improve code',
  });
  const validation = validatePatchSyntax(ai.proposedCode, filePath);
  const changeRequest = createChangeRequest({
    filePath,
    originalCode: code,
    proposedCode: ai.proposedCode,
    reason: ai.reason || issueDescription || finding?.title || requestedFix || '',
    risk: riskLabel(ai.risk),
    verificationStatus: validation.valid
      ? 'Static syntax check passed; lint/tests not run'
      : validation.status === 'UNSUPPORTED'
        ? 'Unsupported language: no syntax check was run'
        : `Validation failed: ${validation.message}`,
  });

  const proposal = await prisma.patchProposal.create({
    data: {
      repositoryId,
      snapshotId: snapshot.id,
      userId: req.userId,
      findingId: finding?.id || null,
      filePath,
      diff: changeRequest.diff,
      originalHash: sha256(code),
      proposedHash: sha256(ai.proposedCode),
      proposedCode: ai.proposedCode,
      reason: ai.reason || issueDescription || finding?.title || requestedFix || null,
      risk: riskToString(ai.risk),
      confidence: ai.confidence || 'medium',
      status: 'PROPOSED',
    },
  });
  await upsertCheck(
    prisma,
    proposal.id,
    'SYNTAX',
    validation.status === 'PASSED' ? 'PASSED' : validation.status === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'FAILED',
    validation.message || (validation.valid ? 'Syntax check passed' : 'Syntax check failed')
  );
  await recordAudit({
    actorUserId: req.userId,
    action: 'PATCH_GENERATED',
    resourceType: 'PatchProposal',
    resourceId: proposal.id,
    requestId: req.id,
    metadata: { repositoryId, snapshotId: snapshot.id, filePath, changed: changeRequest.changed, verification: validation.status || null },
  });

  res.status(201).json(success({
    proposalId: proposal.id,
    snapshotId: snapshot.id,
    filePath,
    diff: changeRequest.diff,
    proposedCode: ai.proposedCode,
    changed: changeRequest.changed,
    validation: {
      status: validation.status || (validation.valid ? 'PASSED' : 'FAILED'),
      valid: validation.valid,
      supported: validation.supported !== false,
      message: validation.message,
      line: validation.line || null,
    },
    verification: {
      state: validation.status === 'UNSUPPORTED' ? 'unsupported' : validation.valid ? 'syntax_validated' : 'failed',
      fullyVerified: false,
      note: validation.valid ? 'Static syntax check passed; lint and tests were not run.' : validation.message,
    },
    explanation: ai.explanation || null,
    riskLevel: proposal.risk,
    meta: ai.meta || null,
  }));
}));

router.get('/proposals/:id', asyncHandler(async (req, res) => {
  const proposal = await loadProposalForUser(req.userId, req.params.id);
  res.json(success({ proposal, verification: summarizeVerification(proposal.checks) }));
}));

router.post('/proposals/:id/validate', asyncHandler(async (req, res) => {
  const result = await verifyPatch({ userId: req.userId, proposalId: req.params.id, requestId: req.id });
  res.json(success(result));
}));

router.post('/proposals/:id/verify', asyncHandler(async (req, res) => {
  const result = await verifyPatch({ userId: req.userId, proposalId: req.params.id, requestId: req.id, runSandbox: req.body?.runSandbox !== false });
  res.json(success(result));
}));

router.post('/proposals/:id/approve', asyncHandler(async (req, res) => {
  const { approve } = req.body || {};
  if (typeof approve !== 'boolean') throw new AppError('approve boolean is required', 400, 'VALIDATION_ERROR');
  const result = await approvePatch({ userId: req.userId, proposalId: req.params.id, requestId: req.id, approve });
  res.json(success(result));
}));

router.post('/proposals/:id/reject', asyncHandler(async (req, res) => {
  const result = await approvePatch({ userId: req.userId, proposalId: req.params.id, requestId: req.id, approve: false });
  res.json(success(result));
}));

router.post('/proposals/:id/github-pr', asyncHandler(async (req, res) => {
  const result = await createPullRequestForProposal({
    userId: req.userId,
    proposalId: req.params.id,
    requestId: req.id,
    confirm: req.body?.confirm,
    baseBranchOverride: req.body?.baseBranch ? String(req.body.baseBranch) : null,
  });
  res.status(201).json(success(result));
}));

router.post('/proposals/:id/apply-local', asyncHandler(async (_req, _res) => {
  throw new AppError('Local apply is not supported by the server. Apply the diff in a local workspace after explicit approval.', 501, 'LOCAL_APPLY_NOT_SUPPORTED');
}));

module.exports = router;
