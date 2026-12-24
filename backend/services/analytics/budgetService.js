const { getPrisma } = require('../../db/prisma');
const { AppError, validationError } = require('../../lib/errors');

const PERIODS = ['DAILY', 'MONTHLY'];

function periodStart(period = 'MONTHLY', now = new Date()) {
  const start = new Date(now);
  if (period === 'DAILY') {
    start.setUTCHours(0, 0, 0, 0);
    return start;
  }
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

async function getBudget({ scopeType, scopeId, period = 'MONTHLY' }) {
  const prisma = getPrisma();
  const budget = await prisma.usageBudget.findUnique({
    where: { scopeType_scopeId_period: { scopeType, scopeId, period } },
  });
  const since = periodStart(period);
  const where = {
    createdAt: { gte: since },
    ...(scopeType === 'USER' ? { userId: scopeId } : { repositoryId: scopeId }),
  };
  const rows = await prisma.aIUsage.findMany({
    where,
    select: { inputTokens: true, outputTokens: true },
    take: 20000,
  });
  const used = rows.reduce((acc, row) => {
    acc.requests += 1;
    acc.tokens += (Number(row.inputTokens) || 0) + (Number(row.outputTokens) || 0);
    return acc;
  }, { requests: 0, tokens: 0 });
  const exceededReasons = [];
  if (budget?.enabled) {
    if (Number.isInteger(budget.maxRequests) && !Number.isNaN(budget.maxRequests) && budget.maxRequests !== null && used.requests >= budget.maxRequests) {
      exceededReasons.push('maxRequests');
    }
    if (Number.isInteger(budget.maxTokens) && !Number.isNaN(budget.maxTokens) && budget.maxTokens !== null && used.tokens >= budget.maxTokens) {
      exceededReasons.push('maxTokens');
    }
  }
  return {
    scopeType,
    scopeId,
    period,
    budget: budget || null,
    usage: used,
    exceeded: exceededReasons.length > 0,
    exceededReasons,
    periodStart: since.toISOString(),
  };
}

async function setBudget({ userId, repositoryId = null, period = 'MONTHLY', maxRequests = null, maxTokens = null, enabled = true }) {
  const normalizedPeriod = String(period || 'MONTHLY').toUpperCase();
  if (!PERIODS.includes(normalizedPeriod)) throw validationError('period must be DAILY or MONTHLY');
  const normalizeLimit = (value, field) => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 10_000_000) throw validationError(`${field} must be a positive integer or null`);
    return number;
  };
  const scopeType = repositoryId ? 'REPOSITORY' : 'USER';
  const scopeId = repositoryId ? String(repositoryId) : String(userId);
  if (repositoryId) {
    const { getAccessibleRepository } = require('../repository/access');
    await getAccessibleRepository(userId, scopeId, { managerOnly: true });
  }
  const data = {
    maxRequests: normalizeLimit(maxRequests, 'maxRequests'),
    maxTokens: normalizeLimit(maxTokens, 'maxTokens'),
    enabled: Boolean(enabled),
    createdBy: userId,
  };
  const budget = await getPrisma().usageBudget.upsert({
    where: { scopeType_scopeId_period: { scopeType, scopeId, period: normalizedPeriod } },
    update: data,
    create: { scopeType, scopeId, period: normalizedPeriod, ...data },
  });
  return { scopeType, scopeId, period: normalizedPeriod, budget };
}

/**
 * Enforcement hook used by the AI gateway before any provider call.
 * Fails open only when the budget store is unavailable; configured budgets are
 * enforced with a 429.
 */
async function enforceBudget({ userId, repositoryId = null }) {
  try {
    const prisma = getPrisma();
    if (!prisma.usageBudget) return { allowed: true };
    const checks = [await getBudget({ scopeType: 'USER', scopeId: String(userId), period: 'MONTHLY' })];
    if (repositoryId) checks.push(await getBudget({ scopeType: 'REPOSITORY', scopeId: String(repositoryId), period: 'MONTHLY' }));
    for (const check of checks) {
      if (check.exceeded) {
        throw new AppError(
          `AI usage budget exceeded (${check.exceededReasons.join(', ')})`,
          429,
          'AI_BUDGET_EXCEEDED',
          { state: 'unavailable', scopeType: check.scopeType, period: check.period, exceededReasons: check.exceededReasons, usage: check.usage, budget: check.budget }
        );
      }
    }
    return { allowed: true };
  } catch (error) {
    if (error instanceof AppError) throw error;
    return { allowed: true, enforcementUnavailable: true };
  }
}

module.exports = { periodStart, getBudget, setBudget, enforceBudget, PERIODS };
