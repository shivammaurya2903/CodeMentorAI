const { getPrisma } = require('../../db/prisma');
const { getAccessibleRepository } = require('../repository/access');
const { validationError } = require('../../lib/errors');

function dateFrom(value, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw validationError('from date is invalid');
  return date;
}

function countBy(items, key) {
  const out = {};
  for (const item of items) {
    const value = String(item[key] || 'UNKNOWN');
    out[value] = (out[value] || 0) + 1;
  }
  return out;
}

async function accessibleRepositoryIds(userId) {
  const grants = await getPrisma().repositoryGrant.findMany({
    where: { userId, revokedAt: null, repository: { installation: { status: 'ACTIVE' } } },
    select: { repositoryId: true },
  });
  return grants.map((grant) => grant.repositoryId);
}

async function overview(userId, query = {}) {
  if (!userId) return { overview: null };
  const prisma = getPrisma();
  const repositoryIds = await accessibleRepositoryIds(userId);
  const now = new Date();
  const from = dateFrom(query.from, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
  const where = repositoryIds.length ? { repositoryId: { in: repositoryIds } } : { repositoryId: '___none___' };

  const [grants, snapshots, scanRuns, findings, patches, reviews, usage, mentorSessions, learningTasks] = await Promise.all([
    prisma.repositoryGrant.count({ where: { userId, revokedAt: null } }),
    prisma.repositorySnapshot.findMany({ where, select: { status: true, truncated: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.scanRun.findMany({ where, select: { status: true, type: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.finding.findMany({ where, select: { severity: true, status: true, verificationStatus: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.patchProposal.findMany({ where, select: { status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.pullRequestReview.count({ where }),
    prisma.aIUsage.findMany({ where: { userId, createdAt: { gte: from } }, select: { provider: true, model: true, taskType: true, status: true, inputTokens: true, outputTokens: true, latencyMs: true, estimatedCost: true }, take: 5000 }),
    prisma.mentorSession.findMany({ where: { userId, status: 'ACTIVE' }, select: { level: true, updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 1000 }),
    prisma.learningTask.findMany({ where: { userId }, select: { status: true, type: true, completedAt: true }, orderBy: { createdAt: 'desc' }, take: 1000 }),
  ]);

  const usageByProvider = {};
  const usageByTask = {};
  let inputTokens = 0;
  let outputTokens = 0;
  let totalCost = 0;
  for (const row of usage) {
    const provider = row.provider || 'unknown';
    const task = row.taskType || 'unknown';
    const tokensIn = Number(row.inputTokens) || 0;
    const tokensOut = Number(row.outputTokens) || 0;
    const cost = Number(row.estimatedCost) || 0;
    inputTokens += tokensIn;
    outputTokens += tokensOut;
    totalCost += cost;
    usageByProvider[provider] = usageByProvider[provider] || { requests: 0, inputTokens: 0, outputTokens: 0 };
    usageByProvider[provider].requests += 1;
    usageByProvider[provider].inputTokens += tokensIn;
    usageByProvider[provider].outputTokens += tokensOut;
    usageByTask[task] = (usageByTask[task] || 0) + 1;
  }

  return {
    overview: {
      accessibleRepositories: grants,
      snapshots: { total: snapshots.length, byStatus: countBy(snapshots, 'status'), truncated: snapshots.filter((s) => s.truncated).length },
      scanRuns: { total: scanRuns.length, byStatus: countBy(scanRuns, 'status'), byType: countBy(scanRuns, 'type') },
      findings: { total: findings.length, bySeverity: countBy(findings, 'severity'), byStatus: countBy(findings, 'status'), byVerification: countBy(findings, 'verificationStatus') },
      patchProposals: { total: patches.length, byStatus: countBy(patches, 'status') },
      pullRequestReviews: reviews,
      mentorSessions: { total: mentorSessions.length, byLevel: countBy(mentorSessions, 'level') },
      learning: { total: learningTasks.length, byStatus: countBy(learningTasks, 'status') },
      aiUsage: {
        requests: usage.length,
        inputTokens,
        outputTokens,
        estimatedCost: Number(totalCost.toFixed(6)),
        byProvider: usageByProvider,
        byTask: usageByTask,
        byStatus: countBy(usage, 'status'),
        costNote: totalCost > 0 ? 'Estimated cost uses configured per-million token prices.' : 'No pricing table is configured; estimatedCost is recorded as 0 rather than guessed.',
      },
      window: { from: from.toISOString(), to: now.toISOString() },
    },
  };
}

async function repositoryAnalytics(userId, repositoryId) {
  const { repository } = await getAccessibleRepository(userId, String(repositoryId));
  const prisma = getPrisma();
  const [snapshots, scanRuns, findings, patches, reviews, usage] = await Promise.all([
    prisma.repositorySnapshot.findMany({ where: { repositoryId: repository.id }, select: { id: true, commitSha: true, ref: true, status: true, filesTotal: true, filesProcessed: true, filesSkipped: true, truncated: true, createdAt: true, indexedAt: true }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.scanRun.findMany({ where: { repositoryId: repository.id }, select: { id: true, type: true, status: true, startedAt: true, finishedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.finding.findMany({ where: { repositoryId: repository.id }, select: { severity: true, status: true, verificationStatus: true, category: true }, take: 5000 }),
    prisma.patchProposal.findMany({ where: { repositoryId: repository.id }, select: { status: true, risk: true }, take: 5000 }),
    prisma.pullRequestReview.findMany({ where: { repositoryId: repository.id }, select: { status: true, prNumber: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.aIUsage.findMany({ where: { repositoryId: repository.id }, select: { provider: true, taskType: true, inputTokens: true, outputTokens: true, estimatedCost: true }, take: 5000 }),
  ]);

  let inputTokens = 0;
  let outputTokens = 0;
  let estimatedCost = 0;
  for (const row of usage) {
    inputTokens += Number(row.inputTokens) || 0;
    outputTokens += Number(row.outputTokens) || 0;
    estimatedCost += Number(row.estimatedCost) || 0;
  }

  return {
    repositoryId: repository.id,
    fullName: repository.fullName,
    snapshots: { total: snapshots.length, latest: snapshots[0] || null, byStatus: countBy(snapshots, 'status') },
    scanRuns: { total: scanRuns.length, byStatus: countBy(scanRuns, 'status'), byType: countBy(scanRuns, 'type') },
    findings: { total: findings.length, bySeverity: countBy(findings, 'severity'), byStatus: countBy(findings, 'status'), byCategory: countBy(findings, 'category'), byVerification: countBy(findings, 'verificationStatus') },
    patchProposals: { total: patches.length, byStatus: countBy(patches, 'status'), byRisk: countBy(patches, 'risk') },
    pullRequestReviews: { total: reviews.length, byStatus: countBy(reviews, 'status'), recent: reviews.slice(0, 10) },
    aiUsage: { requests: usage.length, inputTokens, outputTokens, estimatedCost: Number(estimatedCost.toFixed(6)) },
  };
}

async function usage(userId, query = {}) {
  if (!userId) return { usage: null };
  const from = dateFrom(query.from, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
  const rows = await getPrisma().aIUsage.findMany({
    where: { userId, createdAt: { gte: from } },
    select: {
      id: true,
      repositoryId: true,
      provider: true,
      model: true,
      taskType: true,
      inputTokens: true,
      outputTokens: true,
      estimatedCost: true,
      latencyMs: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  const total = rows.reduce((acc, row) => {
    acc.inputTokens += Number(row.inputTokens) || 0;
    acc.outputTokens += Number(row.outputTokens) || 0;
    acc.estimatedCost += Number(row.estimatedCost) || 0;
    return acc;
  }, { inputTokens: 0, outputTokens: 0, estimatedCost: 0 });
  return {
    usage: {
      rows,
      totals: { requests: rows.length, ...total, estimatedCost: Number(total.estimatedCost.toFixed(6)) },
      window: { from: from.toISOString(), to: new Date().toISOString() },
    },
  };
}

module.exports = { overview, repositoryAnalytics, usage };
