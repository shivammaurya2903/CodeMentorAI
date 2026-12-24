const express = require('express');
const { asyncHandler, success, AppError } = require('../../lib/errors');
const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../../services/repository/access');
const { githubConfigured } = require('../../services/auth/githubAppAuth');
const githubClient = require('../../services/github/client');
const aiGateway = require('../../services/ai/gateway');
const { scanSecrets } = require('../../lib/redaction');
const { recordAudit } = require('../../services/audit/auditService');

const router = express.Router();

function hasPermission(permissions, key) {
  return Boolean(permissions && String(permissions[key] || '').toLowerCase() === 'write');
}

function deterministicReviewComments(files) {
  const comments = [];
  for (const file of files.slice(0, 60)) {
    const patch = String(file.patch || '');
    const changedLines = patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++'));
    if ((file.additions || 0) + (file.deletions || 0) > 400) {
      comments.push({ filePath: file.filename, line: null, severity: 'suggestion', category: 'maintainability', source: 'deterministic', body: 'Large diff hunk; consider splitting for reviewability and regression isolation.' });
    }
    if (/\.env|secret|token|credential/i.test(file.filename)) {
      comments.push({ filePath: file.filename, line: null, severity: 'blocking', category: 'security', source: 'deterministic', body: 'Sensitive-looking file changed; verify no secrets or credentials are committed.' });
    }
    for (const changed of changedLines) {
      const content = changed.slice(1);
      const secrets = scanSecrets(content, file.filename);
      if (secrets.length > 0) {
        comments.push({ filePath: file.filename, line: null, severity: 'blocking', category: 'security', source: 'deterministic', body: 'Added line appears to contain a secret or credential. Remove it and rotate the value if committed.' });
        break;
      }
      if (/\beval\s*\(|new\s+Function\s*\(|\.innerHTML\s*=/.test(content)) {
        comments.push({ filePath: file.filename, line: null, severity: 'blocking', category: 'security', source: 'deterministic', body: 'Added line uses a dangerous dynamic execution or HTML injection sink; verify input is not attacker-controlled.' });
        break;
      }
    }
    if (/\.(js|jsx|ts|tsx)$/.test(file.filename) && !/test|spec/i.test(file.filename)) {
      comments.push({ filePath: file.filename, line: null, severity: 'info', category: 'testing', source: 'deterministic', body: 'Verify behavior changes are covered by tests.' });
    }
  }
  return comments;
}

function aiStateFromError(error) {
  if (error?.code === 'AI_DISABLED') return 'disabled';
  if (['AI_NOT_CONFIGURED', 'AI_PROVIDER_UNSUPPORTED', 'POLICY_DENIED', 'CONSENT_REQUIRED', 'AI_BUDGET_EXCEEDED'].includes(error?.code)) return 'unavailable';
  return 'failed';
}

router.get('/', asyncHandler(async (req, res) => {
  const { repositoryId } = req.query || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  const { repository, installation } = await getAccessibleRepository(req.userId, String(repositoryId));
  if (!githubConfigured() && !installation.installationId) return res.json(success({ pullRequests: [] }));
  const [owner, repo] = repository.fullName.split('/');
  const pulls = await githubClient.listPullRequests(installation.installationId, owner, repo, 'open');
  res.json(success({
    pullRequests: pulls.map((p) => ({
      id: p.id,
      number: p.number,
      title: p.title,
      state: p.state,
      author: p.user?.login,
      headRef: p.head?.ref,
      baseRef: p.base?.ref,
      updatedAt: p.updated_at,
    })),
  }));
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const { repositoryId } = req.query || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  await getAccessibleRepository(req.userId, String(repositoryId));
  const reviews = await getPrisma().pullRequestReview.findMany({
    where: { repositoryId: String(repositoryId) },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
  res.json(success({ reviews }));
}));

router.get('/:number', asyncHandler(async (req, res) => {
  const { repositoryId } = req.query || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  const { repository, installation } = await getAccessibleRepository(req.userId, String(repositoryId));
  const [owner, repo] = repository.fullName.split('/');
  const pr = await githubClient.getPullRequest(installation.installationId, owner, repo, Number(req.params.number));
  const files = await githubClient.listPullRequestFiles(installation.installationId, owner, repo, Number(req.params.number));
  res.json(success({
    pullRequest: {
      id: pr.id,
      number: pr.number,
      title: pr.title,
      body: pr.body,
      state: pr.state,
      author: pr.user?.login,
      headRef: pr.head?.ref,
      baseRef: pr.base?.ref,
      baseSha: pr.base?.sha,
      headSha: pr.head?.sha,
      files: files.map((f) => ({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, changes: f.changes, patch: f.patch || null })),
    },
  }));
}));

router.post('/:number/review', asyncHandler(async (req, res) => {
  const { repositoryId } = req.body || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  const { repository, installation } = await getAccessibleRepository(req.userId, String(repositoryId));
  const [owner, repo] = repository.fullName.split('/');
  const pr = await githubClient.getPullRequest(installation.installationId, owner, repo, Number(req.params.number));
  const files = await githubClient.listPullRequestFiles(installation.installationId, owner, repo, Number(req.params.number));

  const deterministic = deterministicReviewComments(files);
  let aiResult = null;
  let aiInfo = { state: 'not_run', reason: 'AI review was not requested' };
  if (req.body?.useAi !== false) {
    try {
      aiResult = await aiGateway.reviewPullRequest({
        userId: req.userId,
        repositoryId,
        pullRequest: {
          number: pr.number,
          title: pr.title,
          baseRef: pr.base?.ref,
          headRef: pr.head?.ref,
        },
        files: files.map((f) => ({ filePath: f.filename, patch: f.patch || '', maxLine: (f.additions || 0) + (f.deletions || 0) })),
      });
      aiInfo = {
        state: aiResult.state || 'completed',
        provider: aiResult.meta?.provider || null,
        model: aiResult.meta?.model || null,
        validation: aiResult.validation || null,
      };
    } catch (error) {
      aiInfo = { state: aiStateFromError(error), reason: error.code || 'AI_REQUEST_FAILED', message: error.message };
    }
  }

  const aiComments = Array.isArray(aiResult?.comments) ? aiResult.comments.map((c) => ({ ...c, source: 'ai' })) : [];
  const comments = [...aiComments, ...deterministic];
  const summaryParts = [
    `Automated review for PR #${pr.number}: ${files.length} changed file(s), ${aiComments.length} AI comment(s), ${deterministic.length} deterministic comment(s).`,
    aiResult?.summary ? `AI summary: ${aiResult.summary}` : `AI review state: ${aiInfo.state}${aiInfo.reason ? ` (${aiInfo.reason})` : ''}.`,
    'No comments were posted to GitHub automatically; posting requires explicit approval.',
  ];
  const summary = summaryParts.join(' ');

  const review = await getPrisma().pullRequestReview.create({
    data: {
      repositoryId,
      userId: req.userId,
      prNumber: pr.number,
      baseSha: pr.base?.sha || 'unknown',
      headSha: pr.head?.sha || 'unknown',
      status: 'READY',
      summary,
      comments: { items: comments, aiReview: aiInfo, headSha: pr.head?.sha || null, baseSha: pr.base?.sha || null },
      reviewedAt: new Date(),
    },
  });

  res.json(success({ review, posting: { posted: false, approvalRequired: true } }));
}));

router.post('/:number/comments', asyncHandler(async (req, res) => {
  const { repositoryId, reviewId, approved, confirm, event = 'COMMENT' } = req.body || {};
  if (!repositoryId) throw new AppError('repositoryId is required', 400, 'VALIDATION_ERROR');
  if (approved !== true || confirm !== 'POST_REVIEW_TO_GITHUB') {
    throw new AppError('Explicit approval is required. Send approved=true and confirm="POST_REVIEW_TO_GITHUB".', 403, 'APPROVAL_REQUIRED');
  }
  const { repository, installation } = await getAccessibleRepository(req.userId, String(repositoryId));
  if (!hasPermission(installation.permissions, 'pull_requests')) {
    throw new AppError('GitHub App installation lacks pull_requests:write permission', 403, 'GITHUB_WRITE_PERMISSION_MISSING');
  }
  const prisma = getPrisma();
  const review = reviewId
    ? await prisma.pullRequestReview.findFirst({ where: { id: String(reviewId), repositoryId, userId: req.userId } })
    : await prisma.pullRequestReview.findFirst({ where: { repositoryId, userId: req.userId, prNumber: Number(req.params.number) }, orderBy: { createdAt: 'desc' } });
  if (!review) throw new AppError('Review not found', 404, 'NOT_FOUND');
  if (review.status === 'SUBMITTED') throw new AppError('Review was already submitted to GitHub', 409, 'REVIEW_ALREADY_SUBMITTED');

  const stored = review.comments && !Array.isArray(review.comments) ? review.comments : { items: Array.isArray(review.comments) ? review.comments : [] };
  const items = Array.isArray(stored.items) ? stored.items : [];
  const inline = [];
  const bodyOnly = [];
  for (const comment of items.slice(0, 100)) {
    if (comment.line && comment.filePath) {
      inline.push({
        path: comment.filePath,
        line: Number(comment.line),
        side: 'RIGHT',
        body: `[${String(comment.severity || 'suggestion').toUpperCase()}] ${comment.body}`,
      });
    } else {
      bodyOnly.push(`- **${comment.filePath || 'general'}** [${comment.severity || 'info'}]: ${comment.body}`);
    }
  }
  const body = `${review.summary || 'Automated review.'}${bodyOnly.length ? `\n\nAdditional notes:\n${bodyOnly.join('\n')}` : ''}`;
  const [owner, repo] = repository.fullName.split('/');
  let posted;
  try {
    posted = await githubClient.createPullRequestReview(installation.installationId, owner, repo, Number(req.params.number), {
      body,
      comments: inline,
      event: ['COMMENT', 'REQUEST_CHANGES', 'APPROVE'].includes(event) ? event : 'COMMENT',
    });
  } catch (error) {
    await prisma.pullRequestReview.update({ where: { id: review.id }, data: { status: 'FAILED' } });
    throw new AppError('GitHub rejected the review submission', 502, error?.code || 'GITHUB_REVIEW_FAILED');
  }
  const updated = await prisma.pullRequestReview.update({
    where: { id: review.id },
    data: { status: 'SUBMITTED', reviewedAt: new Date() },
  });
  await recordAudit({
    actorUserId: req.userId,
    action: 'PR_REVIEW_POSTED',
    resourceType: 'PullRequest',
    resourceId: `${repositoryId}#${req.params.number}`,
    requestId: req.id,
    metadata: { reviewId: review.id, githubReviewId: posted?.id || null, inlineComments: inline.length },
  });
  res.json(success({ review: updated, posted: { posted: true, githubReviewId: posted?.id || null, inlineComments: inline.length } }));
}));

module.exports = router;
