const crypto = require('crypto');
const { getPrisma } = require('../../db/prisma');
const githubClient = require('../github/client');
const { normalizeRepoFilePath, loadProposalForUser, summarizeVerification } = require('./verificationService');
const { recordAudit } = require('../audit/auditService');
const { AppError } = require('../../lib/errors');

function hasWritePermission(permissions, key) {
  if (!permissions || typeof permissions !== 'object') return false;
  return String(permissions[key] || '').toLowerCase() === 'write';
}

function buildPrBody({ proposal, verification, risk }) {
  const checkLines = (proposal.checks || []).map((check) => `- ${check.checkType}: ${check.status}`);
  return [
    `## CodeMentorAI proposed fix`,
    '',
    `Proposal: \`${proposal.id}\``,
    `Finding: ${proposal.finding ? `${proposal.finding.severity} — ${proposal.finding.title}` : 'not linked to a stored finding'}`,
    `Risk classification: **${risk?.level || proposal.risk}**${risk?.reasons?.length ? ` — ${risk.reasons.join(' ')}` : ''}`,
    '',
    '### Verification checks (actual results only)',
    ...checkLines,
    '',
    `Verification state: **${verification.state}** (${verification.fullyVerified ? 'fully verified' : 'not fully verified'}).`,
    verification.note,
    '',
    '### Rationale',
    proposal.reason || '(no reason provided)',
    '',
    'Generated with explicit user approval. Review before merging.',
  ].join('\n');
}

async function createPullRequestForProposal({ userId, proposalId, requestId = null, confirm, baseBranchOverride = null }) {
  if (confirm !== 'CREATE_PULL_REQUEST') {
    throw new AppError('Explicit confirmation is required. Send confirm="CREATE_PULL_REQUEST".', 400, 'CONFIRMATION_REQUIRED');
  }
  const proposal = await loadProposalForUser(userId, proposalId);
  if (proposal.status !== 'ACCEPTED') {
    throw new AppError('Patch proposal must be explicitly approved before opening a pull request', 409, 'APPROVAL_REQUIRED', { status: proposal.status });
  }
  const pathCheck = normalizeRepoFilePath(proposal.filePath);
  if (!pathCheck.valid) {
    throw new AppError(`Invalid file path: ${pathCheck.reason}`, 400, 'INVALID_FILE_PATH');
  }
  const verification = summarizeVerification(proposal.checks);
  if (verification.failedChecks.length > 0) {
    throw new AppError('Proposal has failed verification checks and cannot be exported', 409, 'PATCH_VERIFICATION_FAILED', { failedChecks: verification.failedChecks });
  }
  if (!verification.syntax || verification.syntax !== 'PASSED') {
    throw new AppError('Proposal has no passed static syntax validation; run verification first', 409, 'PATCH_NOT_VERIFIED');
  }
  const repository = proposal.repository;
  const installation = repository.installation;
  if (!installation || installation.status !== 'ACTIVE') {
    throw new AppError('GitHub installation is not active', 409, 'INSTALLATION_INACTIVE');
  }
  const permissions = installation.permissions || {};
  if (!hasWritePermission(permissions, 'contents') || !hasWritePermission(permissions, 'pull_requests')) {
    throw new AppError('GitHub App installation lacks contents:write and pull_requests:write permissions', 403, 'GITHUB_WRITE_PERMISSION_MISSING');
  }

  const baseBranch = baseBranchOverride || repository.defaultBranch || 'main';
  const suffix = crypto.randomBytes(4).toString('hex');
  const newBranch = `codementor/fix-${proposal.id.slice(0, 8)}-${suffix}`;
  const [owner, repo] = repository.fullName.split('/');
  const pr = await githubClient.createFixPullRequest(installation.installationId, owner, repo, {
    baseBranch,
    newBranch,
    filePath: proposal.filePath,
    content: proposal.proposedCode,
    commitMessage: `fix: apply CodeMentorAI proposal ${proposal.id.slice(0, 8)} to ${proposal.filePath}`,
    title: `CodeMentorAI fix: ${proposal.finding?.title || proposal.reason || `update ${proposal.filePath}`}`.slice(0, 240),
    body: buildPrBody({ proposal, verification, risk: { level: proposal.risk, reasons: [] } }),
  });

  const prisma = getPrisma();
  await prisma.patchExecution.create({
    data: {
      patchId: proposal.id,
      runner: 'github-pr',
      status: 'NOT_VALIDATED',
      output: `Opened pull request #${pr.number} on branch ${pr.branch}`,
      metadata: { pullRequestUrl: pr.url, pullRequestNumber: pr.number, branch: pr.branch, commitSha: pr.commitSha, baseBranch },
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  });
  const updated = await prisma.patchProposal.update({
    where: { id: proposal.id },
    data: { status: 'APPLIED', appliedAt: new Date() },
  });
  await recordAudit({
    actorUserId: userId,
    action: 'PATCH_PR_CREATED',
    resourceType: 'PatchProposal',
    resourceId: proposal.id,
    requestId,
    metadata: { repositoryId: proposal.repositoryId, pullRequestUrl: pr.url, pullRequestNumber: pr.number, branch: pr.branch, verificationState: verification.state },
  });
  return { proposal: updated, pullRequest: pr, verification };
}

module.exports = { createPullRequestForProposal, hasWritePermission, buildPrBody };
