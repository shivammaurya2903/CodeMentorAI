const crypto = require('crypto');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');
const { validatePatchSyntax } = require('./patchValidator');
const { runNodeSyntaxCheck, describeUnavailableRunner, SAFE_CANDIDATE_NAMES } = require('./sandboxRunner');
const { recordAudit } = require('../audit/auditService');
const { AppError, notFound } = require('../../lib/errors');

const BLOCKED_SEGMENTS = new Set(['..', '.']);
const SENSITIVE_PATH_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)(auth|security|session|token|crypto)[^/]*\.(js|mjs|cjs|ts)$/i,
  /(^|\/)migrations?\//i,
  /\.(pem|key|p12|pfx)$/i,
];

function normalizeRepoFilePath(input) {
  const raw = String(input || '');
  if (!raw || raw.length > 512) return { valid: false, reason: 'File path is empty or exceeds 512 characters' };
  if (raw.includes('\0') || /[\r\n]/.test(raw)) return { valid: false, reason: 'File path contains control characters' };
  if (raw.includes('\\')) return { valid: false, reason: 'File path must use forward slashes' };
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return { valid: false, reason: 'Absolute file paths are not allowed' };
  const segments = raw.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    return { valid: false, reason: 'File path contains empty or traversal segments' };
  }
  if (segments.some((segment) => /[<>:"|?*\u0000-\u001f]/.test(segment))) {
    return { valid: false, reason: 'File path contains invalid characters' };
  }
  return { valid: true, path: raw };
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function classifyRisk(proposal, checks) {
  const reasons = [];
  let level = String(proposal.risk || 'medium').toLowerCase();
  if (!['low', 'medium', 'high'].includes(level)) level = 'medium';
  const bump = (next, reason) => {
    reasons.push(reason);
    const order = { low: 0, medium: 1, high: 2 };
    if (order[next] > order[level]) level = next;
  };
  const byType = (type) => checks.filter((check) => check.checkType === type);
  if (byType('PATH_VALIDATION').some((check) => check.status === 'FAILED')) bump('high', 'File path validation failed.');
  if (byType('SNAPSHOT_BINDING').some((check) => check.status === 'FAILED')) bump('high', 'Proposal is not bound to an indexed snapshot file.');
  if (byType('SYNTAX').some((check) => check.status === 'FAILED')) bump('high', 'Static syntax validation failed.');
  if (SENSITIVE_PATH_PATTERNS.some((pattern) => pattern.test(proposal.filePath || ''))) {
    bump('high', 'Target file is security-sensitive or a secret/config file.');
  }
  const diffLines = String(proposal.diff || '').split('\n').length;
  if (diffLines > 200) bump('high', `Large diff (${diffLines} lines) requires careful review.`);
  else if (diffLines > 60) bump('medium', `Moderate diff size (${diffLines} lines).`);
  if (proposal.finding?.severity === 'critical') bump('high', 'Addresses a critical finding; verify behavior with tests.');
  else if (['high', 'medium'].includes(proposal.finding?.severity)) bump('medium', `Addresses a ${proposal.finding.severity} severity finding.`);
  if (byType('UNIT_TEST').some((check) => check.status !== 'PASSED')) {
    reasons.push('Automated tests were not executed; verification is incomplete.');
  }
  if (!reasons.length) reasons.push('No risk escalators detected from static checks.');
  return { level, reasons };
}

async function upsertCheck(prisma, patchId, checkType, status, output, durationMs = null) {
  const existing = await prisma.patchCheck.findFirst({ where: { patchId, checkType } });
  const data = { status, output: output || null, durationMs };
  if (existing) return prisma.patchCheck.update({ where: { id: existing.id }, data });
  return prisma.patchCheck.create({ data: { patchId, checkType, ...data } });
}

async function loadProposalForUser(userId, proposalId) {
  const prisma = getPrisma();
  const proposal = await prisma.patchProposal.findUnique({
    where: { id: String(proposalId) },
    include: {
      checks: { orderBy: { createdAt: 'desc' } },
      executions: { orderBy: { createdAt: 'desc' }, take: 20 },
      finding: true,
      repository: { include: { installation: true } },
      snapshot: true,
    },
  });
  if (!proposal) throw notFound('Patch proposal not found');
  await getAccessibleRepository(userId, proposal.repositoryId);
  return proposal;
}

function summarizeVerification(checks) {
  const latestByType = {};
  for (const check of checks) {
    if (!latestByType[check.checkType]) latestByType[check.checkType] = check.status;
  }
  const failed = Object.entries(latestByType).filter(([, status]) => status === 'FAILED').map(([type]) => type);
  const syntax = latestByType.SYNTAX;
  const tests = latestByType.UNIT_TEST;
  let state = 'not_validated';
  if (failed.includes('PATH_VALIDATION') || failed.includes('SNAPSHOT_BINDING')) state = 'rejected';
  else if (failed.includes('SYNTAX')) state = 'failed';
  else if (tests === 'PASSED') state = 'tests_passed';
  else if (tests === 'FAILED') state = 'tests_failed';
  else if (syntax === 'PASSED') state = 'syntax_validated';
  else if (syntax === 'UNSUPPORTED') state = 'unsupported';
  return {
    state,
    syntax: syntax || 'NOT_RUN',
    tests: tests || 'NOT_RUN',
    failedChecks: failed,
    fullyVerified: tests === 'PASSED' && failed.length === 0,
    note: state === 'syntax_validated'
      ? 'Syntax is validated; lint/tests were not run, so this is not a fully verified fix.'
      : state === 'tests_passed'
        ? 'Automated syntax and test checks passed in the configured runner.'
        : 'Verification is incomplete or failed; review the check results.',
  };
}

async function verifyPatch({ userId, proposalId, requestId = null, runSandbox = true }) {
  const prisma = getPrisma();
  const proposal = await loadProposalForUser(userId, proposalId);
  if (proposal.status === 'REJECTED') {
    throw new AppError('Rejected proposals cannot be verified again', 409, 'PATCH_REJECTED');
  }

  const pathCheck = normalizeRepoFilePath(proposal.filePath);
  if (pathCheck.valid && pathCheck.path !== proposal.filePath) {
    pathCheck.valid = false;
    pathCheck.reason = 'Normalized path did not match stored proposal path';
  }
  await upsertCheck(prisma, proposal.id, 'PATH_VALIDATION', pathCheck.valid ? 'PASSED' : 'FAILED', pathCheck.valid ? 'Relative path passed validation.' : pathCheck.reason);

  const indexedFile = await prisma.indexedFile.findFirst({
    where: { snapshotId: proposal.snapshotId, path: proposal.filePath },
  });
  const previewHashMatchesExcerpt = Boolean(indexedFile?.excerpt && sha256(indexedFile.excerpt) !== proposal.originalHash);
  await upsertCheck(
    prisma,
    proposal.id,
    'SNAPSHOT_BINDING',
    indexedFile ? 'PASSED' : 'FAILED',
    indexedFile
      ? `Bound to snapshot ${proposal.snapshot.commitSha.slice(0, 12)} (${indexedFile.path}). Note: stored file content is a bounded redacted excerpt; original code may be supplied by the caller.`
      : 'File was not found in the indexed snapshot.'
  );

  const syntax = validatePatchSyntax(proposal.proposedCode, proposal.filePath);
  let syntaxStatus = syntax.status === 'PASSED' ? 'PASSED' : syntax.status === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'FAILED';
  let syntaxOutput = `${syntax.message}${syntax.line ? ` (line ${syntax.line})` : ''}`;
  let sandboxResult = null;

  const ext = String(proposal.filePath).split('.').pop().toLowerCase();
  if (runSandbox && SAFE_CANDIDATE_NAMES.has(ext)) {
    sandboxResult = await runNodeSyntaxCheck(proposal.proposedCode, proposal.filePath);
    await prisma.patchExecution.create({
      data: {
        patchId: proposal.id,
        runner: sandboxResult.runner,
        status: sandboxResult.status,
        exitCode: sandboxResult.exitCode,
        timedOut: sandboxResult.timedOut,
        durationMs: sandboxResult.durationMs,
        output: sandboxResult.output,
        metadata: sandboxResult.metadata,
        startedAt: sandboxResult.startedAt,
        finishedAt: sandboxResult.finishedAt,
      },
    });
    if (sandboxResult.status === 'FAILED') {
      syntaxStatus = 'FAILED';
      syntaxOutput = `${syntax.message}; isolated node --check failed: ${sandboxResult.output}`;
    } else if (sandboxResult.status === 'PASSED' && syntaxStatus === 'PASSED') {
      syntaxOutput = `${syntax.message}; isolated node --check passed in a separate process.`;
    }
  } else if (runSandbox && ext === 'jsx') {
    sandboxResult = await runNodeSyntaxCheck(proposal.proposedCode, proposal.filePath);
    await prisma.patchExecution.create({
      data: {
        patchId: proposal.id,
        runner: sandboxResult.runner,
        status: sandboxResult.status,
        exitCode: sandboxResult.exitCode,
        timedOut: sandboxResult.timedOut,
        durationMs: sandboxResult.durationMs,
        output: sandboxResult.output,
        metadata: sandboxResult.metadata,
        startedAt: sandboxResult.startedAt,
        finishedAt: sandboxResult.finishedAt,
      },
    });
  }

  await upsertCheck(prisma, proposal.id, 'SYNTAX', syntaxStatus, syntaxOutput);

  const lintResult = describeUnavailableRunner('lint');
  await upsertCheck(prisma, proposal.id, 'LINT', lintResult.status, lintResult.output);
  const testResult = describeUnavailableRunner('test');
  await upsertCheck(prisma, proposal.id, 'UNIT_TEST', testResult.status, testResult.output);

  const checks = await prisma.patchCheck.findMany({ where: { patchId: proposal.id }, orderBy: { createdAt: 'desc' } });
  const risk = classifyRisk(proposal, checks);
  await prisma.patchProposal.update({
    where: { id: proposal.id },
    data: { risk: risk.level },
  });

  const verification = summarizeVerification(checks);
  await recordAudit({
    actorUserId: userId,
    action: 'PATCH_VERIFIED',
    resourceType: 'PatchProposal',
    resourceId: proposal.id,
    requestId,
    metadata: { repositoryId: proposal.repositoryId, verificationState: verification.state, risk: risk.level, syntaxStatus, sandboxStatus: sandboxResult?.status || null },
  });

  const updated = await loadProposalForUser(userId, proposal.id);
  return {
    proposal: updated,
    verification,
    risk,
    syntax: { ...syntax, status: syntaxStatus },
    sandbox: sandboxResult,
  };
}

async function approvePatch({ userId, proposalId, requestId = null, approve = true }) {
  const prisma = getPrisma();
  const proposal = await loadProposalForUser(userId, proposalId);
  if (proposal.status === 'REJECTED') throw new AppError('Rejected proposals cannot be approved', 409, 'PATCH_REJECTED');
  const checks = proposal.checks;
  const summary = summarizeVerification(checks);
  if (approve && proposal.checks.length === 0) {
    throw new AppError('Run verification before approving this proposal', 409, 'PATCH_NOT_VERIFIED');
  }
  if (approve && summary.failedChecks.length > 0) {
    throw new AppError('Proposal has failed verification checks and cannot be approved', 409, 'PATCH_VERIFICATION_FAILED', { failedChecks: summary.failedChecks });
  }
  const status = approve ? 'ACCEPTED' : 'REJECTED';
  const updated = await prisma.patchProposal.update({
    where: { id: proposal.id },
    data: approve
      ? { status, approvedAt: new Date(), approvedByUserId: userId, rejectedAt: null }
      : { status, rejectedAt: new Date(), approvedByUserId: userId },
  });
  await recordAudit({
    actorUserId: userId,
    action: approve ? 'PATCH_APPROVED' : 'PATCH_REJECTED',
    resourceType: 'PatchProposal',
    resourceId: proposal.id,
    requestId,
    metadata: { repositoryId: proposal.repositoryId, verificationState: summary.state, failedChecks: summary.failedChecks },
  });
  return { proposal: updated, verification: summary };
}

async function listProposals(userId, query = {}) {
  const { repositoryId } = query;
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  await getAccessibleRepository(userId, String(repositoryId));
  const status = ['PROPOSED', 'ACCEPTED', 'REJECTED', 'APPLIED', 'EXPORTED'].includes(String(query.status || '').toUpperCase())
    ? String(query.status).toUpperCase()
    : undefined;
  const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
  const [items, total] = await Promise.all([
    getPrisma().patchProposal.findMany({
      where: { repositoryId: String(repositoryId), ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        checks: { orderBy: { createdAt: 'desc' } },
        finding: { select: { id: true, title: true, severity: true } },
      },
    }),
    getPrisma().patchProposal.count({ where: { repositoryId: String(repositoryId), ...(status ? { status } : {}) } }),
  ]);
  return {
    proposals: items.map((item) => ({
      ...item,
      verification: summarizeVerification(item.checks),
    })),
    total,
    limit,
  };
}

module.exports = {
  normalizeRepoFilePath,
  classifyRisk,
  summarizeVerification,
  loadProposalForUser,
  verifyPatch,
  approvePatch,
  listProposals,
  upsertCheck,
};
